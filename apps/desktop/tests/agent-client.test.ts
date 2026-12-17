import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { describe, expect, it } from 'vitest'

import {
  AgentClientError,
  AgentRuntimeClient,
  type AgentRunCreatePayload
} from '../src/main/chat/agent-client'

interface RecordedRequest {
  method: string
  url: string
  auth?: string
  body: string
}

interface TestServer {
  url: string
  requests: RecordedRequest[]
  close: () => Promise<void>
}

async function listen(
  handler: (
    req: IncomingMessage,
    res: ServerResponse,
    body: string
  ) => void | Promise<void>
): Promise<TestServer> {
  const requests: RecordedRequest[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
    })
    req.on('end', () => {
      requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        auth: req.headers.authorization,
        body
      })
      void Promise.resolve(handler(req, res, body)).catch(() => {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(payload)
}

async function expectAgentError(promise: Promise<unknown>): Promise<AgentClientError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AgentClientError)
    return error as AgentClientError
  }
  throw new Error('预期抛出 AgentClientError')
}

function sseFrame(seq: number, event: string, data: Record<string, unknown>, runId = 'run-1'): string {
  const payload = JSON.stringify({ runId, seq, event, data })
  return `id: ${seq}\nevent: ${event}\ndata: ${payload}\n\n`
}

const BASE_PAYLOAD: AgentRunCreatePayload = {
  runId: 'run-1',
  conversationId: 'conv-12345678',
  text: '明天有什么课？',
  schoolId: 'school-1',
  schoolSlug: 'example-univ',
  capabilities: ['academic.schedule'],
  toolBridge: { url: 'http://127.0.0.1:9999/v1/tools/call', token: 'bridge-token-0123456789' },
  resetHistory: false
}

describe('本地 agent-runtime 客户端', () => {
  it('createRun 发送授权与请求体，并把 Problem 错误映射为 AgentClientError', async () => {
    let mode: 'ok' | 'rate' | 'validation' = 'ok'
    const server = await listen((_req, res, body) => {
      if (mode === 'rate') {
        sendJson(res, 429, {
          code: 'RATE_LIMITED_API',
          kind: 'RATE_LIMITED_API',
          message: '对话请求过于频繁，请稍后再试',
          retryable: true,
          traceId: 'trace-1'
        })
        return
      }
      if (mode === 'validation') {
        sendJson(res, 422, {
          code: 'VALIDATION_FAILED',
          kind: 'VALIDATION_FAILED',
          message: '请求参数校验失败',
          retryable: false,
          traceId: 'trace-2'
        })
        return
      }
      const parsed = JSON.parse(body) as { runId: string; conversationId: string }
      sendJson(res, 202, {
        runId: parsed.runId,
        conversationId: parsed.conversationId,
        status: 'running'
      })
    })
    try {
      const client = new AgentRuntimeClient({ baseUrl: `${server.url}/` })
      await client.createRun(BASE_PAYLOAD, 'access-token-abcdef')
      expect(server.requests).toHaveLength(1)
      expect(server.requests[0]).toMatchObject({
        method: 'POST',
        url: '/v1/runs',
        auth: 'Bearer access-token-abcdef'
      })
      expect(JSON.parse(server.requests[0].body)).toEqual(BASE_PAYLOAD)

      mode = 'rate'
      const rateError = await expectAgentError(client.createRun(BASE_PAYLOAD, 'access-token-abcdef'))
      expect(rateError.wire).toEqual({
        kind: 'RATE_LIMITED_API',
        message: '对话请求过于频繁，请稍后再试',
        retryable: true
      })

      mode = 'validation'
      const validationError = await expectAgentError(
        client.createRun(BASE_PAYLOAD, 'access-token-abcdef')
      )
      expect(validationError.wire).toEqual({
        kind: 'VALIDATION_FAILED',
        message: '请求参数校验失败',
        retryable: false
      })
    } finally {
      await server.close()
    }

    // 服务不可达 → UPSTREAM_DOWN
    const unreachable = new AgentRuntimeClient({ baseUrl: 'http://127.0.0.1:1' })
    const downError = await expectAgentError(unreachable.createRun(BASE_PAYLOAD, 'token'))
    expect(downError.wire.kind).toBe('UPSTREAM_DOWN')
    expect(downError.wire.retryable).toBe(true)
  })

  it('streamEvents 解析跨分片的 SSE 帧并回调完整事件', async () => {
    const frames = [
      ': keep-alive\n\n',
      sseFrame(1, 'run.started', { conversationId: 'conv-12345678' }),
      sseFrame(2, 'tool.call', {
        callId: 'call_1',
        tool: 'academic_get_schedule',
        title: '查询课表',
        argsSummary: '{"day":"tomorrow"}'
      }),
      'data: {"runId":"run-1","seq":99,"event":"unknown.event","data":{}}\n\n',
      'data: not-json\n\n',
      sseFrame(3, 'message.delta', { delta: '明天（2026-12-18，周五）有 1 门课。' }).replace(
        /\n/g,
        '\r\n'
      ),
      sseFrame(4, 'run.completed', {
        content: '明天（2026-12-18，周五）有 1 门课。',
        citations: [],
        toolCalls: 1
      })
    ].join('')
    const server = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      res.write(frames.slice(0, 37))
      res.write(frames.slice(37, 180))
      res.write(frames.slice(180))
      res.end()
    })
    try {
      const client = new AgentRuntimeClient({ baseUrl: server.url })
      const received: Array<{ seq: number; event: string; data: Record<string, unknown> }> = []
      await client.streamEvents('run-1', 'token-sse', (event) => {
        received.push({ seq: event.seq, event: event.event, data: event.data })
      })
      expect(received.map((item) => item.event)).toEqual([
        'run.started',
        'tool.call',
        'message.delta',
        'run.completed'
      ])
      expect(received[0].data).toEqual({ conversationId: 'conv-12345678' })
      expect(received[1].data.title).toBe('查询课表')
      expect(received[2].data).toEqual({ delta: '明天（2026-12-18，周五）有 1 门课。' })
      expect(received[3].data.toolCalls).toBe(1)
      expect(server.requests[0]).toMatchObject({
        method: 'GET',
        url: '/v1/runs/run-1/events',
        auth: 'Bearer token-sse'
      })
    } finally {
      await server.close()
    }
  })

  it('streamEvents 把错误响应当作 AgentClientError 抛出', async () => {
    const server = await listen((_req, res) => {
      sendJson(res, 401, {
        code: 'UNAUTHORIZED',
        kind: 'UNAUTHORIZED',
        message: '无权访问该运行',
        retryable: false,
        traceId: 'trace-3'
      })
    })
    try {
      const client = new AgentRuntimeClient({ baseUrl: server.url })
      const streamError = await expectAgentError(
        client.streamEvents('run-1', 'token-x', () => undefined)
      )
      expect(streamError.wire.kind).toBe('UNAUTHORIZED')
      expect(streamError.message).toBe('无权访问该运行')
    } finally {
      await server.close()
    }
  })

  it('streamEvents 支持 AbortSignal 中止', async () => {
    const server = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(sseFrame(1, 'message.delta', { delta: '第一段' }))
      const timer = setTimeout(() => res.end(), 5000)
      res.on('close', () => clearTimeout(timer))
    })
    try {
      const client = new AgentRuntimeClient({ baseUrl: server.url })
      const controller = new AbortController()
      const received: string[] = []
      const pending = client.streamEvents(
        'run-1',
        'token-x',
        (event) => {
          received.push(event.event)
          controller.abort()
        },
        controller.signal
      )
      await expect(pending).rejects.toThrow()
      expect(received).toEqual(['message.delta'])
    } finally {
      await server.close()
    }
  })

  it('cancelRun 转发取消请求并在失败时返回 false', async () => {
    let status = 200
    const server = await listen((_req, res) => {
      if (status === 200) sendJson(res, 200, { ok: true })
      else sendJson(res, 500, { kind: 'INTERNAL', message: 'boom', retryable: true })
    })
    try {
      const client = new AgentRuntimeClient({ baseUrl: server.url })
      expect(await client.cancelRun('run-1', 'token-cancel')).toBe(true)
      expect(server.requests[0]).toMatchObject({
        method: 'POST',
        url: '/v1/runs/run-1/cancel',
        auth: 'Bearer token-cancel'
      })
      status = 500
      expect(await client.cancelRun('run-1', 'token-cancel')).toBe(false)
    } finally {
      await server.close()
    }
    const unreachable = new AgentRuntimeClient({ baseUrl: 'http://127.0.0.1:1' })
    expect(await unreachable.cancelRun('run-1', 'token-cancel')).toBe(false)
  })
})
