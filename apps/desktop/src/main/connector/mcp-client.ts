/** 最小 MCP stdio 客户端（newline-delimited JSON-RPC 2.0），对接 Python 连接器进程。
 *
 * - stdout 只承载 JSON-RPC；stderr 中的 `BIND_URL=` 事件行会回调给桌面主进程打开本机绑定页窗口；
 * - 工具调用统一返回 {ok, data?, error?} 信封；进程异常/超时映射为 UPSTREAM_DOWN，下次调用自动重启。
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

import type { WireError } from '../../shared/ipc-types'

export interface McpToolEnvelope {
  ok: boolean
  data?: Record<string, unknown>
  error?: WireError
}

export interface McpConnectorClientOptions {
  command: string
  args: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  defaultTimeoutMs?: number
  spawnImpl?: typeof spawn
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

const BIND_URL_PREFIX = 'BIND_URL='

export class McpConnectorClient {
  private child?: ChildProcessWithoutNullStreams
  private readonly pending = new Map<number, PendingCall>()
  private nextId = 1
  private stdoutBuffer = ''
  private stderrBuffer = ''
  private initialized = false
  private starting?: Promise<void>
  private bindUrlHandler?: (url: string) => void

  constructor(private options: McpConnectorClientOptions) {}

  /** 切换学校/适配器后更新启动配置并重启连接器子进程（下次调用时懒启动）。 */
  reconfigure(patch: Partial<McpConnectorClientOptions>): void {
    this.close()
    this.options = { ...this.options, ...patch }
  }

  setBindUrlHandler(handler?: (url: string) => void): void {
    this.bindUrlHandler = handler
  }

  private async start(): Promise<void> {
    const spawnImpl = this.options.spawnImpl ?? spawn
    const child = spawnImpl(this.options.command, this.options.args, {
      cwd: this.options.cwd,
      env: this.options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    }) as ChildProcessWithoutNullStreams
    this.child = child
    this.initialized = false
    this.stdoutBuffer = ''
    this.stderrBuffer = ''
    let gone = false

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk))
    child.stderr.on('data', (chunk: string) => this.onStderr(chunk))
    child.on('error', (error: Error) => {
      if (gone) return
      gone = true
      this.onChildGone(child, error)
    })
    child.on('exit', (code: number | null) => {
      if (gone) return
      gone = true
      this.onChildGone(child, new Error(`connector exited code=${code ?? 'unknown'}`))
    })

    try {
      const result = (await this.sendRequest(
        'initialize',
        {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'campus-buddy-desktop', version: '0.1.0' }
        },
        15_000
      )) as Record<string, unknown>
      if (!result || typeof result !== 'object') throw new Error('initialize 响应无效')
      this.writeLine({ jsonrpc: '2.0', method: 'notifications/initialized' })
      this.initialized = true
    } catch (error) {
      this.killChild(child)
      throw error
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.initialized && this.child) return
    if (this.starting) {
      await this.starting
      return
    }
    this.starting = this.start().finally(() => {
      this.starting = undefined
    })
    await this.starting
  }

  private killChild(child: ChildProcessWithoutNullStreams | undefined): void {
    if (!child) return
    try {
      child.kill()
    } catch {
      // 进程可能已退出
    }
    if (this.child === child) this.child = undefined
    this.initialized = false
  }

  private onChildGone(child: ChildProcessWithoutNullStreams, error: Error): void {
    // 旧子进程在 reconfigure 后退出时不能影响已启动的新子进程的待处理请求
    if (this.child !== child) return
    this.child = undefined
    this.initialized = false
    for (const [id, call] of this.pending.entries()) {
      clearTimeout(call.timer)
      this.pending.delete(id)
      call.reject(error)
    }
  }

  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk
    let newline = this.stdoutBuffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
      if (line) this.handleMessage(line)
      newline = this.stdoutBuffer.indexOf('\n')
    }
  }

  private handleMessage(line: string): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    if (message.id === undefined || message.id === null) return
    const id = Number(message.id)
    const call = this.pending.get(id)
    if (!call) return
    clearTimeout(call.timer)
    this.pending.delete(id)
    if (message.error && typeof message.error === 'object') {
      const errorObject = message.error as Record<string, unknown>
      call.reject(new Error(String(errorObject.message ?? 'MCP 请求失败')))
    } else {
      call.resolve(message.result)
    }
  }

  private onStderr(chunk: string): void {
    this.stderrBuffer += chunk
    let newline = this.stderrBuffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.stderrBuffer.slice(0, newline).trim()
      this.stderrBuffer = this.stderrBuffer.slice(newline + 1)
      if (line.startsWith(BIND_URL_PREFIX)) {
        const url = line.slice(BIND_URL_PREFIX.length).trim()
        if (url.startsWith('http://127.0.0.1:') && this.bindUrlHandler) {
          this.bindUrlHandler(url)
        }
      }
      newline = this.stderrBuffer.indexOf('\n')
    }
  }

  private writeLine(payload: Record<string, unknown>): void {
    const child = this.child
    if (!child || !child.stdin.writable) throw new Error('连接器进程不可用')
    child.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  private sendRequest(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    const id = this.nextId
    this.nextId += 1
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP 请求超时: ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.writeLine({ jsonrpc: '2.0', id, method, params })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error('写入 MCP 请求失败'))
      }
    })
  }

  async listTools(): Promise<Array<{ name: string }>> {
    await this.ensureStarted()
    const result = (await this.sendRequest('tools/list', {}, 15_000)) as {
      tools?: Array<{ name: string }>
    }
    return result.tools ?? []
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
    options: { timeoutMs?: number } = {}
  ): Promise<McpToolEnvelope> {
    try {
      await this.ensureStarted()
      const result = (await this.sendRequest(
        'tools/call',
        { name, arguments: args },
        options.timeoutMs ?? this.options.defaultTimeoutMs ?? 30_000
      )) as Record<string, unknown>
      return this.parseToolResult(result)
    } catch {
      return {
        ok: false,
        error: { kind: 'UPSTREAM_DOWN', message: '本地连接器不可用，请稍后重试', retryable: true }
      }
    }
  }

  private parseToolResult(result: Record<string, unknown>): McpToolEnvelope {
    if (result.structuredContent && typeof result.structuredContent === 'object') {
      const envelope = this.asEnvelope(result.structuredContent as Record<string, unknown>)
      if (envelope) return envelope
    }
    const content = Array.isArray(result.content) ? result.content : []
    for (const item of content as Array<Record<string, unknown>>) {
      if (typeof item?.text === 'string') {
        try {
          const parsed = JSON.parse(item.text) as Record<string, unknown>
          const envelope = this.asEnvelope(parsed)
          if (envelope) return envelope
        } catch {
          // 不是 JSON，继续尝试下一段
        }
      }
    }
    return {
      ok: false,
      error: { kind: 'INTERNAL', message: '连接器返回结果无法解析', retryable: true }
    }
  }

  private asEnvelope(value: Record<string, unknown>): McpToolEnvelope | null {
    if (typeof value.ok !== 'boolean') return null
    const envelope: McpToolEnvelope = { ok: value.ok }
    if (value.data && typeof value.data === 'object') {
      envelope.data = value.data as Record<string, unknown>
    }
    if (value.error && typeof value.error === 'object') {
      const error = value.error as Record<string, unknown>
      envelope.error = {
        kind: String(error.kind ?? 'INTERNAL'),
        message: String(error.message ?? '连接器返回错误'),
        retryable: Boolean(error.retryable)
      }
    }
    return envelope
  }

  close(): void {
    for (const [id, call] of this.pending.entries()) {
      clearTimeout(call.timer)
      this.pending.delete(id)
      call.reject(new Error('连接器客户端已关闭'))
    }
    const child = this.child
    this.child = undefined
    this.initialized = false
    this.killChild(child)
  }
}
