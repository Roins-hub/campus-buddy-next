import { describe, expect, it } from 'vitest'

import type { ConnectorBackend, ControlPlaneBackend } from '../src/main/backend/types'
import { AgentClientError, type AgentRunCreatePayload, type AgentRunEvent } from '../src/main/chat/agent-client'
import { RealChatBackend, type RuntimeClientLike } from '../src/main/chat/real-chat'
import { ToolBridgeServer } from '../src/main/chat/tool-bridge'
import type { ChatEventName, ChatEventPayload, ScheduleQuery } from '../src/shared/ipc-types'

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitFor<T>(getter: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await sleep(10)
  }
  throw new Error('等待条件超时')
}

function makeControlPlane(overrides: Partial<ControlPlaneBackend> = {}): ControlPlaneBackend {
  return {
    status: () => ({ signedIn: true }),
    login: () => ({ ok: true }),
    logout: () => ({ ok: true }),
    requestEmailCode: () => ({ ok: true }),
    verifyEmail: () => ({ ok: true }),
    listSchools: () => [],
    selectSchool: () => ({ ok: true }),
    getAccessToken: async () => 'access-token-1234567890',
    ...overrides
  }
}

function makeConnector(): ConnectorBackend {
  return {
    getStatus: () => ({ bound: true, capabilities: [] }),
    logout: () => ({ ok: true }),
    bind: () => ({ ok: true }),
    calendar: () => ({
      ok: true,
      data: { date: '2026-12-17', weekday: 4, weekdayName: '周四', teachingWeek: 15 }
    }),
    schedule: (query: ScheduleQuery) => ({
      ok: true,
      data: {
        term: '2026-2027 学年第一学期',
        teachingWeek: 15,
        courses: [
          {
            name: query.day === 'tomorrow' ? '线性代数' : '数据结构',
            weekday: query.day === 'tomorrow' ? 5 : 4,
            periods: '1-2',
            weeks: '1-16',
            location: 'A202'
          }
        ]
      }
    }),
    grades: () => ({ ok: true, data: { items: [] } }),
    exams: () => ({ ok: true, data: { items: [] } })
  }
}

type StreamMode = 'complete' | 'hold'

class FakeRuntimeClient implements RuntimeClientLike {
  created: AgentRunCreatePayload[] = []
  cancelled: string[] = []
  tokens: string[] = []
  createError?: Error
  mode: StreamMode = 'complete'
  tokenPassed: string[] = []
  private streams = new Map<string, { onEvent: (event: AgentRunEvent) => void; finish: () => void }>()

  async createRun(payload: AgentRunCreatePayload, token: string): Promise<void> {
    this.created.push(payload)
    this.tokens.push(token)
    if (this.createError) throw this.createError
  }

  async streamEvents(
    runId: string,
    token: string,
    onEvent: (event: AgentRunEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    this.tokenPassed.push(token)
    const payload = this.created.find((item) => item.runId === runId)
    const emit = (event: ChatEventName, data: Record<string, unknown>, seq: number): void => {
      onEvent({ runId, seq, event, data })
    }
    emit('run.started', { conversationId: payload?.conversationId ?? '' }, 1)
    if (this.mode === 'hold') {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => reject(new Error('aborted'))
        if (signal?.aborted) {
          onAbort()
          return
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.streams.set(runId, {
          onEvent,
          finish: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          }
        })
      })
      return
    }
    let bridgeBody: Record<string, unknown> | null = null
    if (payload?.toolBridge) {
      const response = await fetch(payload.toolBridge.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${payload.toolBridge.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'academic_get_schedule', arguments: { day: 'tomorrow' } })
      })
      bridgeBody = (await response.json()) as Record<string, unknown>
    }
    emit(
      'tool.call',
      {
        callId: 'call_1',
        tool: 'academic_get_schedule',
        title: '查询课表',
        argsSummary: '{"day":"tomorrow"}'
      },
      2
    )
    emit(
      'tool.result',
      {
        callId: 'call_1',
        tool: 'academic_get_schedule',
        title: '查询课表',
        ok: bridgeBody?.ok === true,
        summary: bridgeBody?.ok === true ? '返回 1 门课程' : '查询失败（UPSTREAM_DOWN）'
      },
      3
    )
    emit('message.delta', { delta: '明天（2026-12-18，周五）有 1 门课。' }, 4)
    emit(
      'run.completed',
      { content: '明天（2026-12-18，周五）有 1 门课。', citations: [], toolCalls: 1 },
      5
    )
  }

  async cancelRun(runId: string): Promise<boolean> {
    this.cancelled.push(runId)
    const stream = this.streams.get(runId)
    if (stream) {
      stream.onEvent({
        runId,
        seq: 99,
        event: 'run.failed',
        data: { kind: 'CANCELLED', message: '已取消本次回答', retryable: true }
      })
      this.streams.delete(runId)
      stream.finish()
    }
    return true
  }
}

function collect(): { events: ChatEventPayload[]; emit: (payload: ChatEventPayload) => void } {
  const events: ChatEventPayload[] = []
  return { events, emit: (payload) => events.push(payload) }
}

async function makeBackend(overrides: {
  runtime?: FakeRuntimeClient
  controlPlane?: ControlPlaneBackend
  school?: { id?: string; slug: string; capabilities: string[] } | undefined
  ready?: () => Promise<void>
} = {}): Promise<{
  backend: RealChatBackend
  runtime: FakeRuntimeClient
  bridge: ToolBridgeServer
}> {
  const runtime = overrides.runtime ?? new FakeRuntimeClient()
  const bridge = new ToolBridgeServer({ connector: makeConnector() })
  const backend = new RealChatBackend({
    controlPlane: overrides.controlPlane ?? makeControlPlane(),
    toolBridge: bridge,
    runtimeClient: runtime,
    supervisor: { ensureReady: overrides.ready ?? (async () => undefined) },
    getSelectedSchool: async () =>
      'school' in overrides
        ? overrides.school
        : { id: 'school-1', slug: 'example-univ', capabilities: ['academic.schedule'] }
  })
  return { backend, runtime, bridge }
}

describe('真实助手链路（RealChatBackend）', () => {
  it('转发运行事件，经本机工具桥查询，运行结束后吊销令牌且不泄露令牌', async () => {
    const { backend, runtime, bridge } = await makeBackend()
    const { events, emit } = collect()
    try {
      const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '明天有什么课？' }, emit)
      expect(runId).toMatch(/^[0-9a-f-]{36}$/)
      await waitFor(() => events.find((item) => item.runId === runId && item.event === 'run.completed'))
      expect(events.map((item) => item.event)).toEqual([
        'run.started',
        'tool.call',
        'tool.result',
        'message.delta',
        'run.completed'
      ])
      expect(events.every((item) => item.runId === runId)).toBe(true)

      expect(runtime.created).toHaveLength(1)
      const payload = runtime.created[0]
      expect(payload).toMatchObject({
        runId,
        conversationId: 'conv-12345678',
        text: '明天有什么课？',
        schoolId: 'school-1',
        schoolSlug: 'example-univ',
        capabilities: ['academic.schedule'],
        resetHistory: false
      })
      expect(payload.toolBridge?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/tools\/call$/)
      expect(payload.toolBridge?.token.length ?? 0).toBeGreaterThanOrEqual(16)
      expect(runtime.tokens).toEqual(['access-token-1234567890'])
      expect(runtime.tokenPassed).toEqual(['access-token-1234567890'])

      const toolResult = events.find((item) => item.event === 'tool.result')
      expect(toolResult?.data).toMatchObject({ ok: true, summary: '返回 1 门课程' })

      // 运行结束后令牌吊销、运行清理
      await waitFor(() => (bridge.activeTokenCount === 0 ? true : undefined))
      await waitFor(() => (backend.activeRunCount === 0 ? true : undefined))
      const leaked = JSON.stringify(events)
      expect(leaked).not.toContain('access-token-1234567890')
      expect(leaked).not.toContain(payload.toolBridge?.token ?? '')

      const replay = await fetch(payload.toolBridge!.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${payload.toolBridge!.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'academic_get_calendar', arguments: {} })
      })
      expect(replay.status).toBe(401)
    } finally {
      backend.dispose()
      await bridge.close()
    }
  })

  it('未选择学校时发出 NOT_CONFIGURED 失败事件', async () => {
    const { backend, runtime, bridge } = await makeBackend({ school: undefined })
    const { events, emit } = collect()
    try {
      const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '你好' }, emit)
      await waitFor(() => events.find((item) => item.runId === runId && item.event === 'run.failed'))
      expect(events[0]).toEqual({
        runId,
        event: 'run.failed',
        data: {
          kind: 'NOT_CONFIGURED',
          message: '尚未选择学校，请先选择学校后再提问',
          retryable: false
        }
      })
      expect(runtime.created).toHaveLength(0)
      expect(bridge.activeTokenCount).toBe(0)
    } finally {
      backend.dispose()
      await bridge.close()
    }
  })

  it('运行时返回限流错误时转发为 run.failed，登录令牌异常时映射错误类型', async () => {
    const runtime = new FakeRuntimeClient()
    runtime.createError = new AgentClientError({
      kind: 'RATE_LIMITED_API',
      message: '对话请求过于频繁，请稍后再试',
      retryable: true
    })
    const { backend, bridge } = await makeBackend({ runtime })
    const { events, emit } = collect()
    try {
      const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '你好' }, emit)
      await waitFor(() => events.find((item) => item.runId === runId && item.event === 'run.failed'))
      expect(events[0]).toEqual({
        runId,
        event: 'run.failed',
        data: {
          kind: 'RATE_LIMITED_API',
          message: '对话请求过于频繁，请稍后再试',
          retryable: true
        }
      })
      await waitFor(() => (bridge.activeTokenCount === 0 ? true : undefined))
    } finally {
      backend.dispose()
      await bridge.close()
    }

    const tokenFailure = makeControlPlane({
      getAccessToken: async () => {
        throw {
          wire: { kind: 'UPSTREAM_DOWN', message: '控制面不可用，请稍后重试', retryable: true }
        }
      }
    })
    const second = await makeBackend({ controlPlane: tokenFailure })
    const secondCollect = collect()
    try {
      const { runId } = await second.backend.send(
        { conversationId: 'conv-12345678', text: '你好' },
        secondCollect.emit
      )
      await waitFor(() =>
        secondCollect.events.find((item) => item.runId === runId && item.event === 'run.failed')
      )
      expect(secondCollect.events[0].data).toEqual({
        kind: 'UPSTREAM_DOWN',
        message: '控制面不可用，请稍后重试',
        retryable: true
      })
      expect(second.runtime.created).toHaveLength(0)
    } finally {
      second.backend.dispose()
      await second.bridge.close()
    }
  })

  it('agent-runtime 未就绪时返回 NOT_CONFIGURED（可重试）', async () => {
    const { backend, runtime, bridge } = await makeBackend({
      ready: async () => {
        throw new Error('agent-runtime 启动超时')
      }
    })
    const { events, emit } = collect()
    try {
      const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '你好' }, emit)
      await waitFor(() => events.find((item) => item.runId === runId && item.event === 'run.failed'))
      expect(events[0].data).toMatchObject({ kind: 'NOT_CONFIGURED', retryable: true })
      expect(runtime.created).toHaveLength(0)
    } finally {
      backend.dispose()
      await bridge.close()
    }
  })

  it('支持取消进行中的运行，reset 会中止运行并清理令牌', async () => {
    const runtime = new FakeRuntimeClient()
    runtime.mode = 'hold'
    const { backend, bridge } = await makeBackend({ runtime })
    const { events, emit } = collect()
    try {
      const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '慢慢回答' }, emit)
      await waitFor(() => events.find((item) => item.runId === runId && item.event === 'run.started'))
      expect(backend.activeRunCount).toBe(1)
      expect(bridge.activeTokenCount).toBe(1)

      expect(await backend.cancel(runId)).toEqual({ ok: true })
      expect(runtime.cancelled).toContain(runId)
      await waitFor(() => events.find((item) => item.event === 'run.failed'))
      expect(events[events.length - 1].data).toEqual({
        kind: 'CANCELLED',
        message: '已取消本次回答',
        retryable: true
      })
      await waitFor(() => (backend.activeRunCount === 0 ? true : undefined))
      await waitFor(() => (bridge.activeTokenCount === 0 ? true : undefined))
      expect(await backend.cancel('unknown-run')).toEqual({ ok: false })

      const secondRun = collect()
      const second = await backend.send(
        { conversationId: 'conv-12345678', text: '第二个问题' },
        secondRun.emit
      )
      await waitFor(() =>
        secondRun.events.find((item) => item.runId === second.runId && item.event === 'run.started')
      )
      const countBefore = secondRun.events.length
      backend.reset()
      expect(backend.activeRunCount).toBe(0)
      await sleep(40)
      expect(secondRun.events.length).toBe(countBefore)
      await waitFor(() => (bridge.activeTokenCount === 0 ? true : undefined))
    } finally {
      backend.dispose()
      await bridge.close()
    }
  })
})
