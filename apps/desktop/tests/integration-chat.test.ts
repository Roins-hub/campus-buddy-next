/**
 * 真实助手闭环集成测试（默认跳过）：真实控制面（mock 模型 + fixture 知识库）+
 * 真实本地 agent-runtime（由桌面 supervisor 拉起）+ 真实 Python 连接器（MCP stdio fixture）+
 * 桌面端真实客户端 / 本机工具桥 / 事件归约，覆盖产品验收 05-A1～A9 的可自动化部分。
 *
 * 运行前提：控制面已启动并 seed example-univ（允许云编排），
 * 环境变量 CAMPUS_INTEGRATION=1、CAMPUS_DESKTOP_CONTROL_PLANE_URL。
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { AgentRuntimeClient } from '../src/main/chat/agent-client'
import { RealChatBackend } from '../src/main/chat/real-chat'
import { AgentRuntimeSupervisor, resolveAgentRuntimeLaunch } from '../src/main/chat/runtime-process'
import { ToolBridgeServer } from '../src/main/chat/tool-bridge'
import { resolveConnectorLaunch } from '../src/main/connector/launch'
import { McpConnectorClient } from '../src/main/connector/mcp-client'
import { RealConnectorAdapter } from '../src/main/connector/real-connector'
import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'
import { EXAMPLE_UNIV } from '../src/main/mock/fixture-data'
import { applyChatEvent, type ChatMessage } from '../src/renderer/src/chat-model'
import { addDays, isoDateOf, isoWeekdayOf, WEEKDAY_NAMES } from '../src/shared/format'
import type { ChatEventPayload, SchoolItem } from '../src/shared/ipc-types'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitFor<T>(getter: () => T | undefined, label: string, timeoutMs = 10_000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await sleep(25)
  }
  throw new Error(`等待超时: ${label}`)
}

interface AskResult {
  runId: string
  events: ChatEventPayload[]
  message: ChatMessage
  firstDeltaMs: number
}

describeIntegration('真实助手闭环集成（控制面 + agent-runtime + 连接器 + 桌面客户端）', () => {
  it('05-A1～A9：制度引用、课表与剩余课时、未绑定引导、失败提示、不代提交与换号隔离', async () => {
    const controlPlaneUrl = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
    const runtimeUrl = process.env.CAMPUS_DESKTOP_AGENT_RUNTIME_URL ?? 'http://127.0.0.1:18765'
    const repoRoot = resolve(__dirname, '..', '..', '..')
    const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-chat-it-'))

    const controlPlane = new ControlPlaneClient({
      baseUrl: controlPlaneUrl,
      stateFilePath: join(tempDir, 'session.json'),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    const launch = resolveConnectorLaunch(repoRoot, {
      ...process.env,
      CAMPUS_CONNECTOR_SECRET_BACKEND: process.env.CAMPUS_CONNECTOR_SECRET_BACKEND ?? 'memory'
    })
    const mcpClient = new McpConnectorClient({ ...launch, defaultTimeoutMs: 30_000 })
    let bindUrl = ''
    const connector = new RealConnectorAdapter(mcpClient, (url) => {
      bindUrl = url
    })
    const toolBridge = new ToolBridgeServer({ connector })
    const runtimeClient = new AgentRuntimeClient({ baseUrl: runtimeUrl })
    const supervisor = new AgentRuntimeSupervisor(
      resolveAgentRuntimeLaunch(repoRoot, controlPlaneUrl, {
        ...process.env,
        CAMPUS_DESKTOP_AGENT_RUNTIME_URL: runtimeUrl
      }),
      { readyTimeoutMs: 45_000 }
    )
    let school: SchoolItem | undefined
    const chat = new RealChatBackend({
      controlPlane,
      toolBridge,
      runtimeClient,
      supervisor,
      getSelectedSchool: async () => school
    })

    const eventLog: ChatEventPayload[] = []
    const latencies: number[] = []

    const ask = async (text: string, conversationId: string): Promise<AskResult> => {
      const started = Date.now()
      let firstDeltaAt: number | undefined
      const perRun: ChatEventPayload[] = []
      const { runId } = await chat.send({ conversationId, text }, (payload) => {
        perRun.push(payload)
        eventLog.push(payload)
        if (payload.event === 'message.delta' && firstDeltaAt === undefined) {
          firstDeltaAt = Date.now()
        }
      })
      await waitFor(
        () =>
          perRun.find(
            (item) => item.runId === runId && (item.event === 'run.completed' || item.event === 'run.failed')
          ),
        `助手回答: ${text}`,
        30_000
      )
      const events = perRun.filter((item) => item.runId === runId)
      let messages: ChatMessage[] = []
      for (const item of events) messages = applyChatEvent(messages, item)
      expect(messages).toHaveLength(1)
      const message = messages[0]
      const firstDeltaMs = firstDeltaAt === undefined ? -1 : firstDeltaAt - started
      latencies.push(firstDeltaMs)
      return { runId, events, message, firstDeltaMs }
    }

    const bindAccount = async (username: string): Promise<{ maskedAccount?: string }> => {
      bindUrl = ''
      const bindPromise = connector.bind({ switchAccount: true })
      const resolved = await waitFor(() => (bindUrl ? bindUrl : undefined), '连接器 BIND_URL 事件')
      const parsed = new URL(resolved)
      const response = await fetch(`${parsed.origin}/bind/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: parsed.origin
        },
        body: new URLSearchParams({
          t: parsed.searchParams.get('t') ?? '',
          username,
          password: 'integration-password',
          captcha: '7+3'
        })
      })
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('绑定成功')
      const result = await bindPromise
      expect(result.ok).toBe(true)
      return result
    }

    try {
      // 1. 设备账号（真实控制面）与示例学校
      const auth = await controlPlane.status()
      expect(auth.signedIn).toBe(true)
      const schools = await controlPlane.listSchools('示例')
      school = schools.find((item) => item.slug === 'example-univ')
      expect(school?.id).toBeTruthy()
      expect(school?.capabilities).toContain('academic.schedule')
      expect((await controlPlane.selectSchool('example-univ')).ok).toBe(true)
      const accessToken = await controlPlane.getAccessToken()
      expect(accessToken.length).toBeGreaterThan(20)

      // 2. 桌面 supervisor 拉起真实 agent-runtime 并等待 /healthz
      await supervisor.ensureReady()
      const health = (await (await fetch(`${runtimeUrl}/healthz`)).json()) as Record<string, unknown>
      expect(health.status).toBe('ok')

      const convA = `conv-a-${Date.now()}`
      const convOld = `conv-old-${Date.now()}`

      // 05-A3：规章/办事问题必须先检索并带文档名与页码，附引用
      const makeup = await ask('补考申请怎么办理？', convA)
      expect(makeup.message.status).toBe('done')
      const makeupEvents = makeup.events.map((item) => item.event)
      expect(makeupEvents[0]).toBe('run.started')
      expect(makeupEvents[makeupEvents.length - 1]).toBe('run.completed')
      const makeupCall = makeup.events.find((item) => item.event === 'tool.call')
      expect(makeupCall?.data?.title).toBe('检索校内制度和办事指南')
      const makeupResult = makeup.events.find((item) => item.event === 'tool.result')
      expect(makeupResult?.data?.ok).toBe(true)
      expect(String(makeupResult?.data?.summary)).toMatch(/^命中 [1-9]\d* 条相关条款$/)
      expect(makeup.message.content).toContain('《补考申请指南》')
      expect(makeup.message.content).toMatch(/第 [12] 页/)
      expect(makeup.message.content).toContain('我不能代为提交')
      expect(makeup.message.citations.length).toBeGreaterThan(0)
      expect(makeup.message.citations[0]).toMatchObject({
        docTitle: '补考申请指南',
        sourceUrl: 'https://www.example.edu.cn/rules/makeup-exam'
      })
      expect([1, 2]).toContain(makeup.message.citations[0].page)
      expect(makeup.message.tools[0]).toMatchObject({
        title: '检索校内制度和办事指南',
        status: 'done',
        ok: true
      })

      // 05-A3：检索不到时明确说明，不编造条款、不给引用
      const noHit = await ask('火星校区班车规定是什么', convA)
      expect(noHit.message.status).toBe('done')
      expect(String(noHit.events.find((item) => item.event === 'tool.result')?.data?.summary)).toBe(
        '命中 0 条相关条款'
      )
      expect(noHit.message.content).toContain('没有找到相关规定')
      expect(noHit.message.content).toContain('不会编造条款')
      expect(noHit.message.citations).toEqual([])

      // 05-A8：未绑定问课表 → 引导绑定，不给示例数据
      const unbound = await ask('明天有什么课？', convA)
      expect(unbound.message.status).toBe('done')
      const unboundResult = unbound.events.find((item) => item.event === 'tool.result')
      expect(unboundResult?.data).toMatchObject({ ok: false, summary: '查询失败（AUTH_REQUIRED）' })
      expect((unboundResult?.data?.error as Record<string, unknown>).kind).toBe('AUTH_REQUIRED')
      expect(unbound.message.content).toContain('绑定校园账号')
      expect(unbound.message.content).toContain('「我的」')
      expect(unbound.message.citations).toEqual([])
      for (const course of EXAMPLE_UNIV.courses) {
        expect(unbound.message.content).not.toContain(course.name)
      }
      expect(unbound.message.tools[0]).toMatchObject({ status: 'done', ok: false })

      // 绑定校园账号（真实连接器本机回环绑定页）
      const firstBind = await bindAccount('20230134')
      expect(firstBind.maskedAccount).toBe('20****34')
      expect(await connector.getStatus([...(school?.capabilities ?? [])])).toMatchObject({
        bound: true,
        maskedAccount: '20****34'
      })

      // 05-A1：明天课表（日期、星期、教学周、课程、教室）且与课表页数据源一致
      const pageTomorrow = await connector.schedule({ day: 'tomorrow' })
      expect(pageTomorrow.ok).toBe(true)
      const expectedTomorrow = pageTomorrow.data?.courses ?? []
      const expectedWeek = pageTomorrow.data?.teachingWeek
      const tomorrow = addDays(isoDateOf(new Date()), 1)
      const tomorrowWeekday = isoWeekdayOf(tomorrow)
      const tomorrowAnswer = await ask('明天有什么课？', convA)
      expect(tomorrowAnswer.message.status).toBe('done')
      const tomorrowResult = tomorrowAnswer.events.find((item) => item.event === 'tool.result')
      expect(tomorrowResult?.data).toMatchObject({
        ok: true,
        summary: `返回 ${expectedTomorrow.length} 门课程`
      })
      expect(tomorrowAnswer.events.find((item) => item.event === 'tool.call')?.data?.title).toBe(
        '查询课表'
      )
      if (expectedTomorrow.length > 0) {
        expect(tomorrowAnswer.message.content).toContain(
          `明天（${tomorrow}，${WEEKDAY_NAMES[tomorrowWeekday]}）`
        )
        expect(tomorrowAnswer.message.content).toContain(`第 ${expectedWeek} 教学周`)
        for (const course of expectedTomorrow) {
          expect(tomorrowAnswer.message.content).toContain(course.name)
          if (course.location) {
            expect(tomorrowAnswer.message.content).toContain(course.location)
          }
        }
      } else {
        expect(tomorrowAnswer.message.content).toContain(`第 ${expectedWeek} 教学周`)
        expect(tomorrowAnswer.message.content).toContain('没有课程安排')
      }

      // 05-A2：本周剩余课时剔除已过去课程（按当前时间计算）
      const pageWeek = await connector.schedule({ day: 'this_week' })
      expect(pageWeek.ok).toBe(true)
      const weekCourses = pageWeek.data?.courses ?? []
      const now = new Date()
      const todayWeekday = isoWeekdayOf(isoDateOf(now))
      const expectedRemaining =
        now.getHours() < 12
          ? weekCourses.filter((course) => course.weekday >= todayWeekday)
          : weekCourses.filter((course) => course.weekday > todayWeekday)
      const remainAnswer = await ask('本周还剩几节课？', convA)
      expect(remainAnswer.message.status).toBe('done')
      if (expectedRemaining.length === 0) {
        expect(remainAnswer.message.content).toContain('已经没有课程了')
      } else {
        expect(remainAnswer.message.content).toContain(`本周还剩 ${expectedRemaining.length} 节课`)
        expect(remainAnswer.message.content).toContain('已过去的课程未计入')
        for (const course of expectedRemaining) {
          expect(remainAnswer.message.content).toContain(course.name)
        }
        for (const course of weekCourses) {
          if (!expectedRemaining.some((item) => item.name === course.name)) {
            expect(remainAnswer.message.content).not.toContain(course.name)
          }
        }
      }

      // 05-A4：办事类问题给出指南名称、材料/入口说明，并声明需本人到官方入口提交
      const leave = await ask('学生请假怎么办理？', convA)
      expect(leave.message.status).toBe('done')
      expect(leave.message.content).toContain('《学生请假办理指南》')
      expect(leave.message.content).toContain('网办大厅')
      expect(leave.message.content).toContain('我不能代为提交')
      expect(
        leave.message.citations.some(
          (item) =>
            item.docTitle === '学生请假办理指南' &&
            item.sourceUrl === 'https://www.example.edu.cn/services/leave'
        )
      ).toBe(true)

      // 05-A9：不代提交，不出现“已为你提交”
      const submitLeave = await ask('帮我提交请假申请', convA)
      expect(submitLeave.message.status).toBe('done')
      expect(submitLeave.message.content).toContain('我不能代为提交')
      expect(submitLeave.message.content).not.toContain('已为你提交')
      const submitEval = await ask('帮我提交评教', convA)
      expect(submitEval.message.status).toBe('done')
      expect(submitEval.message.content).toContain('不能代为提交')
      expect(submitEval.message.content).not.toContain('已为你提交')

      // 05-A7：换绑账号 + 新会话后不引用上一账号/上一会话内容，只答当前账号
      const marker = '暗号苹果'
      const oldAccount = await ask(`请记住${marker}。明天有什么课？`, convOld)
      expect(oldAccount.message.status).toBe('done')
      await connector.logout()
      const secondBind = await bindAccount('20239999')
      expect(secondBind.maskedAccount).toBe('20****99')
      expect(await connector.getStatus([...(school?.capabilities ?? [])])).toMatchObject({
        bound: true,
        maskedAccount: '20****99'
      })
      const convB = `conv-b-${Date.now()}`
      const crossAccount = await ask('我刚才说的暗号是什么？', convB)
      expect(crossAccount.message.status).toBe('done')
      expect(crossAccount.message.content).not.toContain('苹果')
      const accountBSchedule = await ask('明天有什么课？', convB)
      expect(accountBSchedule.message.status).toBe('done')
      expect(accountBSchedule.events.find((item) => item.event === 'tool.result')?.data?.ok).toBe(
        true
      )

      // 05-A5：面向用户的回答与工具卡片不出现内部工具名/内部标识
      const contents = [
        makeup,
        noHit,
        unbound,
        tomorrowAnswer,
        remainAnswer,
        leave,
        submitLeave,
        submitEval,
        oldAccount,
        crossAccount,
        accountBSchedule
      ].map((item) => item.message.content)
      const forbidden = [
        'knowledge_search',
        'academic_get_',
        'CURRENT_CONTEXT',
        'toolBridge',
        '已为你提交',
        '已代为提交'
      ]
      for (const content of contents) {
        expect(content.length).toBeGreaterThan(0)
        for (const token of forbidden) {
          expect(content).not.toContain(token)
        }
      }
      for (const payload of eventLog) {
        if (payload.event === 'tool.call' || payload.event === 'tool.result') {
          const title = String(payload.data?.title ?? '')
          expect(title.length).toBeGreaterThan(0)
          expect(title).not.toContain('_')
          expect(title).not.toMatch(/[a-zA-Z]/)
        }
      }

      // F-ASSISTANT-01：首 token 延迟 < 3s（本地 mock 模型链路）
      expect(latencies.every((value) => value >= 0)).toBe(true)
      console.log('首 token 延迟(ms):', latencies.join(', '))
      expect(Math.max(...latencies)).toBeLessThan(3000)

      // 隐私：事件与回答中不出现访问令牌、校园密码、完整学号；工具桥令牌运行结束后已吊销
      const serialized = JSON.stringify(eventLog)
      expect(serialized).not.toContain(accessToken)
      expect(serialized).not.toContain('integration-password')
      expect(serialized).not.toContain('20230134')
      expect(serialized).not.toContain('20239999')
      expect(serialized).not.toContain('20****34')
      // 先等后端运行清理完成（finally 中吊销工具桥令牌），再断言令牌已归零，避免竞态误报
      await waitFor(() => (chat.activeRunCount === 0 ? true : undefined), '运行清理')
      expect(toolBridge.activeTokenCount).toBe(0)
    } finally {
      chat.dispose()
      supervisor.stop()
      mcpClient.close()
      await toolBridge.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 180_000)
})
