import { describe, expect, it } from 'vitest'

import { applyChatEvent } from '../src/renderer/src/chat-model'
import type { ChatEventPayload } from '../src/shared/ipc-types'

type ChatMessages = ReturnType<typeof applyChatEvent>

const RUN_ID = '0b0f3a52-6a9e-4d7e-9a11-8f1f6c2e9a10'

function event(
  name: ChatEventPayload['event'],
  data: Record<string, unknown>,
  runId = RUN_ID
): ChatEventPayload {
  return { runId, event: name, data }
}

describe('助手消息事件归约（渲染层）', () => {
  it('按事件顺序组装流式回答、工具卡片、引用与完成状态', () => {
    let messages: ChatMessages = []
    messages = applyChatEvent(messages, event('run.started', { conversationId: 'conv-12345678' }))
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ id: RUN_ID, role: 'assistant', status: 'streaming', content: '' })

    messages = applyChatEvent(
      messages,
      event('tool.call', {
        callId: 'call_1',
        tool: 'academic_get_schedule',
        title: '查询课表',
        argsSummary: '{"day":"tomorrow"}'
      })
    )
    expect(messages[0].tools).toEqual([
      {
        callId: 'call_1',
        title: '查询课表',
        argsSummary: '{"day":"tomorrow"}',
        status: 'running'
      }
    ])

    messages = applyChatEvent(
      messages,
      event('tool.result', {
        callId: 'call_1',
        tool: 'academic_get_schedule',
        title: '查询课表',
        ok: true,
        summary: '返回 1 门课程'
      })
    )
    expect(messages[0].tools[0]).toMatchObject({ status: 'done', ok: true, summary: '返回 1 门课程' })

    messages = applyChatEvent(messages, event('message.delta', { delta: '明天（2026-12-18，周五）' }))
    messages = applyChatEvent(messages, event('message.delta', { delta: '有 1 门课。' }))
    expect(messages[0].content).toBe('明天（2026-12-18，周五）有 1 门课。')

    messages = applyChatEvent(
      messages,
      event('run.completed', {
        content: '明天（2026-12-18，周五）有 1 门课。',
        citations: [
          {
            docId: 'doc-1',
            docTitle: '补考申请指南',
            page: 1,
            sourceUrl: 'https://www.example.edu.cn/rules/makeup-exam',
            snippet: '摘录'
          },
          { bad: true }
        ],
        toolCalls: 1
      })
    )
    expect(messages[0].status).toBe('done')
    expect(messages[0].citations).toHaveLength(1)
    expect(messages[0].citations[0]).toMatchObject({ docId: 'doc-1', page: 1 })
  })

  it('失败事件区分为取消与可重试错误，缺省错误字段有兜底', () => {
    let cancelled: ChatMessages = []
    cancelled = applyChatEvent(cancelled, event('run.started', { conversationId: 'conv-12345678' }))
    cancelled = applyChatEvent(cancelled, event('message.delta', { delta: '部分回答' }))
    cancelled = applyChatEvent(
      cancelled,
      event('run.failed', { kind: 'CANCELLED', message: '已取消本次回答', retryable: true })
    )
    expect(cancelled[0]).toMatchObject({ status: 'cancelled', content: '部分回答' })
    expect(cancelled[0].error).toBeUndefined()

    let failed: ChatMessages = []
    failed = applyChatEvent(failed, event('run.failed', { kind: 'RATE_LIMITED_API', retryable: true }))
    expect(failed[0].status).toBe('failed')
    expect(failed[0].error).toMatchObject({ kind: 'RATE_LIMITED_API', retryable: true })
    expect(failed[0].error?.message).toBeTruthy()

    let toolFailed: ChatMessages = []
    toolFailed = applyChatEvent(toolFailed, event('run.started', { conversationId: 'conv-12345678' }))
    toolFailed = applyChatEvent(
      toolFailed,
      event('tool.result', { callId: 'call_9', title: '查询成绩', ok: false, summary: '查询失败（AUTH_REQUIRED）' })
    )
    expect(toolFailed[0].tools[0]).toMatchObject({
      status: 'done',
      ok: false,
      error: { kind: 'INTERNAL', message: '查询失败', retryable: true }
    })
  })

  it('乱序到达的未知运行事件会按 runId 懒创建助手消息', () => {
    const otherRun = '11111111-2222-4333-8444-555555555555'
    let messages: ChatMessages = []
    messages = applyChatEvent(messages, event('message.delta', { delta: '你好' }, otherRun))
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ id: otherRun, role: 'assistant', content: '你好' })
  })
})
