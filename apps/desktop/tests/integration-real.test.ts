/**
 * 真实三端集成测试（默认跳过）：真实 FastAPI 控制面（uvicorn + SQLite seed） +
 * 真实 Python 连接器（MCP stdio，fixture profile）+ 桌面端真实客户端。
 *
 * 运行前提：控制面已在 CAMPUS_DESKTOP_CONTROL_PLANE_URL 启动并 seed example-univ，
 * 环境变量 CAMPUS_INTEGRATION=1，CAMPUS_INTEGRATION_EMAIL_LOG 指向控制面日志文件。
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { computeTeachingWeek, isoDateOf, isoWeekdayOf } from '../src/shared/format'
import { resolveConnectorLaunch, resolveRepoRoot } from '../src/main/connector/launch'
import { McpConnectorClient } from '../src/main/connector/mcp-client'
import { RealConnectorAdapter } from '../src/main/connector/real-connector'
import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitFor<T>(getter: () => T | undefined, label: string, timeoutMs = 8000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await sleep(25)
  }
  throw new Error(`等待超时: ${label}`)
}

function extractLastEmailCode(logPath: string): string | undefined {
  try {
    const text = readFileSync(logPath, 'utf8')
    const matches = [...text.matchAll(/email_code .*code=(\d{6})/g)]
    return matches.length > 0 ? matches[matches.length - 1][1] : undefined
  } catch {
    return undefined
  }
}

describeIntegration('真实三端集成（控制面 + Python 连接器 + 桌面端客户端）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-integration-'))
  const mcpClients: McpConnectorClient[] = []

  afterAll(() => {
    while (mcpClients.length > 0) mcpClients.pop()?.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('设备账号/邮箱绑定/学校目录/绑定页/绑定证明/教务查询/解绑/退出', async () => {
    const logPath = process.env.CAMPUS_INTEGRATION_EMAIL_LOG ?? ''
    expect(logPath, '需要设置 CAMPUS_INTEGRATION_EMAIL_LOG').toBeTruthy()
    const controlPlaneUrl = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
    const repoRoot = resolve(__dirname, '..', '..', '..')
    expect(resolveRepoRoot(resolve(repoRoot, 'apps', 'desktop'))).toBe(repoRoot)

    const controlPlane = new ControlPlaneClient({
      baseUrl: controlPlaneUrl,
      stateFilePath: join(tempDir, 'session.json'),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })

    // 1. 设备优先账号：自动注册设备 → 挑战 → 签名换 JWT → /auth/me
    const status = await controlPlane.status()
    expect(status.signedIn).toBe(true)
    expect(status.userId).toBeTruthy()

    // 2. 邮箱验证码绑定（验证码只从控制面日志读取，不回显在接口响应中）
    const email = 'integration@example.com'
    const codeResult = await controlPlane.requestEmailCode(email, 'bind_email')
    expect(codeResult).toEqual({ ok: true, expiresIn: 600 })
    const emailCode = await waitFor(() => extractLastEmailCode(logPath), '控制面日志中的邮箱验证码')
    const verified = await controlPlane.verifyEmail(email, emailCode, 'bind_email')
    expect(verified).toMatchObject({ ok: true, emailMasked: 'i***@example.com' })
    expect((await controlPlane.status()).emailMasked).toBe('i***@example.com')

    // 3. 学校目录（q 覆盖名称/城市/域名）与选择
    const schools = await controlPlane.listSchools('示例')
    expect(schools.map((school) => school.slug)).toEqual(['example-univ'])
    const school = schools[0]
    expect(school.id).toBeTruthy()
    expect(school.capabilities).toContain('academic.schedule')
    expect((await controlPlane.listSchools('example.edu.cn')).map((item) => item.slug)).toEqual([
      'example-univ'
    ])
    const selected = await controlPlane.selectSchool('example-univ')
    expect(selected).toMatchObject({ ok: true, profileVersion: '2026.12.1' })

    // 4. 真实连接器进程（MCP stdio + example-univ fixture）
    const launch = resolveConnectorLaunch(repoRoot, {
      ...process.env,
      CAMPUS_CONNECTOR_SECRET_BACKEND: process.env.CAMPUS_CONNECTOR_SECRET_BACKEND ?? 'memory'
    })
    const mcpClient = new McpConnectorClient({ ...launch, defaultTimeoutMs: 30_000 })
    mcpClients.push(mcpClient)
    let bindUrl = ''
    let bindWindowClosed = false
    const connector = new RealConnectorAdapter(mcpClient, (url) => {
      bindUrl = url
      return () => {
        bindWindowClosed = true
      }
    })

    // P1-H：真实连接器只读诊断（example-univ fixture 应全部通过）
    const diagnosis = await connector.diagnoseAdapter()
    expect(diagnosis.ok).toBe(true)
    expect(diagnosis.report?.overall).toBe('pass')
    expect(diagnosis.report?.checks.map((check) => check.id)).toEqual([
      'profile',
      'profile_fields',
      'auth_page',
      'academic_schedule',
      'academic_grades',
      'academic_exams',
      'calendar',
      'security'
    ])

    const statusBefore = await connector.getStatus(school.capabilities)
    expect(statusBefore.bound).toBe(false)
    const scheduleBefore = await connector.schedule({ day: 'today' })
    expect(scheduleBefore.ok).toBe(false)
    expect(scheduleBefore.error?.kind).toBe('AUTH_REQUIRED')

    const today = isoDateOf(new Date())
    const expectedWeekday = isoWeekdayOf(today)
    const expectedWeek = computeTeachingWeek('2026-09-07', 1, today)
    const calendar = await connector.calendar()
    expect(calendar.ok).toBe(true)
    expect(calendar.data?.date).toBe(today)
    expect(calendar.data?.weekday).toBe(expectedWeekday)
    expect(calendar.data?.teachingWeek).toBe(expectedWeek)
    expect(calendar.data?.source).toBe('school_profile')

    // 5. 绑定：连接器通过 stderr 发出 BIND_URL，桌面端打开本机回环页并完成表单提交
    const bindPromise = connector.bind({})
    const resolvedBindUrl = await waitFor(
      () => (bindUrl ? bindUrl : undefined),
      '连接器 BIND_URL 事件'
    )
    expect(resolvedBindUrl.startsWith('http://127.0.0.1:')).toBe(true)
    const parsed = new URL(resolvedBindUrl)
    const bindResponse = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: parsed.origin
      },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'integration-password',
        captcha: '7+3'
      })
    })
    expect(bindResponse.status).toBe(200)
    const bindHtml = await bindResponse.text()
    expect(bindHtml).toContain('绑定成功')
    expect(bindHtml).not.toContain('integration-password')

    const bindResult = await bindPromise
    expect(bindResult).toMatchObject({ ok: true, maskedAccount: '20****34' })
    expect(bindResult.subjectRef).toMatch(/^subj_/)
    expect(bindWindowClosed).toBe(true)

    const statusAfter = await connector.getStatus(school.capabilities)
    expect(statusAfter).toMatchObject({ bound: true, maskedAccount: '20****34' })

    const schedule = await connector.schedule({ day: 'today' })
    expect(schedule.ok).toBe(true)
    expect(schedule.data?.source).toBe('school_system')
    expect(schedule.data?.teachingWeek).toBe(expectedWeek)
    expect(schedule.data?.courses.every((course) => course.weekday === expectedWeekday)).toBe(true)
    if (today === '2026-12-17') {
      expect(schedule.data?.courses.map((course) => course.name)).toEqual(['数据结构', '体育'])
    }
    const grades = await connector.grades()
    expect(grades.ok).toBe(true)
    expect(grades.data?.weightedGpa).toBe(3.97)
    expect(grades.data?.items).toHaveLength(2)
    const exams = await connector.exams()
    expect(exams.ok).toBe(true)
    expect(exams.data?.items).toHaveLength(2)

    // 6. 绑定证明上传控制面（设备签名 canonical 原文，仅掩码账号 + 随机 subjectRef）
    expect(bindResult.subjectRef).toBeTruthy()
    const attested = await controlPlane.attestBinding({
      schoolId: school.id as string,
      adapterId: 'example-univ-jwglxt_v9',
      subjectRef: bindResult.subjectRef as string,
      maskedSubject: bindResult.maskedAccount as string
    })
    expect(attested).toEqual({ ok: true })

    // 7. 解绑：连接器退出 + 云端绑定记录删除
    await connector.logout()
    expect((await connector.getStatus(school.capabilities)).bound).toBe(false)
    await controlPlane.deleteBindingsForSchool(school.id as string)
    const afterUnbind = await connector.grades()
    expect(afterUnbind.ok).toBe(false)
    expect(afterUnbind.error?.kind).toBe('AUTH_REQUIRED')
  }, 60_000)
})
