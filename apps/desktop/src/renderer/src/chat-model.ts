/** 助手页面消息模型与事件归约（纯函数，便于单测；不依赖 DOM）。 */

import { describeError } from '../../shared/errors'
import type {
  ChatCitation,
  ChatEventPayload,
  ChatToolError,
  WireError
} from '../../shared/ipc-types'

export interface ToolCardState {
  callId: string
  title: string
  argsSummary: string
  status: 'running' | 'done'
  ok?: boolean
  summary?: string
  error?: ChatToolError
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  tools: ToolCardState[]
  citations: ChatCitation[]
  status: 'streaming' | 'done' | 'failed' | 'cancelled'
  error?: WireError
}

function isCitation(value: unknown): value is ChatCitation {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.docId === 'string' &&
    typeof item.docTitle === 'string' &&
    typeof item.sourceUrl === 'string'
  )
}

function isToolError(value: unknown): value is ChatToolError {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return typeof item.kind === 'string' && typeof item.message === 'string'
}

function emptyAssistant(runId: string): ChatMessage {
  return {
    id: runId,
    role: 'assistant',
    content: '',
    tools: [],
    citations: [],
    status: 'streaming'
  }
}

function upsertAssistant(
  messages: ChatMessage[],
  runId: string,
  update: (message: ChatMessage) => ChatMessage
): ChatMessage[] {
  const index = messages.findIndex((message) => message.id === runId)
  if (index < 0) return [...messages, update(emptyAssistant(runId))]
  const next = [...messages]
  next[index] = update(next[index])
  return next
}

export function applyChatEvent(messages: ChatMessage[], payload: ChatEventPayload): ChatMessage[] {
  const data = payload.data ?? {}
  switch (payload.event) {
    case 'run.started':
      return messages.some((message) => message.id === payload.runId)
        ? messages
        : [...messages, emptyAssistant(payload.runId)]
    case 'message.delta': {
      const delta = typeof data.delta === 'string' ? data.delta : ''
      return upsertAssistant(messages, payload.runId, (message) => ({
        ...message,
        status: 'streaming',
        content: message.content + delta
      }))
    }
    case 'tool.call': {
      const callId = typeof data.callId === 'string' ? data.callId : ''
      const tool: ToolCardState = {
        callId,
        title: typeof data.title === 'string' ? data.title : '校园数据查询',
        argsSummary: typeof data.argsSummary === 'string' ? data.argsSummary : '',
        status: 'running'
      }
      return upsertAssistant(messages, payload.runId, (message) => ({
        ...message,
        tools: [...message.tools.filter((item) => item.callId !== callId), tool]
      }))
    }
    case 'tool.result': {
      const callId = typeof data.callId === 'string' ? data.callId : ''
      const ok = data.ok === true
      const summary = typeof data.summary === 'string' ? data.summary : ''
      const error = isToolError(data.error)
        ? data.error
        : ok
          ? undefined
          : { kind: 'INTERNAL', message: '查询失败', retryable: true }
      return upsertAssistant(messages, payload.runId, (message) => {
        const existing = message.tools.find((item) => item.callId === callId)
        const updated: ToolCardState = {
          callId,
          title: existing?.title ?? (typeof data.title === 'string' ? data.title : '校园数据查询'),
          argsSummary: existing?.argsSummary ?? '',
          status: 'done',
          ok,
          summary,
          error
        }
        const tools = existing
          ? message.tools.map((item) => (item.callId === callId ? updated : item))
          : [...message.tools, updated]
        return { ...message, tools }
      })
    }
    case 'run.completed': {
      const content = typeof data.content === 'string' ? data.content : ''
      const citations = Array.isArray(data.citations)
        ? (data.citations as unknown[]).filter(isCitation)
        : []
      return upsertAssistant(messages, payload.runId, (message) => ({
        ...message,
        content: content || message.content,
        citations,
        status: 'done'
      }))
    }
    case 'run.failed': {
      const kind = typeof data.kind === 'string' ? data.kind : 'INTERNAL'
      const message = typeof data.message === 'string' ? data.message : describeError({ kind })
      const retryable = data.retryable === true
      return upsertAssistant(messages, payload.runId, (current) =>
        kind === 'CANCELLED'
          ? { ...current, status: 'cancelled' }
          : { ...current, status: 'failed', error: { kind, message, retryable } }
      )
    }
    default:
      return messages
  }
}
