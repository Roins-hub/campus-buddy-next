import { describe, expect, it } from 'vitest'

import type { ConnectorBackend } from '../src/main/backend/types'
import { ToolBridgeServer } from '../src/main/chat/tool-bridge'
import type { ScheduleQuery } from '../src/shared/ipc-types'

interface RecordedCall {
  method: string
  value?: unknown
}

function makeFakeConnector(overrides: Partial<ConnectorBackend> = {}): {
  connector: ConnectorBackend
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const connector: ConnectorBackend = {
    getStatus: () => ({ bound: true, capabilities: [] }),
    logout: () => ({ ok: true }),
    bind: () => ({ ok: true }),
    calendar: () => {
      calls.push({ method: 'calendar' })
      return {
        ok: true,
        data: {
          date: '2026-12-17',
          weekday: 4,
          weekdayName: '周四',
          term: '2026-2027 学年第一学期',
          teachingWeek: 15
        }
      }
    },
    schedule: (query: ScheduleQuery) => {
      calls.push({ method: 'schedule', value: query })
      return {
        ok: true,
        data: {
          term: '2026-2027 学年第一学期',
          teachingWeek: 15,
          courses: [
            { name: '线性代数', teacher: '陈老师', weekday: 5, periods: '1-2', weeks: '1-16', location: 'A202' }
          ]
        }
      }
    },
    grades: () => {
      calls.push({ method: 'grades' })
      return {
        ok: false,
        error: { kind: 'AUTH_REQUIRED', message: '请先绑定校园账号', retryable: false }
      }
    },
    exams: () => {
      calls.push({ method: 'exams' })
      return { ok: true, data: { items: [] } }
    },
    ...overrides
  }
  return { connector, calls }
}

async function post(
  url: string,
  token: string | undefined,
  body: unknown
): Promise<{ status: number; body: Record<string, any> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

describe('本机回环工具桥（toolBridge）', () => {
  it('仅允许白名单只读工具，校验令牌并在运行结束后吊销', async () => {
    const { connector, calls } = makeFakeConnector()
    const bridge = new ToolBridgeServer({ connector })
    try {
      const url = await bridge.ensureStarted()
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/tools\/call$/)
      const token = bridge.issueToken()
      expect(bridge.activeTokenCount).toBe(1)
      expect(token.length).toBeGreaterThanOrEqual(16)

      const calendar = await post(url, token, { name: 'academic_get_calendar', arguments: {} })
      expect(calendar.status).toBe(200)
      expect(calendar.body).toMatchObject({ ok: true, data: { teachingWeek: 15 } })

      const schedule = await post(url, token, {
        name: 'academic_get_schedule',
        arguments: { day: 'tomorrow', weekday: 5 }
      })
      expect(schedule.status).toBe(200)
      expect(schedule.body.ok).toBe(true)
      expect(schedule.body.data.courses[0].name).toBe('线性代数')
      expect(calls[1]).toEqual({ method: 'schedule', value: { day: 'tomorrow', weekday: 5 } })

      const grades = await post(url, token, { name: 'academic_get_grades', arguments: {} })
      expect(grades.status).toBe(200)
      expect(grades.body).toEqual({
        ok: false,
        error: { kind: 'AUTH_REQUIRED', message: '请先绑定校园账号', retryable: false }
      })

      const exams = await post(url, token, { name: 'academic_get_exams', arguments: {} })
      expect(exams.body).toEqual({ ok: true, data: { items: [] } })

      const rejected = await post(url, token, { name: 'auth_bind', arguments: {} })
      expect(rejected.status).toBe(403)
      expect(rejected.body.ok).toBe(false)
      expect(rejected.body.error.kind).toBe('UNSUPPORTED_CAPABILITY')
      expect(calls.map((call) => call.method)).toEqual(['calendar', 'schedule', 'grades', 'exams'])

      expect((await post(url, undefined, { name: 'academic_get_calendar', arguments: {} })).status).toBe(401)
      expect((await post(url, 'wrong-token', { name: 'academic_get_calendar', arguments: {} })).status).toBe(401)

      bridge.revokeToken(token)
      expect(bridge.activeTokenCount).toBe(0)
      expect((await post(url, token, { name: 'academic_get_calendar', arguments: {} })).status).toBe(401)

      // 非法参数与协议方法
      const freshToken = bridge.issueToken()
      const badArgs = await post(url, freshToken, {
        name: 'academic_get_schedule',
        arguments: { day: 'someday' }
      })
      expect(badArgs.status).toBe(200)
      expect(badArgs.body.ok).toBe(false)
      expect(badArgs.body.error.kind).toBe('BAD_REQUEST')
      const badWeekday = await post(url, freshToken, {
        name: 'academic_get_schedule',
        arguments: { weekday: 9 }
      })
      expect(badWeekday.body.error.kind).toBe('BAD_REQUEST')
      expect((await fetch(url, { method: 'GET' })).status).toBe(405)
      expect((await fetch(url, { method: 'PUT' })).status).toBe(405)
      expect((await fetch(new URL('/v1/other', url))).status).toBe(404)
    } finally {
      await bridge.close()
    }
  })

  it('拒绝超大请求体并把连接器异常映射为 UPSTREAM_DOWN', async () => {
    const { connector } = makeFakeConnector({
      schedule: () => {
        throw new Error('connector crashed')
      }
    })
    const bridge = new ToolBridgeServer({ connector, maxBodyBytes: 32 })
    try {
      const url = await bridge.ensureStarted()
      const token = bridge.issueToken()
      const oversized = await post(url, token, {
        name: 'academic_get_schedule',
        arguments: { day: 'today' }
      })
      expect(oversized.status).toBe(413)
    } finally {
      await bridge.close()
    }

    const second = makeFakeConnector({
      schedule: () => {
        throw new Error('connector crashed')
      }
    })
    const bridge2 = new ToolBridgeServer({ connector: second.connector })
    try {
      const url = await bridge2.ensureStarted()
      const token = bridge2.issueToken()
      const result = await post(url, token, {
        name: 'academic_get_schedule',
        arguments: { day: 'today' }
      })
      expect(result.status).toBe(200)
      expect(result.body.ok).toBe(false)
      expect(result.body.error).toEqual({
        kind: 'UPSTREAM_DOWN',
        message: '本地连接器不可用，请稍后重试',
        retryable: true
      })
      expect(JSON.stringify(result.body)).not.toContain('connector crashed')
    } finally {
      await bridge2.close()
    }
  })
})
