/** 真实连接器适配器：把 Python 连接器的 MCP 工具结果映射为桌面端 IPC 契约结构。 */

import type {
  AcademicResponse,
  CalendarData,
  ConnectorBindResult,
  ConnectorStatus,
  ExamsData,
  GradesData,
  GradesQuery,
  OkResult,
  ScheduleData,
  ScheduleQuery,
  WireError
} from '../../shared/ipc-types'
import type { ConnectorBackend } from '../backend/types'
import type { McpConnectorClient, McpToolEnvelope } from './mcp-client'

function toWire(error?: WireError): WireError {
  return error ?? { kind: 'INTERNAL', message: '连接器返回异常', retryable: true }
}

export class RealConnectorAdapter implements ConnectorBackend {
  private lastCheckedAt?: string

  constructor(
    private readonly client: McpConnectorClient,
    private readonly openBindWindow?: (url: string) => void | (() => void)
  ) {}

  private call(
    name: string,
    args: Record<string, unknown> = {},
    timeoutMs = 30_000
  ): Promise<McpToolEnvelope> {
    return this.client.callTool(name, args, { timeoutMs })
  }

  async getStatus(capabilities: string[]): Promise<ConnectorStatus> {
    const envelope = await this.call('auth_get_status', {})
    if (!envelope.ok || !envelope.data) return { bound: false, capabilities }
    const data = envelope.data
    const bound = data.bound === true
    if (bound && !this.lastCheckedAt) this.lastCheckedAt = new Date().toISOString()
    if (!bound) this.lastCheckedAt = undefined
    const status: ConnectorStatus = { bound, capabilities }
    if (bound && typeof data.maskedAccount === 'string') {
      status.maskedAccount = data.maskedAccount
    }
    if (bound && this.lastCheckedAt) status.lastCheckedAt = this.lastCheckedAt
    if (data.loginPending === true) status.loginPending = true
    return status
  }

  async logout(): Promise<OkResult> {
    await this.call('auth_logout', {})
    this.lastCheckedAt = undefined
    return { ok: true }
  }

  async calendar(): Promise<AcademicResponse<CalendarData>> {
    const envelope = await this.call('academic_get_calendar', {})
    if (!envelope.ok || !envelope.data) return { ok: false, error: toWire(envelope.error) }
    const data = envelope.data as unknown as CalendarData
    return { ok: true, data: { ...data, source: data.source ?? 'school_profile' } }
  }

  async schedule(query: ScheduleQuery): Promise<AcademicResponse<ScheduleData>> {
    const args: Record<string, unknown> = {}
    if (query.term) args.term = query.term
    if (query.day) args.day = query.day
    if (query.weekday !== undefined) args.weekday = query.weekday
    if (query.week !== undefined) args.week = query.week
    const envelope = await this.call('academic_get_schedule', args)
    if (!envelope.ok || !envelope.data) return { ok: false, error: toWire(envelope.error) }
    const data = envelope.data as unknown as ScheduleData
    return {
      ok: true,
      data: {
        ...data,
        courses: Array.isArray(data.courses) ? data.courses : [],
        source: data.source ?? 'school_system'
      }
    }
  }

  async grades(query: GradesQuery = {}): Promise<AcademicResponse<GradesData>> {
    const args: Record<string, unknown> = {}
    if (query.term) args.term = query.term
    const envelope = await this.call('academic_get_grades', args)
    if (!envelope.ok || !envelope.data) return { ok: false, error: toWire(envelope.error) }
    const data = envelope.data as unknown as GradesData
    return { ok: true, data: { ...data, items: Array.isArray(data.items) ? data.items : [] } }
  }

  async exams(query: GradesQuery = {}): Promise<AcademicResponse<ExamsData>> {
    const args: Record<string, unknown> = {}
    if (query.term) args.term = query.term
    const envelope = await this.call('academic_get_exams', args)
    if (!envelope.ok || !envelope.data) return { ok: false, error: toWire(envelope.error) }
    const data = envelope.data as unknown as ExamsData
    return { ok: true, data: { ...data, items: Array.isArray(data.items) ? data.items : [] } }
  }

  async bind(options: { switchAccount?: boolean } = {}): Promise<ConnectorBindResult> {
    let closeWindow: (() => void) | undefined
    this.client.setBindUrlHandler((url) => {
      if (!this.openBindWindow) return
      const result = this.openBindWindow(url)
      if (typeof result === 'function') closeWindow = result
    })
    try {
      const envelope = await this.call(
        'auth_bind',
        { switchAccount: options.switchAccount === true },
        100_000
      )
      if (!envelope.ok || !envelope.data) {
        return { ok: false, error: toWire(envelope.error) }
      }
      const data = envelope.data
      this.lastCheckedAt = new Date().toISOString()
      const result: ConnectorBindResult = { ok: true }
      if (typeof data.maskedAccount === 'string') result.maskedAccount = data.maskedAccount
      if (typeof data.subjectRef === 'string') result.subjectRef = data.subjectRef
      return result
    } finally {
      this.client.setBindUrlHandler(undefined)
      if (closeWindow) {
        try {
          closeWindow()
        } catch {
          // 窗口可能已关闭
        }
      }
    }
  }
}
