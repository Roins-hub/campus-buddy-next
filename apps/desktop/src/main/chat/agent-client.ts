/** 本地 agent-runtime HTTP 客户端（POST /v1/runs、SSE events、cancel）。
 *
 * 仅由主进程调用 127.0.0.1；access token 只在请求头中传递，不写入日志。
 */

import type { ChatEventName, WireError } from '../../shared/ipc-types'

export interface AgentToolBridge {
  url: string
  token: string
}

export interface AgentRunCreatePayload {
  runId: string
  conversationId: string
  text: string
  schoolId?: string
  schoolSlug?: string
  capabilities?: string[]
  toolBridge?: AgentToolBridge
  resetHistory?: boolean
  /** BYOK 自定义模型（仅本次运行使用；API Key 只在内存与请求体中，不落盘、不写日志） */
  byokModel?: {
    baseUrl: string
    apiKey: string
    model: string
  }
}

export interface AgentRunEvent {
  runId: string
  seq: number
  event: ChatEventName
  data: Record<string, unknown>
}

const CHAT_EVENT_NAMES: ReadonlySet<string> = new Set<ChatEventName>([
  'run.started',
  'message.delta',
  'tool.call',
  'tool.result',
  'run.completed',
  'run.failed'
])

export class AgentClientError extends Error {
  constructor(readonly wire: WireError) {
    super(wire.message)
    this.name = 'AgentClientError'
  }
}

export function isChatEventName(value: string): value is ChatEventName {
  return CHAT_EVENT_NAMES.has(value)
}

function wireFromProblem(status: number, text: string): WireError {
  try {
    const body = JSON.parse(text) as Record<string, unknown>
    if (typeof body.kind === 'string' && typeof body.message === 'string') {
      return {
        kind: body.kind,
        message: body.message,
        retryable: Boolean(body.retryable)
      }
    }
  } catch {
    // 非 JSON 响应按状态码映射
  }
  if (status === 401) return { kind: 'UNAUTHORIZED', message: '登录已过期，请重新登录', retryable: false }
  if (status === 403) return { kind: 'FORBIDDEN', message: '没有权限执行该操作', retryable: false }
  if (status === 404) return { kind: 'NOT_FOUND', message: '运行不存在或已过期', retryable: false }
  if (status === 429) return { kind: 'RATE_LIMITED_API', message: '操作过于频繁，请稍后再试', retryable: true }
  if (status >= 500) return { kind: 'UPSTREAM_DOWN', message: '助手服务暂时不可用，请稍后重试', retryable: true }
  return { kind: 'BAD_REQUEST', message: '请求未被助手服务接受', retryable: false }
}

function parseSseBlock(block: string): AgentRunEvent | null {
  let eventName = ''
  const dataLines: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice('event:'.length).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice('data:'.length).trimStart())
  }
  if (dataLines.length === 0) return null
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
  } catch {
    return null
  }
  const runId = typeof parsed.runId === 'string' ? parsed.runId : ''
  const rawEvent = typeof parsed.event === 'string' ? parsed.event : eventName
  if (!runId || !isChatEventName(rawEvent)) return null
  const data =
    parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : {}
  const seq = typeof parsed.seq === 'number' ? parsed.seq : 0
  return { runId, seq, event: rawEvent, data }
}

export interface AgentRuntimeClientOptions {
  baseUrl: string
  fetchImpl?: typeof fetch
  requestTimeoutMs?: number
}

export class AgentRuntimeClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: AgentRuntimeClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  async createRun(payload: AgentRunCreatePayload, token: string): Promise<void> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/runs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.options.requestTimeoutMs ?? 15_000)
      })
    } catch {
      throw new AgentClientError({
        kind: 'UPSTREAM_DOWN',
        message: '助手服务暂时不可用，请稍后重试',
        retryable: true
      })
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new AgentClientError(wireFromProblem(response.status, text))
    }
    await response.body?.cancel().catch(() => undefined)
  }

  /** 订阅运行事件流直到终态（或 signal 中止）；按到达顺序回调。 */
  async streamEvents(
    runId: string,
    token: string,
    onEvent: (event: AgentRunEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/runs/${encodeURIComponent(runId)}/events`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream'
        },
        signal
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new AgentClientError({
        kind: 'UPSTREAM_DOWN',
        message: '助手服务暂时不可用，请稍后重试',
        retryable: true
      })
    }
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '')
      throw new AgentClientError(wireFromProblem(response.status, text))
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let boundary = buffer.indexOf('\n\n')
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const event = parseSseBlock(block)
          if (event) onEvent(event)
          boundary = buffer.indexOf('\n\n')
        }
      }
      const tail = parseSseBlock(buffer.trim())
      if (tail) onEvent(tail)
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // 读取器可能已关闭
      }
    }
  }

  async cancelRun(runId: string, token: string): Promise<boolean> {
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/v1/runs/${encodeURIComponent(runId)}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(this.options.requestTimeoutMs ?? 15_000)
        }
      )
      await response.body?.cancel().catch(() => undefined)
      return response.ok
    } catch {
      return false
    }
  }
}
