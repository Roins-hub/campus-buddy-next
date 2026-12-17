import { describe, expect, it } from 'vitest'

import { MockChatBackend, searchMockKnowledge } from '../src/main/mock/mock-chat'
import { MockConnector } from '../src/main/mock/mock-connector'
import { EXAMPLE_UNIV } from '../src/main/mock/fixture-data'
import type { ChatEventPayload } from '../src/shared/ipc-types'

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitFor<T>(getter: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await sleep(5)
  }
  throw new Error('等待条件超时')
}

interface Harness {
  connector: MockConnector
  backend: MockChatBackend
  bind: () => Promise<void>
}

function makeHarness(now: Date = new Date('2026-12-17T10:00:00'), delayMs = 0): Harness {
  const bindUrls: string[] = []
  const connector = new MockConnector({
    todayProvider: () => '2026-12-17',
    bindTimeoutMs: 4000,
    openBindWindow: (url) => {
      bindUrls.push(url)
      return () => undefined
    }
  })
  const backend = new MockChatBackend({
    connector,
    getSelectedSchool: async () => EXAMPLE_UNIV.school,
    now: () => now,
    delayMs
  })
  const bind = async (): Promise<void> => {
    const promise = connector.bind({})
    const bindUrl = await waitFor(() => bindUrls[0])
    const parsed = new URL(bindUrl)
    const response = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: parsed.origin
      },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'demo-password',
        captcha: '7+3'
      })
    })
    expect(response.status).toBe(200)
    expect((await promise).ok).toBe(true)
    bindUrls.length = 0
  }
  return { connector, backend, bind }
}

async function ask(backend: MockChatBackend, text: string): Promise<ChatEventPayload[]> {
  const events: ChatEventPayload[] = []
  const { runId } = await backend.send({ conversationId: 'conv-12345678', text }, (payload) => {
    events.push(payload)
  })
  await waitFor(() =>
    events.find(
      (item) =>
        item.runId === runId && (item.event === 'run.completed' || item.event === 'run.failed')
    )
  )
  return events.filter((item) => item.runId === runId)
}

describe('桌面 mock 助手（离线演示）', () => {
  it('制度类问题检索示例知识库并给出引用与不代提交声明', async () => {
    const { backend } = makeHarness()
    const events = await ask(backend, '补考怎么申请？')
    expect(events[0].event).toBe('run.started')
    expect(events[events.length - 1].event).toBe('run.completed')
    const toolCall = events.find((item) => item.event === 'tool.call')
    expect(toolCall?.data).toMatchObject({
      tool: 'knowledge_search',
      title: '检索校内制度和办事指南'
    })
    const toolResult = events.find((item) => item.event === 'tool.result')
    expect(toolResult?.data).toMatchObject({ ok: true, summary: '命中 3 条相关条款' })

    const completed = events[events.length - 1].data ?? {}
    const content = String(completed.content)
    expect(content).toContain('《补考申请指南》第 1 页')
    expect(content).toContain('我不能代为提交')
    expect(content).not.toContain('knowledge_search')
    expect(content).not.toContain('已为你提交')
    expect(completed.toolCalls).toBe(1)
    const citations = completed.citations as Array<Record<string, unknown>>
    expect(citations.map((item) => item.page)).toEqual([1, 2, 1])
    expect(citations[0]).toMatchObject({
      docId: 'mock-makeup-exam',
      docTitle: '补考申请指南',
      sourceUrl: 'https://www.example.edu.cn/rules/makeup-exam'
    })
    expect(citations[1]).toMatchObject({ docId: 'mock-makeup-exam', page: 2 })
    const deltas = events
      .filter((item) => item.event === 'message.delta')
      .map((item) => String(item.data?.delta ?? ''))
      .join('')
    expect(deltas).toBe(content)
  })

  it('无相关知识时明确说明检索不到，不编造条款', async () => {
    const { backend } = makeHarness()
    const events = await ask(backend, '火星校区班车规定是什么')
    const toolResult = events.find((item) => item.event === 'tool.result')
    expect(toolResult?.data).toMatchObject({ ok: true, summary: '命中 0 条相关条款' })
    const completed = events[events.length - 1].data ?? {}
    expect(String(completed.content)).toContain('没有找到相关规定')
    expect(completed.citations).toEqual([])
    expect(searchMockKnowledge('补考')).toHaveLength(2)
  })

  it('未绑定时问课表给出绑定引导，不展示示例数据', async () => {
    const { backend } = makeHarness()
    const events = await ask(backend, '明天有什么课？')
    const toolCall = events.find((item) => item.event === 'tool.call')
    expect(toolCall?.data).toMatchObject({ title: '查询课表' })
    const toolResult = events.find((item) => item.event === 'tool.result')
    expect(toolResult?.data).toMatchObject({
      ok: false,
      summary: '查询失败（AUTH_REQUIRED）'
    })
    expect((toolResult?.data?.error as Record<string, unknown>).kind).toBe('AUTH_REQUIRED')
    const completed = events[events.length - 1].data ?? {}
    const content = String(completed.content)
    expect(content).toContain('绑定校园账号')
    expect(content).toContain('「我的」')
    expect(content).not.toContain('线性代数')
    expect(content).not.toContain('高等数学')
    expect(completed.citations).toEqual([])
  })

  it('绑定后回答明天课表（含日期、星期、教学周、课程、教室）', async () => {
    const { backend, bind } = makeHarness()
    await bind()
    const events = await ask(backend, '明天有什么课？')
    const toolResult = events.find((item) => item.event === 'tool.result')
    expect(toolResult?.data).toMatchObject({ ok: true, summary: '返回 1 门课程' })
    const completed = events[events.length - 1].data ?? {}
    const content = String(completed.content)
    expect(content).toContain('明天（2026-12-18，周五）')
    expect(content).toContain('第 15 教学周')
    expect(content).toContain('线性代数')
    expect(content).toContain('A202')
  })

  it('本周剩余课时剔除已过去课程（按当前时间计算）', async () => {
    const morning = makeHarness(new Date('2026-12-17T10:00:00'))
    await morning.bind()
    const morningEvents = await ask(morning.backend, '本周还剩几节课？')
    const morningContent = String(morningEvents[morningEvents.length - 1].data?.content)
    expect(morningContent).toContain('本周还剩 3 节课')
    expect(morningContent).toContain('数据结构')
    expect(morningContent).toContain('线性代数')
    expect(morningContent).toContain('已过去的课程未计入')
    expect(morningContent).not.toContain('高等数学')
    expect(morningContent).not.toContain('大学英语')

    const evening = makeHarness(new Date('2026-12-17T18:00:00'))
    await evening.bind()
    const eveningEvents = await ask(evening.backend, '本周还剩几节课？')
    const eveningContent = String(eveningEvents[eveningEvents.length - 1].data?.content)
    expect(eveningContent).toContain('本周还剩 1 节课')
    expect(eveningContent).toContain('线性代数')
    expect(eveningContent).not.toContain('数据结构')
  })

  it('成绩查询未绑定给引导，绑定后回答绩点并注明以教务处为准', async () => {
    const { backend, bind } = makeHarness()
    const unbound = await ask(backend, '查一下我的成绩')
    expect(String(unbound[unbound.length - 1].data?.content)).toContain('绑定校园账号')

    await bind()
    const bound = await ask(backend, '查一下我的成绩')
    const toolResult = bound.find((item) => item.event === 'tool.result')
    expect(toolResult?.data).toMatchObject({
      ok: true,
      summary: '返回 2 条成绩，学分加权绩点 3.97'
    })
    const content = String(bound[bound.length - 1].data?.content)
    expect(content).toContain('3.97')
    expect(content).toContain('以教务处为准')
  })

  it('写操作类问题只提供指南，不声称已代为提交', async () => {
    const { backend } = makeHarness()
    const events = await ask(backend, '帮我提交请假申请')
    const content = String(events[events.length - 1].data?.content)
    expect(content).toContain('学生请假办理指南')
    expect(content).toContain('我不能代为提交')
    expect(content).not.toContain('已为你提交')
    expect(content).not.toContain('已提交')
  })

  it('支持取消进行中的回答并只发一次终态事件', async () => {
    const { backend } = makeHarness(new Date('2026-12-17T10:00:00'), 12)
    const events: ChatEventPayload[] = []
    const { runId } = await backend.send({ conversationId: 'conv-12345678', text: '补考怎么申请？' }, (payload) => {
      events.push(payload)
    })
    await waitFor(() =>
      events.find((item) => item.runId === runId && item.event === 'message.delta')
    )
    expect(await backend.cancel(runId)).toEqual({ ok: true })
    await waitFor(() =>
      events.find((item) => item.runId === runId && item.event === 'run.failed')
    )
    await sleep(40)
    const runEvents = events.filter((item) => item.runId === runId)
    expect(runEvents.some((item) => item.event === 'run.completed')).toBe(false)
    expect(runEvents.filter((item) => item.event === 'run.failed')).toHaveLength(1)
    expect(runEvents[runEvents.length - 1].data).toEqual({
      kind: 'CANCELLED',
      message: '已取消本次回答',
      retryable: true
    })
    expect(await backend.cancel(runId)).toEqual({ ok: false })
  })
})
