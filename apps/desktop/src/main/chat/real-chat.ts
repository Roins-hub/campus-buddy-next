/** 真实助手链路：桌面主进程 → 本机 agent-runtime（/v1/runs SSE）→ 控制面模型网关。
 *
 * 每次运行：签发一次性 toolBridge 令牌复用桌面已绑定连接器会话；运行结束/取消/重置即吊销。
 * 事件通过主进程回调转发给渲染层（campus:chat:event）。
 */

import { randomUUID } from 'node:crypto'

import type { ChatSendRequest, WireError } from '../../shared/ipc-types'
import type {
  ChatBackend,
  ChatEventEmitter,
  ControlPlaneBackend
} from '../backend/types'
import { AgentClientError, type AgentRunCreatePayload, type AgentRunEvent } from './agent-client'
import type { ToolBridgeServer } from './tool-bridge'

export interface RuntimeSupervisorLike {
  ensureReady(): Promise<void>
}

export interface RuntimeClientLike {
  createRun(payload: AgentRunCreatePayload, token: string): Promise<void>
  streamEvents(
    runId: string,
    token: string,
    onEvent: (event: AgentRunEvent) => void,
    signal?: AbortSignal
  ): Promise<void>
  cancelRun(runId: string, token: string): Promise<boolean>
}

export interface RealChatBackendDeps {
  controlPlane: ControlPlaneBackend
  toolBridge: ToolBridgeServer
  runtimeClient: RuntimeClientLike
  supervisor: RuntimeSupervisorLike
  getSelectedSchool: () => Promise<{ id?: string; slug: string; capabilities: string[] } | undefined>
  /** BYOK：启用自定义模型时返回本次运行要直连的模型服务配置 */
  getByokModel?: () => { baseUrl: string; apiKey: string; model: string } | undefined
}

interface ActiveRun {
  abort: AbortController
  token?: string
  bridgeToken?: string
  cancelled: boolean
}

function asWire(error: unknown): WireError {
  if (error instanceof AgentClientError) return error.wire
  const candidate = error as { wire?: unknown } | null
  if (candidate && typeof candidate.wire === 'object' && candidate.wire !== null) {
    const wire = candidate.wire as Partial<WireError>
    if (typeof wire.kind === 'string' && typeof wire.message === 'string') {
      return { kind: wire.kind, message: wire.message, retryable: Boolean(wire.retryable) }
    }
  }
  return { kind: 'UPSTREAM_DOWN', message: '助手暂时不可用，请稍后重试', retryable: true }
}

export class RealChatBackend implements ChatBackend {
  private readonly runs = new Map<string, ActiveRun>()

  constructor(private readonly deps: RealChatBackendDeps) {}

  async send(input: ChatSendRequest, emit: ChatEventEmitter): Promise<{ runId: string }> {
    const runId = randomUUID()
    const active: ActiveRun = { abort: new AbortController(), cancelled: false }
    this.runs.set(runId, active)
    void this.execute(runId, input, emit, active)
    return { runId }
  }

  async cancel(runId: string): Promise<{ ok: boolean }> {
    const active = this.runs.get(runId)
    if (!active) return { ok: false }
    active.cancelled = true
    if (!active.token) return { ok: true }
    const ok = await this.deps.runtimeClient.cancelRun(runId, active.token)
    return { ok }
  }

  reset(): void {
    for (const [runId, active] of this.runs) {
      active.cancelled = true
      active.abort.abort()
      if (active.token) void this.deps.runtimeClient.cancelRun(runId, active.token)
    }
    this.runs.clear()
  }

  dispose(): void {
    this.reset()
  }

  get activeRunCount(): number {
    return this.runs.size
  }

  private emitFailed(
    emit: ChatEventEmitter,
    runId: string,
    kind: string,
    message: string,
    retryable: boolean
  ): void {
    emit({ runId, event: 'run.failed', data: { kind, message, retryable } })
  }

  private async execute(
    runId: string,
    input: ChatSendRequest,
    emit: ChatEventEmitter,
    active: ActiveRun
  ): Promise<void> {
    try {
      if (active.cancelled) {
        this.emitFailed(emit, runId, 'CANCELLED', '已取消本次回答', true)
        return
      }
      const school = await this.deps.getSelectedSchool()
      if (!school || !school.id) {
        this.emitFailed(emit, runId, 'NOT_CONFIGURED', '尚未选择学校，请先选择学校后再提问', false)
        return
      }
      let token = ''
      try {
        const getter = this.deps.controlPlane.getAccessToken
        token = getter ? await getter.call(this.deps.controlPlane) : ''
      } catch (error) {
        const wire = asWire(error)
        this.emitFailed(emit, runId, wire.kind, wire.message, wire.retryable)
        return
      }
      if (!token) {
        this.emitFailed(emit, runId, 'UNAUTHORIZED', '登录已过期，请重新登录', false)
        return
      }
      active.token = token
      try {
        await this.deps.supervisor.ensureReady()
      } catch {
        this.emitFailed(
          emit,
          runId,
          'NOT_CONFIGURED',
          '本地助手服务尚未就绪，请检查安装或稍后重试',
          true
        )
        return
      }
      if (active.cancelled) {
        this.emitFailed(emit, runId, 'CANCELLED', '已取消本次回答', true)
        return
      }
      let bridgeUrl = ''
      let bridgeToken = ''
      try {
        bridgeUrl = await this.deps.toolBridge.ensureStarted()
        bridgeToken = this.deps.toolBridge.issueToken()
      } catch {
        this.emitFailed(emit, runId, 'UPSTREAM_DOWN', '本地查询通道启动失败，请稍后重试', true)
        return
      }
      active.bridgeToken = bridgeToken
      const payload: AgentRunCreatePayload = {
        runId,
        conversationId: input.conversationId,
        text: input.text,
        schoolId: school.id,
        schoolSlug: school.slug,
        capabilities: [...school.capabilities],
        toolBridge: { url: bridgeUrl, token: bridgeToken },
        resetHistory: false
      }
      const byok = this.deps.getByokModel?.()
      if (byok) {
        payload.byokModel = {
          baseUrl: byok.baseUrl,
          apiKey: byok.apiKey,
          model: byok.model
        }
      }
      await this.deps.runtimeClient.createRun(payload, token)
      if (active.cancelled) {
        await this.deps.runtimeClient.cancelRun(runId, token)
      }
      await this.deps.runtimeClient.streamEvents(
        runId,
        token,
        (event) => {
          if (active.abort.signal.aborted) return
          emit({ runId: event.runId || runId, event: event.event, data: event.data })
        },
        active.abort.signal
      )
    } catch (error) {
      if (active.abort.signal.aborted) return
      const wire = asWire(error)
      this.emitFailed(emit, runId, wire.kind, wire.message, wire.retryable)
    } finally {
      if (active.bridgeToken) this.deps.toolBridge.revokeToken(active.bridgeToken)
      this.runs.delete(runId)
    }
  }
}
