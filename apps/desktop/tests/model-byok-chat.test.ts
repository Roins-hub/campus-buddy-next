import { describe, expect, it } from 'vitest'

import type { ControlPlaneBackend } from '../src/main/backend/types'
import type { AgentRunCreatePayload, AgentRunEvent } from '../src/main/chat/agent-client'
import { RealChatBackend, type RuntimeClientLike } from '../src/main/chat/real-chat'
import type { ToolBridgeServer } from '../src/main/chat/tool-bridge'
import type { ChatEventPayload } from '../src/shared/ipc-types'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor<T>(getter: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await sleep(10)
  }
  throw new Error('等待条件超时')
}

function makeControlPlane(): ControlPlaneBackend {
  return {
    status: () => ({ signedIn: true }),
    login: () => ({ ok: true }),
    logout: () => ({ ok: true }),
    requestEmailCode: () => ({ ok: true }),
    verifyEmail: () => ({ ok: true }),
    listSchools: () => [],
    selectSchool: () => ({ ok: true }),
    getAccessToken: async () => 'access-token-1234567890'
  }
}

function makeBridge(): ToolBridgeServer {
  return {
    ensureStarted: async () => 'http://127.0.0.1:1/tool',
    issueToken: () => 'bridge-token-0123456789',
    revokeToken: () => undefined
  } as unknown as ToolBridgeServer
}

class CapturingRuntimeClient implements RuntimeClientLike {
  payloads: AgentRunCreatePayload[] = []

  async createRun(payload: AgentRunCreatePayload): Promise<void> {
    this.payloads.push(payload)
  }

  async streamEvents(
    runId: string,
    _token: string,
    onEvent: (event: AgentRunEvent) => void
  ): Promise<void> {
    onEvent({ runId, seq: 1, event: 'run.started', data: {} })
    onEvent({
      runId,
      seq: 2,
      event: 'run.completed',
      data: { content: '完成', citations: [], toolCalls: 0 }
    })
  }

  async cancelRun(): Promise<boolean> {
    return true
  }
}

async function sendAndCapture(
  getByokModel?: () => { baseUrl: string; apiKey: string; model: string } | undefined
): Promise<{ payload: AgentRunCreatePayload; events: ChatEventPayload[] }> {
  const runtimeClient = new CapturingRuntimeClient()
  const events: ChatEventPayload[] = []
  const chat = new RealChatBackend({
    controlPlane: makeControlPlane(),
    toolBridge: makeBridge(),
    runtimeClient,
    supervisor: { ensureReady: async () => undefined },
    getSelectedSchool: async () => ({
      id: 'school-uuid-1',
      slug: 'example-univ',
      capabilities: ['academic.schedule']
    }),
    ...(getByokModel ? { getByokModel } : {})
  })
  await chat.send({ conversationId: 'conv-12345678', text: '你好' }, (payload) => {
    events.push(payload)
  })
  const payload = await waitFor(() => runtimeClient.payloads[0])
  return { payload, events }
}

describe('RealChatBackend BYOK 传递', () => {
  it('启用自定义模型时把 baseUrl/apiKey/model 附带到本次运行载荷', async () => {
    const byok = {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-byok-chat-0001',
      model: 'deepseek-chat'
    }
    const { payload, events } = await sendAndCapture(() => byok)
    expect(payload.byokModel).toEqual(byok)
    expect(payload.toolBridge?.url).toContain('127.0.0.1')
    await waitFor(() =>
      events.some((event) => event.event === 'run.completed') ? true : undefined
    )
  })

  it('未启用或未提供自定义模型时不附带 byokModel', async () => {
    const disabled = await sendAndCapture(() => undefined)
    expect(disabled.payload.byokModel).toBeUndefined()
    const notProvided = await sendAndCapture()
    expect(notProvided.payload.byokModel).toBeUndefined()
  })
})
