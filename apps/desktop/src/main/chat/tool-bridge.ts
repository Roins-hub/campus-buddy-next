/** 本机回环工具桥：供本地 agent-runtime 复用桌面已绑定的连接器会话执行只读教务查询。
 *
 * - 仅监听 127.0.0.1 随机端口；每次运行签发一次性 Bearer 令牌，运行结束即吊销；
 * - 工具白名单仅 4 个只读教务工具，拒绝任何写操作或未知工具；
 * - 请求/响应均为 `{ok, data?, error?}` 信封，不记录令牌与正文日志。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { ScheduleQuery, WireError } from '../../shared/ipc-types'
import type { ConnectorBackend } from '../backend/types'

export const ALLOWED_BRIDGE_TOOLS = new Set([
  'academic_get_calendar',
  'academic_get_schedule',
  'academic_get_grades',
  'academic_get_exams'
])

export interface ToolBridgeOptions {
  connector: ConnectorBackend
  maxBodyBytes?: number
}

interface Envelope {
  ok: boolean
  data?: unknown
  error?: WireError
}

function errorEnvelope(kind: string, message: string, retryable = false): Envelope {
  return { ok: false, error: { kind, message, retryable } }
}

function sendJson(res: ServerResponse, status: number, body: Envelope): void {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(payload)
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function parseTerm(raw: unknown): Record<string, unknown> | undefined | null {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const term = raw as Record<string, unknown>
  for (const key of Object.keys(term)) {
    if (key !== 'year' && key !== 'semester') return null
  }
  if (term.year !== undefined && !isIntInRange(term.year, 2000, 2100)) return null
  if (term.semester !== undefined && term.semester !== 1 && term.semester !== 2 && term.semester !== 3) {
    return null
  }
  return { ...(term.year !== undefined ? { year: term.year as number } : {}), ...(term.semester !== undefined ? { semester: term.semester as 1 | 2 | 3 } : {}) }
}

function parseScheduleQuery(args: Record<string, unknown>): ScheduleQuery | null {
  const query: ScheduleQuery = {}
  const term = parseTerm(args.term)
  if (term === null) return null
  if (term) query.term = term
  if (args.day !== undefined) {
    if (
      args.day !== 'today' &&
      args.day !== 'tomorrow' &&
      args.day !== 'this_week' &&
      args.day !== 'next_week'
    ) {
      return null
    }
    query.day = args.day
  }
  if (args.weekday !== undefined) {
    if (!isIntInRange(args.weekday, 1,7)) return null
    query.weekday = args.weekday
  }
  if (args.week !== undefined) {
    if (!isIntInRange(args.week, 1, 30)) return null
    query.week = args.week
  }
  return query
}

function parseTermQuery(args: Record<string, unknown>): { term?: ScheduleQuery['term'] } | null {
  const term = parseTerm(args.term)
  if (term === null) return null
  return term ? { term } : {}
}

export class ToolBridgeServer {
  private server?: Server
  private port?: number
  private starting?: Promise<void>
  private readonly tokens = new Set<string>()
  private readonly maxBodyBytes: number

  constructor(private readonly options: ToolBridgeOptions) {
    this.maxBodyBytes = options.maxBodyBytes ?? 64 * 1024
  }

  get activeTokenCount(): number {
    return this.tokens.size
  }

  /** 启动回环监听（幂等）；返回工具调用地址。 */
  async ensureStarted(): Promise<string> {
    if (!this.server) {
      if (!this.starting) {
        this.starting = this.start().finally(() => {
          this.starting = undefined
        })
      }
      await this.starting
    }
    if (this.port === undefined) throw new Error('工具桥启动失败')
    return `http://127.0.0.1:${this.port}/v1/tools/call`
  }

  private start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handle(req, res).catch(() => {
          if (!res.headersSent) sendJson(res, 500, errorEnvelope('INTERNAL', '本地工具桥异常', true))
          else res.end()
        })
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject)
        this.server = server
        this.port = (server.address() as AddressInfo).port
        resolve()
      })
    })
  }

  issueToken(): string {
    const token = randomBytes(24).toString('base64url')
    this.tokens.add(token)
    return token
  }

  revokeToken(token: string): void {
    this.tokens.delete(token)
  }

  private isAuthorized(header: string | undefined): boolean {
    if (!header) return false
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    if (!match) return false
    const provided = Buffer.from(match[1])
    let valid = false
    for (const token of this.tokens) {
      const expected = Buffer.from(token)
      if (expected.length === provided.length && timingSafeEqual(expected, provided)) {
        valid = true
      }
    }
    return valid
  }

  private async readBody(req: IncomingMessage): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let size = 0
      const chunks: Buffer[] = []
      let done = false
      req.on('data', (chunk: Buffer) => {
        if (done) return
        size += chunk.length
        if (size > this.maxBodyBytes) {
          done = true
          resolve(null)
          // 丢弃剩余请求体但保持连接，以便返回 413 而不是直接断开
          req.resume()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (done) return
        done = true
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
      req.on('error', () => {
        if (done) return
        done = true
        resolve(null)
      })
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/v1/tools/call') {
      sendJson(res, 404, errorEnvelope('NOT_FOUND', '接口不存在'))
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, errorEnvelope('BAD_REQUEST', '请求方法不允许'))
      return
    }
    if (!this.isAuthorized(req.headers.authorization)) {
      sendJson(res, 401, errorEnvelope('UNAUTHORIZED', '工具桥令牌无效'))
      return
    }
    const rawBody = await this.readBody(req)
    if (rawBody === null) {
      sendJson(res, 413, errorEnvelope('BAD_REQUEST', '请求体过大'))
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(rawBody)
    } catch {
      sendJson(res, 400, errorEnvelope('BAD_REQUEST', '请求体不是合法 JSON'))
      return
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      sendJson(res, 400, errorEnvelope('BAD_REQUEST', '请求体格式不正确'))
      return
    }
    const body = parsed as Record<string, unknown>
    const name = body.name
    if (typeof name !== 'string' || !ALLOWED_BRIDGE_TOOLS.has(name)) {
      sendJson(res, 403, errorEnvelope('UNSUPPORTED_CAPABILITY', '当前能力不支持该工具'))
      return
    }
    const rawArgs = body.arguments
    if (rawArgs !== undefined && (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))) {
      sendJson(res, 400, errorEnvelope('BAD_REQUEST', '工具参数格式不正确'))
      return
    }
    const args = (rawArgs ?? {}) as Record<string, unknown>
    try {
      const envelope = await this.dispatch(name, args)
      sendJson(res, 200, envelope)
    } catch {
      sendJson(res, 200, errorEnvelope('UPSTREAM_DOWN', '本地连接器不可用，请稍后重试', true))
    }
  }

  private async dispatch(name: string, args: Record<string, unknown>): Promise<Envelope> {
    const connector = this.options.connector
    if (name === 'academic_get_calendar') {
      return this.normalize(await connector.calendar())
    }
    if (name === 'academic_get_schedule') {
      const query = parseScheduleQuery(args)
      if (!query) return errorEnvelope('BAD_REQUEST', '课表查询参数不合法')
      return this.normalize(await connector.schedule(query))
    }
    if (name === 'academic_get_grades') {
      const query = parseTermQuery(args)
      if (!query) return errorEnvelope('BAD_REQUEST', '成绩查询参数不合法')
      return this.normalize(await connector.grades(query))
    }
    if (name === 'academic_get_exams') {
      const query = parseTermQuery(args)
      if (!query) return errorEnvelope('BAD_REQUEST', '考试查询参数不合法')
      return this.normalize(await connector.exams(query))
    }
    return errorEnvelope('UNSUPPORTED_CAPABILITY', '当前能力不支持该工具')
  }

  private normalize(result: { ok: boolean; data?: unknown; error?: WireError }): Envelope {
    if (result.ok) {
      const envelope: Envelope = { ok: true }
      if (result.data !== undefined) envelope.data = result.data
      return envelope
    }
    return {
      ok: false,
      error: result.error ?? { kind: 'INTERNAL', message: '连接器返回异常', retryable: true }
    }
  }

  async close(): Promise<void> {
    this.tokens.clear()
    const server = this.server
    this.server = undefined
    this.port = undefined
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
}
