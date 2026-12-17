/** 真实控制面 HTTP 客户端（M4）：设备优先账号（Ed25519 设备密钥 + 挑战 + JWT）、
 * 邮箱验证码绑定/登录、学校目录、绑定证明上传与解绑。
 */

import {
  createPrivateKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject
} from 'node:crypto'

import { maskEmail } from '../../shared/format'
import type {
  AuthStatus,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  LoginRequest,
  LoginResult,
  OkResult,
  SchoolItem,
  SchoolPolicy,
  SchoolSelectResult,
  WireError
} from '../../shared/ipc-types'
import type {
  BindingAttestInput,
  ControlPlaneBackend
} from '../backend/types'
import { JsonStore } from '../state/store'

export interface SessionCodec {
  encode(plain: string): string
  decode(encoded: string): string
}

/** 测试/无 safeStorage 环境下的可逆编码（带前缀，便于与加密条目区分）。 */
export const plainCodec: SessionCodec = {
  encode: (plain) => `plain:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decode: (encoded) => {
    if (encoded.startsWith('plain:')) {
      return Buffer.from(encoded.slice('plain:'.length), 'base64').toString('utf8')
    }
    throw new Error('unsupported codec format')
  }
}

export interface SessionState {
  loggedOut: boolean
  deviceId?: string
  publicKey?: string
  privateKeyEnc?: string
}

export interface ControlPlaneClientOptions {
  baseUrl: string
  stateFilePath: string
  appVersion: string
  platform?: 'win32' | 'darwin' | 'linux'
  arch?: 'x64' | 'arm64'
  codec?: SessionCodec
  fetchImpl?: typeof fetch
  now?: () => number
}

class ClientHttpError extends Error {
  constructor(
    readonly wire: WireError,
    readonly status: number
  ) {
    super(wire.message)
  }
}

interface RawResponse {
  status: number
  // 控制面 JSON 结构在客户端边界逐一解析
  json: Record<string, any>
}

function reasonForStatus(status: number): WireError {
  if (status === 400) return { kind: 'BAD_REQUEST', message: '请求参数不合法', retryable: false }
  if (status === 401) return { kind: 'UNAUTHORIZED', message: '登录已过期', retryable: false }
  if (status === 403) return { kind: 'FORBIDDEN', message: '没有权限执行该操作', retryable: false }
  if (status === 404) return { kind: 'NOT_FOUND', message: '请求的内容不存在', retryable: false }
  if (status === 409) return { kind: 'CONFLICT', message: '操作冲突，请重试', retryable: false }
  if (status === 422) return { kind: 'VALIDATION_FAILED', message: '请求参数不合法', retryable: false }
  if (status === 429) return { kind: 'RATE_LIMITED_API', message: '操作过于频繁，请稍后再试', retryable: true }
  if (status >= 500) return { kind: 'UPSTREAM_DOWN', message: '控制面暂时不可用', retryable: true }
  return { kind: 'INTERNAL', message: '控制面请求失败', retryable: true }
}

function wireFromBody(status: number, body: Record<string, any> | undefined): WireError {
  if (body && typeof body.kind === 'string') {
    return {
      kind: body.kind,
      message: typeof body.message === 'string' ? body.message : '请求失败',
      retryable: Boolean(body.retryable)
    }
  }
  return reasonForStatus(status)
}

function mapSchool(raw: Record<string, any>, capabilities: string[]): SchoolItem {
  const campuses = Array.isArray(raw.campuses)
    ? raw.campuses.map((campus: Record<string, any>) => ({
        id: String(campus.id),
        name: String(campus.name),
        code: typeof campus.code === 'string' ? campus.code : undefined
      }))
    : []
  const policy: SchoolPolicy =
    raw.policy && typeof raw.policy === 'object' ? (raw.policy as SchoolPolicy) : {}
  return {
    id: typeof raw.id === 'string' ? raw.id : undefined,
    slug: String(raw.slug),
    name: String(raw.name),
    shortName: String(raw.shortName),
    city: typeof raw.city === 'string' ? raw.city : undefined,
    domains: Array.isArray(raw.domains) ? raw.domains.map(String) : undefined,
    status: raw.status as SchoolItem['status'],
    campuses,
    capabilities,
    policy
  }
}

export class ControlPlaneClient implements ControlPlaneBackend {
  private readonly store: JsonStore<SessionState>
  private readonly codec: SessionCodec
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly baseUrl: string
  private accessToken?: string
  private expiresAtMs = 0
  private deviceKey?: KeyObject
  private deviceId?: string
  private readonly schoolCache = new Map<
    string,
    { item: SchoolItem; profileVersion?: string; capabilities: string[] }
  >()

  constructor(private readonly options: ControlPlaneClientOptions) {
    this.store = new JsonStore<SessionState>(options.stateFilePath, { loggedOut: false })
    this.codec = options.codec ?? plainCodec
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.now = options.now ?? Date.now
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
  }

  private api(path: string): string {
    return `${this.baseUrl}/v1${path}`
  }

  /** 启动时预登设备账号；失败不阻塞应用启动，后续调用会重试。 */
  async bootstrap(): Promise<void> {
    const state = this.store.read()
    if (state.loggedOut) return
    try {
      await this.ensureAccessToken()
    } catch {
      // 控制面可能尚未启动；/auth/status 会再次尝试
    }
  }

  private async ensureDevice(): Promise<{ deviceId: string; privateKey: KeyObject }> {
    const state = this.store.read()
    if (state.deviceId && state.publicKey && state.privateKeyEnc) {
      if (!this.deviceKey || this.deviceId !== state.deviceId) {
        const privateDer = Buffer.from(this.codec.decode(state.privateKeyEnc), 'base64')
        this.deviceKey = createPrivateKey({ key: privateDer, format: 'der', type: 'pkcs8' })
        this.deviceId = state.deviceId
      }
      return { deviceId: state.deviceId, privateKey: this.deviceKey }
    }
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const publicDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer
    const rawPublicKey = publicDer.subarray(publicDer.length - 32).toString('base64')
    const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer
    const registered = await this.raw('POST', '/auth/device/register', {
      auth: false,
      body: {
        publicKey: rawPublicKey,
        platform: this.options.platform ?? 'win32',
        arch: this.options.arch ?? 'x64',
        appVersion: this.options.appVersion,
        deviceName: 'Campus Buddy Desktop'
      }
    })
    const deviceId = String(registered.json.deviceId ?? '')
    if (!deviceId) {
      throw new ClientHttpError(reasonForStatus(500), 500)
    }
    this.deviceKey = privateKey
    this.deviceId = deviceId
    this.store.update({
      deviceId,
      publicKey: rawPublicKey,
      privateKeyEnc: this.codec.encode(privateDer.toString('base64'))
    })
    return { deviceId, privateKey }
  }

  private signMessage(message: string): string {
    if (!this.deviceKey) throw new ClientHttpError(reasonForStatus(401), 401)
    return sign(null, Buffer.from(message, 'utf8'), this.deviceKey).toString('base64')
  }

  signBindingProof(payload: string): string {
    return this.signMessage(payload)
  }

  private async refreshDeviceTokens(): Promise<void> {
    const { deviceId } = await this.ensureDevice()
    const challengeResponse = await this.raw('POST', '/auth/device/challenge', {
      auth: false,
      body: { deviceId }
    })
    const challenge = String(challengeResponse.json.challenge ?? '')
    const tokenResponse = await this.raw('POST', '/auth/device/token', {
      auth: false,
      body: { deviceId, challenge, signature: this.signMessage(challenge) }
    })
    this.accessToken = String(tokenResponse.json.accessToken ?? '')
    const expiresIn = Number(tokenResponse.json.expiresIn ?? 900)
    this.expiresAtMs = this.now() + expiresIn * 1000
  }

  private async ensureAccessToken(force = false): Promise<void> {
    if (!force && this.accessToken && this.expiresAtMs - 30_000 > this.now()) return
    await this.refreshDeviceTokens()
  }

  private async raw(
    method: string,
    path: string,
    options: {
      body?: unknown
      auth?: boolean
      headers?: Record<string, string>
      retryOnUnauthorized?: boolean
    } = {}
  ): Promise<RawResponse> {
    const auth = options.auth !== false
    const canRetry = options.retryOnUnauthorized !== false
    let attempt = 0
    for (;;) {
      if (auth) await this.ensureAccessToken(attempt > 0)
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(options.headers ?? {})
      }
      if (options.body !== undefined) headers['Content-Type'] = 'application/json'
      if (auth && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`
      let response: Response
      try {
        response = await this.fetchImpl(this.api(path), {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined
        })
      } catch {
        throw new ClientHttpError(
          { kind: 'UPSTREAM_DOWN', message: '控制面不可用，请稍后重试', retryable: true },
          0
        )
      }
      const text = await response.text()
      let json: Record<string, any> = {}
      if (text) {
        try {
          json = JSON.parse(text) as Record<string, any>
        } catch {
          json = {}
        }
      }
      if (response.status === 401 && auth && canRetry && attempt === 0) {
        attempt += 1
        this.accessToken = undefined
        this.expiresAtMs = 0
        continue
      }
      if (response.status >= 400) {
        throw new ClientHttpError(wireFromBody(response.status, json), response.status)
      }
      return { status: response.status, json }
    }
  }

  async status(schoolId?: string): Promise<AuthStatus> {
    const state = this.store.read()
    if (state.loggedOut) return { signedIn: false, schoolId }
    try {
      await this.ensureAccessToken()
      const me = await this.raw('GET', '/auth/me')
      const status: AuthStatus = {
        signedIn: true,
        userId: String(me.json.userId ?? ''),
        schoolId
      }
      if (typeof me.json.emailMasked === 'string') status.emailMasked = me.json.emailMasked
      return status
    } catch (error) {
      if (error instanceof ClientHttpError && error.wire.kind === 'UNAUTHORIZED') {
        return { signedIn: false, schoolId }
      }
      throw error
    }
  }

  async login(request: LoginRequest): Promise<LoginResult> {
    if (request.provider !== 'email') {
      return {
        ok: false,
        error: {
          kind: 'UNSUPPORTED_CAPABILITY',
          message: '当前版本仅支持邮箱验证码登录',
          retryable: false
        }
      }
    }
    const email = typeof request.payload.email === 'string' ? request.payload.email.trim() : ''
    const code = typeof request.payload.code === 'string' ? request.payload.code.trim() : ''
    if (!email || !code) {
      return {
        ok: false,
        error: { kind: 'BAD_REQUEST', message: '请输入邮箱与验证码', retryable: false }
      }
    }
    try {
      await this.ensureAccessToken()
      const response = await this.raw('POST', '/auth/email/verify', {
        body: { email, code, purpose: 'login' }
      })
      this.applyTokens(response.json.tokens)
      this.store.update({ loggedOut: false })
      return { ok: true, userId: String(response.json.userId ?? '') }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  private applyTokens(tokens: Record<string, any> | undefined): void {
    if (!tokens || typeof tokens.accessToken !== 'string') return
    this.accessToken = tokens.accessToken
    const expiresIn = Number(tokens.expiresIn ?? 900)
    this.expiresAtMs = this.now() + expiresIn * 1000
  }

  /** 供主进程把用户令牌传给本机 agent-runtime（仅内存，不落盘）。 */
  async getAccessToken(): Promise<string> {
    if (this.store.read().loggedOut) {
      throw new ClientHttpError(reasonForStatus(401), 401)
    }
    await this.ensureAccessToken()
    if (!this.accessToken) {
      throw new ClientHttpError(reasonForStatus(401), 401)
    }
    return this.accessToken
  }

  async logout(): Promise<OkResult> {
    try {
      if (this.accessToken) await this.raw('POST', '/auth/logout', { retryOnUnauthorized: false })
    } catch {
      // 退出登录以本地清理为准：即使在离线/令牌过期时也要清空本地会话
    }
    this.accessToken = undefined
    this.expiresAtMs = 0
    this.store.update({ loggedOut: true })
    return { ok: true }
  }

  async requestEmailCode(email: string, purpose: EmailPurpose): Promise<EmailCodeResult> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('POST', '/auth/email/code', {
        body: { email, purpose }
      })
      return { ok: true, expiresIn: Number(response.json.expiresIn ?? 600) }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async verifyEmail(email: string, code: string, purpose: EmailPurpose): Promise<EmailVerifyResult> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('POST', '/auth/email/verify', {
        body: { email, code, purpose }
      })
      this.applyTokens(response.json.tokens)
      return {
        ok: true,
        userId: String(response.json.userId ?? ''),
        emailMasked: String(response.json.emailMasked ?? maskEmail(email))
      }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  private async fetchSchoolMeta(
    slug: string
  ): Promise<{ item: SchoolItem; profileVersion?: string; capabilities: string[] }> {
    const rawSchool = await this.raw('GET', `/schools/${encodeURIComponent(slug)}`)
    let capabilities: string[] = []
    let profileVersion: string | undefined
    try {
      const profile = await this.raw('GET', `/schools/${encodeURIComponent(slug)}/profile`)
      if (Array.isArray(profile.json.capabilities)) {
        capabilities = profile.json.capabilities.map(String)
      }
      profileVersion = String(profile.json.profileVersion ?? '')
    } catch (error) {
      if (!(error instanceof ClientHttpError) || error.status !== 404) throw error
    }
    const meta = { item: mapSchool(rawSchool.json, capabilities), profileVersion, capabilities }
    this.schoolCache.set(slug, meta)
    return meta
  }

  async listSchools(query?: string): Promise<SchoolItem[]> {
    await this.ensureAccessToken()
    const params = new URLSearchParams({ limit: '100' })
    const trimmed = (query ?? '').trim()
    if (trimmed) params.set('q', trimmed)
    const response = await this.raw('GET', `/schools?${params.toString()}`)
    const rawItems = Array.isArray(response.json.items) ? response.json.items : []
    const items: SchoolItem[] = []
    for (const rawItem of rawItems as Array<Record<string, any>>) {
      const slug = String(rawItem.slug ?? '')
      try {
        items.push((await this.fetchSchoolMeta(slug)).item)
      } catch {
        items.push(mapSchool(rawItem, []))
      }
    }
    return items
  }

  async getSchool(slug: string): Promise<SchoolItem | undefined> {
    const cached = this.schoolCache.get(slug)
    if (cached) return cached.item
    try {
      return (await this.fetchSchoolMeta(slug)).item
    } catch {
      return undefined
    }
  }

  async selectSchool(slug: string): Promise<SchoolSelectResult> {
    try {
      const meta = await this.fetchSchoolMeta(slug)
      return {
        ok: true,
        profileVersion: meta.profileVersion,
        capabilities: [...meta.capabilities]
      }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async attestBinding(input: BindingAttestInput): Promise<{ ok: boolean; error?: WireError }> {
    try {
      await this.ensureAccessToken()
      const verifiedAt = new Date(this.now()).toISOString()
      const canonical = [
        'campus-buddy-binding-v1',
        input.schoolId,
        input.adapterId,
        input.subjectRef,
        input.maskedSubject,
        verifiedAt
      ].join('\n')
      const body = {
        schoolId: input.schoolId,
        adapterId: input.adapterId,
        subjectRef: input.subjectRef,
        maskedSubject: input.maskedSubject,
        verifiedAt,
        deviceSignature: this.signMessage(canonical)
      }
      await this.raw('POST', '/bindings/attest', {
        body,
        headers: { 'Idempotency-Key': `attest-${randomUUID()}` }
      })
      return { ok: true }
    } catch (error) {
      if (error instanceof ClientHttpError && error.status === 409) return { ok: true }
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async deleteBindingsForSchool(schoolId: string): Promise<void> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('GET', '/bindings')
      const items = Array.isArray(response.json.items) ? response.json.items : []
      for (const item of items as Array<Record<string, any>>) {
        if (String(item.schoolId) !== schoolId || item.status !== 'active') continue
        try {
          await this.raw('DELETE', `/bindings/${encodeURIComponent(String(item.id))}`)
        } catch {
          // 单个解绑失败不影响其余清理
        }
      }
    } catch {
      // 本地解绑成功后云端清理尽力而为
    }
  }

  private wireOf(error: unknown): WireError {
    if (error instanceof ClientHttpError) return error.wire
    return { kind: 'INTERNAL', message: '控制面请求失败', retryable: true }
  }
}
