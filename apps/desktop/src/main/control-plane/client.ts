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
  AppealResult,
  Application,
  ApplicationListResult,
  ApplicationResult,
  ApplicationStatus,
  ApplicationWithApplicant,
  AuthStatus,
  CommunityAppeal,
  CommunityListQuery,
  CommunityListResult,
  CommunityMineQuery,
  CommunityPost,
  CommunityPostInput,
  CommunityPostResult,
  CommunityPostUpdateInput,
  CommunityReportItem,
  ContactPolicy,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  LoginRequest,
  LoginResult,
  MarkAllReadResult,
  MyApplication,
  MyApplicationListResult,
  NotificationItem,
  NotificationListResult,
  OkErrorResult,
  OkResult,
  PrivacyConsentResult,
  PrivacyConsentsResult,
  PrivacyDeleteResult,
  PrivacySetConsentInput,
  PublicUserProfile,
  PublicUserResult,
  ReportListResult,
  ReportReason,
  ReportResult,
  ReportTargetType,
  SchoolAdapterInfo,
  SchoolAdapterResult,
  SchoolCalendarConfig,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolItem,
  SchoolMaintainerCredential,
  SchoolMineResult,
  SchoolPolicy,
  SchoolSelectResult,
  SchoolSelfAdapterConfig,
  SchoolTerm,
  UserProfile,
  UserProfileResult,
  WireError
} from '../../shared/ipc-types'
import type {
  BindingAttestInput,
  ControlPlaneBackend,
  DesktopUpdateReleasePayload,
  DesktopUpdateResponse,
  PrivacyExportPayload,
  SchoolAdapterPreviewResult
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
    source: raw.source === 'user' ? 'user' : raw.source === 'platform' ? 'platform' : undefined,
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
  // 启动时 bootstrap / status / 学校列表会并发取令牌：设备注册与令牌刷新各自单飞，避免竞态重复注册
  private devicePromise?: Promise<{ deviceId: string; privateKey: KeyObject }>
  private tokenPromise?: Promise<void>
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
    if (!this.devicePromise) {
      this.devicePromise = this.registerDevice().finally(() => {
        this.devicePromise = undefined
      })
    }
    return await this.devicePromise
  }

  private async registerDevice(): Promise<{ deviceId: string; privateKey: KeyObject }> {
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
    if (!this.tokenPromise) {
      this.tokenPromise = this.refreshDeviceTokens().finally(() => {
        this.tokenPromise = undefined
      })
    }
    await this.tokenPromise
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
    // 真实模式：退出登录后可用本机已注册的设备私钥重新换取令牌（不依赖邮箱/SMTP）
    if (request.provider === 'device') {
      try {
        await this.ensureAccessToken(true)
        const me = await this.raw('GET', '/auth/me')
        this.store.update({ loggedOut: false })
        return { ok: true, userId: String(me.json.userId ?? '') }
      } catch (error) {
        return { ok: false, error: this.wireOf(error) }
      }
    }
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

  /** P1-G：用户自建学校（提交即生效）；响应中的控制台初始密码仅返回一次。 */
  async createSchool(input: SchoolCreateInput): Promise<SchoolCreateResult> {
    try {
      await this.ensureAccessToken()
      const body: Record<string, unknown> = {
        name: input.name.trim(),
        shortName: input.shortName.trim()
      }
      if (input.slug?.trim()) body.slug = input.slug.trim().toLowerCase()
      if (input.city?.trim()) body.city = input.city.trim()
      if (input.domains && input.domains.length > 0) {
        body.domains = input.domains.map((item) => item.trim()).filter(Boolean)
      }
      if (input.adapter) body.adapter = input.adapter
      const response = await this.raw('POST', '/schools', {
        body,
        headers: { 'Idempotency-Key': `school-${randomUUID()}` }
      })
      const rawSchool = (response.json.school ?? {}) as Record<string, any>
      const slug = String(rawSchool.slug ?? '')
      let school: SchoolItem
      try {
        school = (await this.fetchSchoolMeta(slug)).item
      } catch {
        school = mapSchool(rawSchool, [])
      }
      const rawMaintainer = (response.json.maintainer ?? {}) as Record<string, any>
      const maintainer: SchoolMaintainerCredential = {
        role: 'owner',
        userId: String(rawMaintainer.userId ?? ''),
        consoleUsername: String(rawMaintainer.consoleUsername ?? ''),
        consolePassword: String(rawMaintainer.consolePassword ?? '')
      }
      if (typeof rawMaintainer.displayName === 'string') {
        maintainer.displayName = rawMaintainer.displayName
      }
      return { ok: true, school, maintainer }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  private parseAdapterResponse(raw: Record<string, any>): SchoolAdapterInfo {
    const info: SchoolAdapterInfo = {
      available: raw.available === true,
      capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.map(String) : []
    }
    if (typeof raw.profileVersion === 'string') info.profileVersion = raw.profileVersion
    if (raw.config && typeof raw.config === 'object') {
      info.config = raw.config as SchoolSelfAdapterConfig
    }
    if (raw.profile && typeof raw.profile === 'object' && !Array.isArray(raw.profile)) {
      info.profile = raw.profile as Record<string, unknown>
    }
    return info
  }

  /** P1-I：当前用户维护（自建）的学校列表（/schools/mine），用于展示「编辑适配器」入口。 */
  async listMySchools(): Promise<SchoolMineResult> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('GET', '/schools/mine')
      const rawItems = Array.isArray(response.json.items) ? response.json.items : []
      const items: SchoolItem[] = []
      for (const rawItem of rawItems as Array<Record<string, any>>) {
        const slug = String(rawItem.slug ?? '')
        if (!slug) continue
        try {
          items.push((await this.fetchSchoolMeta(slug)).item)
        } catch {
          items.push(mapSchool(rawItem, []))
        }
      }
      return { ok: true, items }
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  /** P1-G：读取用户自建学校的自助适配器配置与生成的连接器 profile（无适配器/失败返回 undefined 之外的 available=false）。 */
  async getSchoolAdapter(slug: string): Promise<SchoolAdapterInfo | undefined> {
    const result = await this.getSchoolAdapterResult(slug)
    return result.ok ? result.adapter : undefined
  }

  /** P1-I：读取已保存学校适配器（带错误语义，供桌面端编辑表单预填当前配置）。 */
  async getSchoolAdapterResult(slug: string): Promise<SchoolAdapterResult> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('GET', `/schools/${encodeURIComponent(slug)}/adapter`)
      return { ok: true, adapter: this.parseAdapterResponse(response.json) }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  /** P1-I：更新用户自建学校的自助适配器配置（PUT + Idempotency-Key；仅维护者）。 */
  async updateSchoolAdapter(
    slug: string,
    adapter: SchoolSelfAdapterConfig
  ): Promise<SchoolAdapterResult> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw('PUT', `/schools/${encodeURIComponent(slug)}/adapter`, {
        body: adapter,
        headers: { 'Idempotency-Key': `adapter-${randomUUID()}` }
      })
      return { ok: true, adapter: this.parseAdapterResponse(response.json) }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  /** P1-H：预览自助适配器配置生成的 profile（不落库、不发起学校系统请求）；校验/网络错误映射为 WireError。 */
  async previewSchoolAdapter(input: {
    adapter: SchoolSelfAdapterConfig
    name?: string
    shortName?: string
  }): Promise<SchoolAdapterPreviewResult> {
    try {
      await this.ensureAccessToken()
      const body: Record<string, unknown> = { config: input.adapter }
      if (input.name?.trim()) body.name = input.name.trim()
      if (input.shortName?.trim()) body.shortName = input.shortName.trim()
      const response = await this.raw('POST', '/schools/adapter/preview', { body })
      return { ok: true, adapter: this.parseAdapterResponse(response.json) }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  /** P1-E1（10-A2）：读取学校校历配置；未配置（404）或网络异常返回 undefined 以便回退连接器。 */
  async getSchoolCalendar(slug: string): Promise<SchoolCalendarConfig | undefined> {
    try {
      await this.ensureAccessToken()
      const response = await this.raw(
        'GET',
        `/schools/${encodeURIComponent(slug)}/calendar`
      )
      const raw = response.json
      if (!Array.isArray(raw.terms) || !Array.isArray(raw.holidays)) return undefined
      const terms: SchoolTerm[] = []
      for (const item of raw.terms) {
        if (!item || typeof item !== 'object') continue
        const term = item as Record<string, unknown>
        if (
          typeof term.name !== 'string' ||
          typeof term.startDate !== 'string' ||
          typeof term.endDate !== 'string' ||
          typeof term.firstWeekMonday !== 'string'
        ) {
          continue
        }
        terms.push({
          name: term.name,
          startDate: term.startDate,
          endDate: term.endDate,
          firstWeekMonday: term.firstWeekMonday
        })
      }
      const config: SchoolCalendarConfig = {
        schoolId: String(raw.schoolId ?? ''),
        calendarNote: typeof raw.calendarNote === 'string' ? raw.calendarNote : '',
        terms,
        holidays: raw.holidays.filter((item: unknown): item is string => typeof item === 'string')
      }
      if (typeof raw.updatedAt === 'string') config.updatedAt = raw.updatedAt
      if (typeof raw.updatedBy === 'string') config.updatedBy = raw.updatedBy
      return config
    } catch {
      return undefined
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

  // ---- P1-C 搭子广场与通知（Bearer + X-School-Id 租户上下文） ----
  private scopedHeaders(schoolId: string, idempotent = false): Record<string, string> {
    const headers: Record<string, string> = { 'X-School-Id': schoolId }
    if (idempotent) headers['Idempotency-Key'] = `desktop-${randomUUID()}`
    return headers
  }

  private toPostList(json: Record<string, any>): CommunityListResult {
    const items = Array.isArray(json.items) ? (json.items as CommunityPost[]) : []
    const nextCursor = typeof json.page?.nextCursor === 'string' ? json.page.nextCursor : undefined
    return nextCursor ? { ok: true, items, nextCursor } : { ok: true, items }
  }

  async communityList(schoolId: string, query: CommunityListQuery): Promise<CommunityListResult> {
    try {
      const params = new URLSearchParams()
      if (query.type) params.set('type', query.type)
      if (query.q?.trim()) params.set('q', query.q.trim())
      if (query.time) params.set('time', query.time)
      if (query.campusId) params.set('campusId', query.campusId)
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw('GET', `/community/posts${suffix}`, {
        headers: this.scopedHeaders(schoolId)
      })
      return this.toPostList(response.json)
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async communityMine(schoolId: string, query: CommunityMineQuery): Promise<CommunityListResult> {
    try {
      const params = new URLSearchParams()
      if (query.status) params.set('status', query.status)
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw('GET', `/community/posts/mine${suffix}`, {
        headers: this.scopedHeaders(schoolId)
      })
      return this.toPostList(response.json)
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async communityGet(schoolId: string, id: string): Promise<CommunityPostResult> {
    try {
      const response = await this.raw('GET', `/community/posts/${encodeURIComponent(id)}`, {
        headers: this.scopedHeaders(schoolId)
      })
      return { ok: true, post: response.json as unknown as CommunityPost }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityCreate(schoolId: string, input: CommunityPostInput): Promise<CommunityPostResult> {
    try {
      const response = await this.raw('POST', '/community/posts', {
        body: input,
        headers: this.scopedHeaders(schoolId, true)
      })
      return { ok: true, post: response.json as unknown as CommunityPost }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityUpdate(
    schoolId: string,
    input: CommunityPostUpdateInput
  ): Promise<CommunityPostResult> {
    try {
      const body: Record<string, unknown> = { ...input }
      delete body.id
      if (body.campusId === '') body.campusId = null
      const response = await this.raw(
        'PATCH',
        `/community/posts/${encodeURIComponent(input.id)}`,
        { body, headers: this.scopedHeaders(schoolId, true) }
      )
      return { ok: true, post: response.json as unknown as CommunityPost }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communitySetContactPolicy(
    schoolId: string,
    id: string,
    contactPolicy: ContactPolicy
  ): Promise<CommunityPostResult> {
    try {
      const response = await this.raw(
        'PATCH',
        `/community/posts/${encodeURIComponent(id)}/contact-policy`,
        { body: { contactPolicy }, headers: this.scopedHeaders(schoolId) }
      )
      return { ok: true, post: response.json as unknown as CommunityPost }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityClose(schoolId: string, id: string): Promise<CommunityPostResult> {
    try {
      const response = await this.raw(
        'POST',
        `/community/posts/${encodeURIComponent(id)}/close`,
        { headers: this.scopedHeaders(schoolId, true) }
      )
      return { ok: true, post: response.json as unknown as CommunityPost }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityAppeal(schoolId: string, id: string, reason: string): Promise<AppealResult> {
    try {
      const response = await this.raw(
        'POST',
        `/community/posts/${encodeURIComponent(id)}/appeal`,
        { body: { reason }, headers: this.scopedHeaders(schoolId, true) }
      )
      return { ok: true, appeal: response.json as unknown as CommunityAppeal }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityApplications(
    schoolId: string,
    postId: string,
    query: { status?: ApplicationStatus; cursor?: string; limit?: number }
  ): Promise<ApplicationListResult> {
    try {
      const params = new URLSearchParams()
      if (query.status) params.set('status', query.status)
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw(
        'GET',
        `/community/posts/${encodeURIComponent(postId)}/applications${suffix}`,
        { headers: this.scopedHeaders(schoolId) }
      )
      const items = Array.isArray(response.json.items)
        ? (response.json.items as ApplicationWithApplicant[])
        : []
      const nextCursor =
        typeof response.json.page?.nextCursor === 'string' ? response.json.page.nextCursor : undefined
      return nextCursor ? { ok: true, items, nextCursor } : { ok: true, items }
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async communityApply(
    schoolId: string,
    postId: string,
    message: string
  ): Promise<ApplicationResult> {
    try {
      const response = await this.raw(
        'POST',
        `/community/posts/${encodeURIComponent(postId)}/applications`,
        { body: { message }, headers: this.scopedHeaders(schoolId, true) }
      )
      return { ok: true, application: response.json as unknown as Application }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityDecideApplication(
    schoolId: string,
    applicationId: string,
    decision: 'accept' | 'reject',
    note?: string
  ): Promise<ApplicationResult> {
    try {
      const response = await this.raw(
        'POST',
        `/community/applications/${encodeURIComponent(applicationId)}/decision`,
        {
          body: { decision, note: note?.trim() || undefined },
          headers: this.scopedHeaders(schoolId, true)
        }
      )
      return { ok: true, application: response.json as unknown as Application }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityRemoveApplicant(
    schoolId: string,
    postId: string,
    applicationId: string
  ): Promise<OkErrorResult> {
    try {
      await this.raw(
        'DELETE',
        `/community/posts/${encodeURIComponent(postId)}/applications/${encodeURIComponent(applicationId)}`,
        { headers: this.scopedHeaders(schoolId) }
      )
      return { ok: true }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityMyApplications(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<MyApplicationListResult> {
    try {
      const params = new URLSearchParams()
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw('GET', `/community/applications/mine${suffix}`, {
        headers: this.scopedHeaders(schoolId)
      })
      const items = Array.isArray(response.json.items)
        ? (response.json.items as MyApplication[])
        : []
      const nextCursor =
        typeof response.json.page?.nextCursor === 'string' ? response.json.page.nextCursor : undefined
      return nextCursor ? { ok: true, items, nextCursor } : { ok: true, items }
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async communityReport(
    schoolId: string,
    input: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }
  ): Promise<ReportResult> {
    try {
      const response = await this.raw('POST', '/community/reports', {
        body: input,
        headers: this.scopedHeaders(schoolId, true)
      })
      return { ok: true, report: response.json as unknown as CommunityReportItem }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityMyReports(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<ReportListResult> {
    try {
      const params = new URLSearchParams()
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw('GET', `/community/reports/mine${suffix}`, {
        headers: this.scopedHeaders(schoolId)
      })
      const items = Array.isArray(response.json.items)
        ? (response.json.items as CommunityReportItem[])
        : []
      const nextCursor =
        typeof response.json.page?.nextCursor === 'string' ? response.json.page.nextCursor : undefined
      return nextCursor ? { ok: true, items, nextCursor } : { ok: true, items }
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async communityGetProfile(): Promise<UserProfileResult> {
    try {
      const response = await this.raw('GET', '/community/me/profile')
      return { ok: true, profile: response.json as unknown as UserProfile }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityUpdateProfile(input: {
    nickname?: string
    college?: string
  }): Promise<UserProfileResult> {
    try {
      const response = await this.raw('PATCH', '/community/me/profile', { body: input })
      return { ok: true, profile: response.json as unknown as UserProfile }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async communityGetUser(schoolId: string, userId: string): Promise<PublicUserResult> {
    try {
      const response = await this.raw('GET', `/community/users/${encodeURIComponent(userId)}`, {
        headers: this.scopedHeaders(schoolId)
      })
      return { ok: true, user: response.json as unknown as PublicUserProfile }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async notifyList(query: {
    unreadOnly?: boolean
    cursor?: string
    limit?: number
  }): Promise<NotificationListResult> {
    try {
      const params = new URLSearchParams()
      if (query.unreadOnly) params.set('unreadOnly', 'true')
      if (query.cursor) params.set('cursor', query.cursor)
      if (query.limit) params.set('limit', String(query.limit))
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const response = await this.raw('GET', `/notifications${suffix}`)
      const items = Array.isArray(response.json.items)
        ? (response.json.items as NotificationItem[])
        : []
      const unread = Number(response.json.unread ?? 0)
      const nextCursor =
        typeof response.json.page?.nextCursor === 'string' ? response.json.page.nextCursor : undefined
      return nextCursor
        ? { ok: true, items, unread, nextCursor }
        : { ok: true, items, unread }
    } catch (error) {
      return { ok: false, items: [], unread: 0, error: this.wireOf(error) }
    }
  }

  async notifyMarkRead(id: string): Promise<OkErrorResult> {
    try {
      await this.raw('POST', `/notifications/${encodeURIComponent(id)}/read`)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async notifyMarkAllRead(): Promise<MarkAllReadResult> {
    try {
      const response = await this.raw('POST', '/notifications/read-all')
      return { ok: true, updated: Number(response.json.updated ?? 0) }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  // ---- P1-D 隐私中心（同意 / 导出下载 / 删除账号） ----
  async privacyConsents(): Promise<PrivacyConsentsResult> {
    try {
      const response = await this.raw('GET', '/consents')
      const items = Array.isArray(response.json.items)
        ? (response.json.items as PrivacyConsentsResult['items'])
        : []
      return { ok: true, items }
    } catch (error) {
      return { ok: false, items: [], error: this.wireOf(error) }
    }
  }

  async privacySetConsent(input: PrivacySetConsentInput): Promise<PrivacyConsentResult> {
    try {
      const response = await this.raw('POST', '/consents', {
        body: {
          purpose: input.purpose,
          policyVersion: input.policyVersion,
          granted: input.granted
        },
        headers: { 'Idempotency-Key': `consent-${randomUUID()}` }
      })
      return { ok: true, consent: response.json as unknown as PrivacyConsentResult['consent'] }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  /** 同步生成导出工单并下载 JSON 文本（落盘由 IPC 层负责）。 */
  async privacyExport(): Promise<{
    ok: boolean
    payload?: PrivacyExportPayload
    error?: WireError
  }> {
    try {
      const created = await this.raw('POST', '/privacy/export', {
        headers: { 'Idempotency-Key': `export-${randomUUID()}` }
      })
      const requestId = String(created.json.requestId ?? '')
      if (!requestId) {
        return {
          ok: false,
          error: { kind: 'INTERNAL', message: '控制面未返回导出工单号', retryable: true }
        }
      }
      const downloadUrl =
        typeof created.json.downloadUrl === 'string' && created.json.downloadUrl
          ? created.json.downloadUrl
          : `/privacy/export/${requestId}/download`
      const bundle = await this.raw('GET', this.pathFromDownloadUrl(downloadUrl))
      const exportedAt =
        typeof bundle.json.generatedAt === 'string'
          ? bundle.json.generatedAt
          : new Date(this.now()).toISOString()
      return {
        ok: true,
        payload: {
          requestId,
          exportedAt,
          content: `${JSON.stringify(bundle.json, null, 2)}\n`
        }
      }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  private pathFromDownloadUrl(downloadUrl: string): string {
    if (!/^https?:\/\//i.test(downloadUrl)) {
      return downloadUrl.startsWith('/v1/') ? downloadUrl.slice(3) : downloadUrl
    }
    try {
      const pathname = new URL(downloadUrl).pathname
      return pathname.startsWith('/v1/') ? pathname.slice(3) : pathname
    } catch {
      return downloadUrl
    }
  }

  async privacyDelete(reason?: string): Promise<PrivacyDeleteResult> {
    try {
      const response = await this.raw('POST', '/privacy/delete', {
        body: { confirm: true, ...(reason ? { reason } : {}) },
        headers: { 'Idempotency-Key': `delete-${randomUUID()}` }
      })
      return {
        ok: true,
        requestId: String(response.json.requestId ?? ''),
        scheduledAt:
          typeof response.json.scheduledAt === 'string' ? response.json.scheduledAt : undefined
      }
    } catch (error) {
      return { ok: false, error: this.wireOf(error) }
    }
  }

  async resetAfterDelete(): Promise<void> {
    this.accessToken = undefined
    this.expiresAtMs = 0
    this.deviceKey = undefined
    this.deviceId = undefined
    this.schoolCache.clear()
    // 清除设备私钥与标识：下次登录重新注册新设备账号（原账号已注销不可再用）
    this.store.write({ loggedOut: true })
  }

  // ---- P1-E 发布硬化：桌面更新检查（stable/beta，灰度与回滚由服务端计算） ----
  async checkDesktopUpdate(input: {
    platform: 'win32' | 'darwin' | 'linux'
    arch: 'x64' | 'arm64'
    channel: 'stable' | 'beta'
    currentVersion: string
  }): Promise<DesktopUpdateResponse> {
    const fallback: DesktopUpdateResponse = {
      available: false,
      currentVersion: input.currentVersion,
      channel: input.channel
    }
    try {
      await this.ensureAccessToken()
      const params = new URLSearchParams({
        platform: input.platform,
        arch: input.arch,
        channel: input.channel,
        currentVersion: input.currentVersion
      })
      const response = await this.raw('GET', `/releases/desktop?${params.toString()}`)
      const raw = response.json
      const available = raw.available === true
      const base: DesktopUpdateResponse = {
        available,
        currentVersion:
          typeof raw.currentVersion === 'string' ? raw.currentVersion : input.currentVersion,
        channel: raw.channel === 'beta' ? 'beta' : 'stable'
      }
      if (!available || !raw.release || typeof raw.release !== 'object') return base
      const item = raw.release as Record<string, any>
      const platform = item.platform
      const arch = item.arch
      const channel = item.channel
      if (
        (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux') ||
        (arch !== 'x64' && arch !== 'arm64') ||
        (channel !== 'stable' && channel !== 'beta')
      ) {
        return { ...base, available: false }
      }
      const release: DesktopUpdateReleasePayload = {
        releaseId: String(item.releaseId ?? ''),
        version: String(item.version ?? ''),
        channel,
        platform,
        arch,
        downloadUrl: String(item.downloadUrl ?? ''),
        sha256: String(item.sha256 ?? ''),
        signature: String(item.signature ?? ''),
        publishedAt: String(item.publishedAt ?? ''),
        direction: item.direction === 'rollback' ? 'rollback' : 'upgrade',
        rolloutPercent: Number(item.rolloutPercent ?? 0)
      }
      if (typeof item.sizeBytes === 'number') release.sizeBytes = item.sizeBytes
      if (typeof item.releaseNotes === 'string' && item.releaseNotes) {
        release.releaseNotes = item.releaseNotes
      }
      return { ...base, release }
    } catch {
      return fallback
    }
  }

  private wireOf(error: unknown): WireError {
    if (error instanceof ClientHttpError) return error.wire
    return { kind: 'INTERNAL', message: '控制面请求失败', retryable: true }
  }
}
