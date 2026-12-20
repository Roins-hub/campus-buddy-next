/**
 * 桌面端运行模式与服务器配置（离线 mock / 真实控制面）。
 *
 * - 环境变量 CAMPUS_DESKTOP_BACKEND / CAMPUS_DESKTOP_CONTROL_PLANE_URL 优先（测试、CI 与高级部署用），
 *   此时应用内只读展示，避免与部署配置冲突；
 * - 否则读取 userData/runtime-config.json，默认离线演示模式；
 * - 真实模式需要控制面服务（FastAPI）提供账号、搭子广场、审核、通知与隐私接口。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type {
  RuntimeConfigInfo,
  RuntimeMode,
  RuntimeSetResult,
  RuntimeTestResult,
  WireError
} from '../shared/ipc-types'

export const DEFAULT_CONTROL_PLANE_URL = 'http://127.0.0.1:8000'
export const RUNTIME_CONFIG_VERSION = 1
export const RUNTIME_TEST_TIMEOUT_MS = 5000

interface RuntimeConfigFile {
  version: number
  mode: RuntimeMode
  controlPlaneUrl: string
  updatedAt?: string
}

function wireError(kind: string, message: string, retryable: boolean): WireError {
  return { kind, message, retryable }
}

/**
 * 校验并规范化控制面地址：仅 http/https、禁止内嵌凭据/查询串/锚点；
 * 支持路径前缀（如反向代理挂载在 https://example.com/campus-buddy-api），去掉末尾斜杠后保留路径。
 */
export function normalizeControlPlaneUrl(
  raw: string
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, message: '请填写服务器地址' }
  if (trimmed.length > 200) return { ok: false, message: '服务器地址过长（最多 200 个字符）' }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      message: '服务器地址格式不正确，例如 https://campus.example.com 或 https://campus.example.com/campus-buddy-api'
    }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '服务器地址仅支持 http/https' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: '服务器地址不能包含用户名或密码' }
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, message: '服务器地址不能包含查询参数或锚点' }
  }
  const pathname = parsed.pathname.replace(/\/+$/, '')
  if (pathname && !/^(\/[A-Za-z0-9._~-]+)+$/.test(pathname)) {
    return {
      ok: false,
      message: '服务器地址路径仅支持字母、数字、点、下划线、波浪线与连字符'
    }
  }
  const loopback =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]' ||
    parsed.hostname === '::1'
  if (parsed.protocol === 'http:' && !loopback) {
    return { ok: false, message: '非本机服务器请使用 https，避免凭据明文传输' }
  }
  return { ok: true, url: `${parsed.origin}${pathname}` }
}

function parseStoredConfig(raw: unknown): RuntimeConfigFile | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const mode = candidate.mode
  if (mode !== 'mock' && mode !== 'real') return null
  const normalized = normalizeControlPlaneUrl(String(candidate.controlPlaneUrl ?? ''))
  if (!normalized.ok) return null
  return {
    version: RUNTIME_CONFIG_VERSION,
    mode,
    controlPlaneUrl: normalized.url,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : undefined
  }
}

export class RuntimeConfigService {
  private readonly filePath: string

  constructor(
    private readonly userData: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.filePath = join(userData, 'runtime-config.json')
  }

  private readStored(): RuntimeConfigFile | null {
    try {
      return parseStoredConfig(JSON.parse(readFileSync(this.filePath, 'utf8')))
    } catch {
      return null
    }
  }

  get(): RuntimeConfigInfo {
    const envMode = this.env.CAMPUS_DESKTOP_BACKEND
    if (envMode === 'mock' || envMode === 'real') {
      const normalized = normalizeControlPlaneUrl(
        this.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? DEFAULT_CONTROL_PLANE_URL
      )
      return {
        mode: envMode,
        controlPlaneUrl: normalized.ok ? normalized.url : DEFAULT_CONTROL_PLANE_URL,
        source: 'env',
        editable: false,
        envLocked: true
      }
    }
    const stored = this.readStored()
    if (stored) {
      return {
        mode: stored.mode,
        controlPlaneUrl: stored.controlPlaneUrl,
        source: 'config',
        editable: true,
        envLocked: false
      }
    }
    return {
      mode: 'mock',
      controlPlaneUrl: DEFAULT_CONTROL_PLANE_URL,
      source: 'default',
      editable: true,
      envLocked: false
    }
  }

  set(input: { mode: RuntimeMode; controlPlaneUrl: string }): RuntimeSetResult {
    const current = this.get()
    if (!current.editable) {
      return {
        ok: false,
        error: wireError('FORBIDDEN', '当前运行模式由环境变量指定，无法在应用内修改', false)
      }
    }
    if (input.mode !== 'mock' && input.mode !== 'real') {
      return { ok: false, error: wireError('BAD_REQUEST', '运行模式不合法', false) }
    }
    const normalized = normalizeControlPlaneUrl(input.controlPlaneUrl)
    if (!normalized.ok) {
      return { ok: false, error: wireError('BAD_REQUEST', normalized.message, false) }
    }
    const payload: RuntimeConfigFile = {
      version: RUNTIME_CONFIG_VERSION,
      mode: input.mode,
      controlPlaneUrl: normalized.url,
      updatedAt: new Date().toISOString()
    }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tempPath = `${this.filePath}.tmp`
      writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8')
      renameSync(tempPath, this.filePath)
    } catch {
      return { ok: false, error: wireError('INTERNAL', '保存服务配置失败，请稍后重试', true) }
    }
    const info = this.get()
    return { ok: true, info, restartRequired: true }
  }

  async test(controlPlaneUrl: string): Promise<RuntimeTestResult> {
    const normalized = normalizeControlPlaneUrl(controlPlaneUrl)
    if (!normalized.ok) {
      return { ok: false, error: wireError('BAD_REQUEST', normalized.message, false) }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), RUNTIME_TEST_TIMEOUT_MS)
    const startedAt = Date.now()
    try {
      const response = await this.fetchImpl(`${normalized.url}/healthz`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      })
      if (!response.ok) {
        return {
          ok: false,
          error: wireError('UPSTREAM_DOWN', `服务器返回 HTTP ${response.status}`, true)
        }
      }
      let body: Record<string, unknown>
      try {
        body = (await response.json()) as Record<string, unknown>
      } catch {
        return {
          ok: false,
          error: wireError('BAD_REQUEST', '该地址返回的不是校园搭子控制面服务', false)
        }
      }
      if (body.status !== 'ok' || body.service !== 'control-plane') {
        return {
          ok: false,
          error: wireError('BAD_REQUEST', '该地址不是校园搭子控制面服务（/healthz 校验未通过）', false)
        }
      }
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        serverVersion: typeof body.version === 'string' ? body.version : undefined,
        environment: typeof body.environment === 'string' ? body.environment : undefined
      }
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError'
      return {
        ok: false,
        error: wireError(
          'UPSTREAM_DOWN',
          aborted
            ? '连接超时（5 秒），请检查服务器地址与网络'
            : '无法连接服务器，请检查地址、端口与网络',
          true
        )
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
