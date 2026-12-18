/** BYOK 自定义模型设置：非密钥配置写 model-settings.json，API Key 经 SessionCodec（safeStorage）加密写 model-secret.json。
 *
 * 安全约束：
 * - 渲染层永远拿不到 API Key 明文（get 只返回掩码与已保存标记）；
 * - 只在内存中解密并用在本机发起的模型连通性测试或本地 agent-runtime 请求中；
 * - 不写日志，不出现在错误消息里。
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
  ModelSettings,
  ModelSettingsInput,
  ModelSettingsResult,
  ModelTestInput,
  ModelTestResult,
  WireError
} from '../shared/ipc-types'

export interface SecretCodec {
  encode(plain: string): string
  decode(encoded: string): string
}

export interface RuntimeByokConfig {
  baseUrl: string
  apiKey: string
  model: string
}

interface ModelSettingsFile {
  enabled: boolean
  baseUrl: string
  model: string
}

interface ModelSecretFile {
  apiKeyEnc?: string
}

const DEFAULT_SETTINGS: ModelSettingsFile = { enabled: false, baseUrl: '', model: '' }

function failure(kind: string, message: string, retryable = false): WireError {
  return { kind, message, retryable }
}

/** 校验并规范化 Base URL：仅 http/https、不允许内嵌凭据/查询/片段；兼容粘贴完整 /chat/completions。 */
export function normalizeModelBaseUrl(
  raw: string
): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, message: '请填写模型服务 Base URL' }
  if (trimmed.length > 2048) return { ok: false, message: 'Base URL 过长（最长 2048 个字符）' }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, message: 'Base URL 格式不正确，例如 https://api.openai.com/v1' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: 'Base URL 仅支持 http/https 地址' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'Base URL 不能包含用户名或密码，请把 API Key 填到单独输入框' }
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, message: 'Base URL 不能包含查询参数或片段' }
  }
  if (!parsed.hostname) return { ok: false, message: 'Base URL 缺少主机名' }
  let value = trimmed.replace(/\/+$/, '')
  value = value.endsWith('/chat/completions')
    ? value.slice(0, -'/chat/completions'.length)
    : value
  return { ok: true, value }
}

export class ModelConfigService {
  private readonly settingsPath: string
  private readonly secretPath: string

  constructor(
    private readonly directory: string,
    private readonly codec: SecretCodec,
    private readonly fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
    private readonly timeoutMs = 8000
  ) {
    this.settingsPath = join(directory, 'model-settings.json')
    this.secretPath = join(directory, 'model-secret.json')
  }

  private readSettings(): ModelSettingsFile {
    try {
      if (!existsSync(this.settingsPath)) return { ...DEFAULT_SETTINGS }
      const parsed = JSON.parse(readFileSync(this.settingsPath, 'utf8')) as Partial<ModelSettingsFile>
      return {
        enabled: parsed.enabled === true,
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        model: typeof parsed.model === 'string' ? parsed.model : ''
      }
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  private writeSettings(settings: ModelSettingsFile): void {
    mkdirSync(this.directory, { recursive: true })
    writeFileSync(this.settingsPath, `${JSON.stringify(settings, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
  }

  private readSecretEnc(): string | undefined {
    try {
      if (!existsSync(this.secretPath)) return undefined
      const parsed = JSON.parse(readFileSync(this.secretPath, 'utf8')) as ModelSecretFile
      return typeof parsed.apiKeyEnc === 'string' && parsed.apiKeyEnc ? parsed.apiKeyEnc : undefined
    } catch {
      return undefined
    }
  }

  private writeSecretEnc(encoded: string | undefined): void {
    mkdirSync(this.directory, { recursive: true })
    if (!encoded) {
      rmSync(this.secretPath, { force: true })
      return
    }
    writeFileSync(this.secretPath, `${JSON.stringify({ apiKeyEnc: encoded }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
  }

  private savedApiKey(): string | undefined {
    const encoded = this.readSecretEnc()
    if (!encoded) return undefined
    try {
      const decoded = this.codec.decode(encoded)
      return decoded || undefined
    } catch {
      return undefined
    }
  }

  private maskApiKey(key: string | undefined): string | undefined {
    if (!key) return undefined
    return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`
  }

  get(): ModelSettings {
    const settings = this.readSettings()
    const key = this.savedApiKey()
    const config: ModelSettings = {
      enabled: settings.enabled,
      baseUrl: settings.baseUrl,
      model: settings.model,
      apiKeySet: Boolean(key)
    }
    const masked = this.maskApiKey(key)
    if (masked) config.apiKeyMasked = masked
    return config
  }

  set(input: ModelSettingsInput): ModelSettingsResult {
    const rawBaseUrl = input.baseUrl.trim()
    const model = input.model.trim()
    if (model.length > 128) {
      return { ok: false, error: failure('BAD_REQUEST', '模型名称过长（最长 128 个字符）') }
    }
    if (rawBaseUrl.length > 2048) {
      return { ok: false, error: failure('BAD_REQUEST', 'Base URL 过长（最长 2048 个字符）') }
    }
    let baseUrl = rawBaseUrl
    if (rawBaseUrl) {
      const normalized = normalizeModelBaseUrl(rawBaseUrl)
      if (!normalized.ok) {
        if (input.enabled) {
          return { ok: false, error: failure('BAD_REQUEST', normalized.message) }
        }
      } else {
        baseUrl = normalized.value
      }
    }
    if (input.enabled && !baseUrl) {
      return { ok: false, error: failure('BAD_REQUEST', '启用自定义模型时需要填写 Base URL') }
    }
    if (input.enabled && !model) {
      return { ok: false, error: failure('BAD_REQUEST', '启用自定义模型时需要填写模型名称') }
    }

    let nextSecret = this.readSecretEnc()
    if (input.clearApiKey) {
      nextSecret = undefined
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      const key = input.apiKey.trim()
      if (key.length > 512) {
        return { ok: false, error: failure('BAD_REQUEST', 'API Key 过长（最长 512 个字符）') }
      }
      try {
        nextSecret = this.codec.encode(key)
      } catch {
        return { ok: false, error: failure('INTERNAL', '无法安全保存 API Key，请稍后重试', true) }
      }
    }

    try {
      this.writeSecretEnc(nextSecret)
      this.writeSettings({ enabled: input.enabled, baseUrl, model })
    } catch {
      return { ok: false, error: failure('INTERNAL', '保存模型设置失败，请检查磁盘权限后重试', true) }
    }
    return { ok: true, config: this.get() }
  }

  /** 供本地 agent-runtime 每次运行按需读取；未启用或配置无效时返回 undefined。 */
  getRuntimeConfig(): RuntimeByokConfig | undefined {
    const settings = this.readSettings()
    if (!settings.enabled) return undefined
    const normalized = normalizeModelBaseUrl(settings.baseUrl)
    if (!normalized.ok || !settings.model.trim()) return undefined
    return {
      baseUrl: normalized.value,
      apiKey: this.savedApiKey() ?? '',
      model: settings.model.trim()
    }
  }

  async test(input: ModelTestInput): Promise<ModelTestResult> {
    const normalized = normalizeModelBaseUrl(input.baseUrl)
    if (!normalized.ok) {
      return { ok: false, error: failure('BAD_REQUEST', normalized.message) }
    }
    const model = input.model.trim()
    if (!model) {
      return { ok: false, error: failure('BAD_REQUEST', '请填写模型名称') }
    }
    const apiKey = input.apiKey?.trim() || this.savedApiKey() || ''
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`

    // 优先 GET /models 验证地址与密钥；部分兼容服务未实现 /models（404/405）时回退最小对话请求
    try {
      const response = await this.fetchImpl(`${normalized.value}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(this.timeoutMs)
      })
      if (response.ok) {
        let models: string[] = []
        try {
          const body = (await response.json()) as { data?: Array<{ id?: unknown }> }
          if (Array.isArray(body.data)) {
            models = body.data
              .map((item) => (typeof item?.id === 'string' ? item.id : ''))
              .filter((item) => item.length > 0)
              .slice(0, 20)
          }
        } catch {
          // 返回体不是标准 /models JSON 也不影响连通性结论
        }
        return {
          ok: true,
          message: models.length > 0 ? `连接成功，发现 ${models.length} 个可用模型` : '连接成功',
          ...(models.length > 0 ? { models } : {})
        }
      }
      await response.body?.cancel().catch(() => undefined)
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          error: failure('MODEL_AUTH_FAILED', '模型服务认证失败，请检查 API Key')
        }
      }
      if (response.status !== 404 && response.status !== 405) {
        return {
          ok: false,
          error:
            response.status === 429
              ? failure('RATE_LIMITED', '模型服务限流，请稍后重试', true)
              : failure('MODEL_UNAVAILABLE', `模型服务返回异常（HTTP ${response.status}）`, true)
        }
      }
    } catch {
      return {
        ok: false,
        error: failure('MODEL_UNAVAILABLE', '无法连接模型服务，请检查 Base URL 与网络', true)
      }
    }

    try {
      const response = await this.fetchImpl(`${normalized.value}/chat/completions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          stream: false
        }),
        signal: AbortSignal.timeout(Math.max(this.timeoutMs, 15_000))
      })
      if (response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { ok: true, message: '连接成功（对话接口可用）' }
      }
      await response.body?.cancel().catch(() => undefined)
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          error: failure('MODEL_AUTH_FAILED', '模型服务认证失败，请检查 API Key')
        }
      }
      if ([400, 404, 422].includes(response.status)) {
        return {
          ok: false,
          error: failure(
            'MODEL_CONFIG_INVALID',
            `模型服务拒绝请求（HTTP ${response.status}），请检查 Base URL 与模型名称`
          )
        }
      }
      return {
        ok: false,
        error:
          response.status === 429
            ? failure('RATE_LIMITED', '模型服务限流，请稍后重试', true)
            : failure('MODEL_UNAVAILABLE', `模型服务返回异常（HTTP ${response.status}）`, true)
      }
    } catch {
      return {
        ok: false,
        error: failure('MODEL_UNAVAILABLE', '无法连接模型服务，请检查 Base URL 与网络', true)
      }
    }
  }
}
