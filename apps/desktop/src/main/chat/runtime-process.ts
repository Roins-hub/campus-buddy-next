/** 本地 agent-runtime 子进程管理：解析启动命令、按需拉起并等待 /healthz 就绪。 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { resolveSidecarRoot } from '../connector/launch'

export interface AgentRuntimeLaunchConfig {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  url: string
}

export function resolveAgentRuntimeUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CAMPUS_DESKTOP_AGENT_RUNTIME_URL ?? 'http://127.0.0.1:8765').replace(/\/+$/, '')
}

function portOf(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.port) return parsed.port
    return parsed.protocol === 'https:' ? '443' : '80'
  } catch {
    return '8765'
  }
}

export function resolveAgentRuntimeLaunch(
  repoRoot: string,
  controlPlaneUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): AgentRuntimeLaunchConfig {
  const runtimeDir =
    env.CAMPUS_DESKTOP_AGENT_RUNTIME_DIR ?? join(repoRoot, 'apps', 'agent-runtime')
  const url = resolveAgentRuntimeUrl(env)
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    CAMPUS_AGENT_HOST: '127.0.0.1',
    CAMPUS_AGENT_PORT: portOf(url),
    CAMPUS_AGENT_CONTROL_PLANE_URL: controlPlaneUrl,
    // 桌面端每次运行通过 toolBridge 复用已绑定连接器会话，独立运行时不再拉起第二个连接器
    CAMPUS_AGENT_CONNECTOR_COMMAND: ''
  }
  const configuredPython = env.CAMPUS_DESKTOP_AGENT_RUNTIME_PYTHON
  if (configuredPython) {
    return {
      command: configuredPython,
      args: ['-m', 'campus_buddy_agent_runtime'],
      cwd: runtimeDir,
      env: childEnv,
      url
    }
  }
  // 安装包内置侧车（resources/sidecar/agent-runtime）：优先于源码 venv/uv；显式指定运行时目录时按源码运行
  const sidecarRoot = resolveSidecarRoot(env)
  const bundledExe = sidecarRoot
    ? join(
        sidecarRoot,
        'agent-runtime',
        platform === 'win32' ? 'campus-agent-runtime.exe' : 'campus-agent-runtime'
      )
    : undefined
  if (bundledExe && existsSync(bundledExe) && !env.CAMPUS_DESKTOP_AGENT_RUNTIME_DIR) {
    return {
      command: bundledExe,
      args: [],
      cwd: dirname(bundledExe),
      env: childEnv,
      url
    }
  }
  const venvPython =
    platform === 'win32'
      ? join(runtimeDir, '.venv', 'Scripts', 'python.exe')
      : join(runtimeDir, '.venv', 'bin', 'python')
  if (existsSync(venvPython)) {
    return {
      command: venvPython,
      args: ['-m', 'campus_buddy_agent_runtime'],
      cwd: runtimeDir,
      env: childEnv,
      url
    }
  }
  return {
    command: 'uv',
    args: ['run', 'python', '-m', 'campus_buddy_agent_runtime'],
    cwd: runtimeDir,
    env: childEnv,
    url
  }
}

export interface AgentRuntimeSupervisorOptions {
  readyTimeoutMs?: number
  fetchImpl?: typeof fetch
  spawnImpl?: typeof spawn
  pollIntervalMs?: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

export class AgentRuntimeSupervisor {
  private child?: ChildProcess
  private stopped = false
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly launch: AgentRuntimeLaunchConfig,
    private readonly options: AgentRuntimeSupervisorOptions = {}
  ) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  private async isHealthy(): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.launch.url}/healthz`, {
        method: 'GET',
        signal: AbortSignal.timeout(1200)
      })
      await response.body?.cancel().catch(() => undefined)
      return response.ok
    } catch {
      return false
    }
  }

  /** 确保 agent-runtime 可用：已在运行直接复用，否则拉起子进程并等待 /healthz。 */
  async ensureReady(): Promise<void> {
    if (await this.isHealthy()) return
    if (this.stopped) throw new Error('agent-runtime 已停止')
    let lastError = ''
    if (!this.child || this.child.exitCode !== null) {
      const spawnImpl = this.options.spawnImpl ?? spawn
      const child = spawnImpl(this.launch.command, this.launch.args, {
        cwd: this.launch.cwd,
        env: this.launch.env,
        stdio: ['ignore', 'ignore', 'ignore'],
        windowsHide: true
      })
      child.on('error', (error: Error) => {
        lastError = `spawn error: ${error.message}`
      })
      child.on('exit', (code: number | null) => {
        lastError = `exited early code=${code ?? 'unknown'}`
      })
      this.child = child
    }
    const timeoutMs = this.options.readyTimeoutMs ?? 20_000
    const pollIntervalMs = this.options.pollIntervalMs ?? 200
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await this.isHealthy()) return
      if (this.stopped) throw new Error('agent-runtime 已停止')
      await sleep(pollIntervalMs)
    }
    throw new Error(`agent-runtime 启动超时${lastError ? `（${lastError}）` : ''}`)
  }

  stop(): void {
    this.stopped = true
    const child = this.child
    this.child = undefined
    if (!child) return
    try {
      child.kill()
    } catch {
      // 进程可能已退出
    }
  }
}
