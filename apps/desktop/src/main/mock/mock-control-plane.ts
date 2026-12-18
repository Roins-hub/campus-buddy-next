/** 桌面端 mock 控制面（M3 离线演示用）：设备优先账号 + 邮箱验证码绑定/登录。
 *
 * 真实控制面接入见 src/main/control-plane/client.ts（M4）；本类保留用于无后端的离线演示与单测。
 * 开发/演示环境固定验证码为 123456（界面会提示），邮箱只保存掩码。
 */

import { randomUUID } from 'node:crypto'

import { describeError } from '../../shared/errors'
import { maskEmail } from '../../shared/format'
import {
  DEFAULT_ADAPTER_KIT,
  DEFAULT_ADAPTER_PATHS,
  adapterCapabilities,
  mergeFieldMap,
  mergeTermEncoding
} from '../../shared/adapter-config'
import {
  PRIVACY_DELETE_GRACE_DAYS,
  PRIVACY_EXPORT_FORMAT_VERSION
} from '../../shared/privacy'
import type {
  AppealResult,
  ApplicationListResult,
  ApplicationResult,
  ApplicationStatus,
  AuthStatus,
  CommunityListQuery,
  CommunityListResult,
  CommunityMineQuery,
  CommunityPostInput,
  CommunityPostResult,
  CommunityPostUpdateInput,
  ConsentItem,
  ContactPolicy,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  LoginRequest,
  LoginResult,
  MarkAllReadResult,
  MyApplicationListResult,
  NotificationListResult,
  OkErrorResult,
  OkResult,
  PrivacyConsentResult,
  PrivacyConsentsResult,
  PrivacyDeleteResult,
  PrivacySetConsentInput,
  PublicUserResult,
  ReportListResult,
  ReportReason,
  ReportResult,
  ReportTargetType,
  SchoolAdapterInfo,
  SchoolAdapterResult,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolItem,
  SchoolMaintainerCredential,
  SchoolMineResult,
  SchoolSelectResult,
  SchoolSelfAdapterConfig,
  UserProfileResult,
  WireError
} from '../../shared/ipc-types'
import type { PrivacyExportPayload, SchoolAdapterPreviewResult } from '../backend/types'
import { JsonStore } from '../state/store'
import { DEMO_EMAIL_CODE, EXAMPLE_UNIV, type SchoolFixture } from './fixture-data'
import { MockCommunityBackend } from './mock-community'

export interface ControlPlaneState {
  initialized: boolean
  signedIn: boolean
  userId: string
  emailMasked?: string
  consents?: ConsentItem[]
}

export class MockControlPlane {
  private readonly communityBackend: MockCommunityBackend
  /** mock 模式下用户自建的学校（仅进程内有效，离线演示用） */
  private readonly createdSchools: SchoolFixture[] = []
  private readonly createdAdapters = new Map<string, SchoolSelfAdapterConfig>()
  private readonly adapterVersions = new Map<string, string>()

  constructor(
    private readonly store: JsonStore<ControlPlaneState>,
    private readonly schoolsProvider: () => SchoolFixture[] = () => [EXAMPLE_UNIV]
  ) {
    this.communityBackend = new MockCommunityBackend(
      () => this.store.read().userId || 'mock-user'
    )
  }

  private allFixtures(): SchoolFixture[] {
    return [...this.schoolsProvider(), ...this.createdSchools]
  }

  /** 首次启动静默注册设备账号（设备优先，不强制邮箱）。 */
  bootstrap(): ControlPlaneState {
    const state = this.store.read()
    if (state.initialized) return state
    const next: ControlPlaneState = {
      initialized: true,
      signedIn: true,
      userId: randomUUID(),
      emailMasked: undefined
    }
    this.store.write(next)
    return next
  }

  status(schoolId?: string): AuthStatus {
    const state = this.store.read()
    return {
      signedIn: state.signedIn,
      userId: state.userId || undefined,
      schoolId,
      emailMasked: state.emailMasked
    }
  }

  requestEmailCode(email: string, purpose: EmailPurpose): EmailCodeResult {
    const normalized = email.trim().toLowerCase()
    const state = this.store.read()
    // 登录用途允许在未登录状态请求验证码（设备优先账号先匿名注册再登录）
    if (!state.signedIn && purpose === 'bind_email') {
      return {
        ok: false,
        error: { kind: 'UNAUTHORIZED', message: '请先登录设备账号', retryable: false }
      }
    }
    if (purpose === 'bind_email' && state.emailMasked && state.emailMasked !== maskEmail(normalized)) {
      return {
        ok: false,
        error: { kind: 'CONFLICT', message: '当前账号已绑定其他邮箱', retryable: false }
      }
    }
    // mock 环境不真正发信：固定验证码 DEMO_EMAIL_CODE，界面会展示演示提示
    return { ok: true, expiresIn: 600 }
  }

  verifyEmail(email: string, code: string, purpose: EmailPurpose): EmailVerifyResult {
    const normalized = email.trim().toLowerCase()
    const state = this.store.read()
    if (!state.signedIn) {
      return {
        ok: false,
        error: { kind: 'UNAUTHORIZED', message: '请先登录设备账号', retryable: false }
      }
    }
    if (code !== DEMO_EMAIL_CODE) {
      return {
        ok: false,
        error: { kind: 'BAD_REQUEST', message: '验证码不正确（演示环境固定为 123456）', retryable: false }
      }
    }
    const masked = maskEmail(normalized)
    if (purpose === 'bind_email') {
      if (state.emailMasked && state.emailMasked !== masked) {
        return {
          ok: false,
          error: { kind: 'CONFLICT', message: '当前账号已绑定其他邮箱', retryable: false }
        }
      }
      const next = { ...state, emailMasked: masked }
      this.store.write(next)
      return { ok: true, userId: next.userId, emailMasked: masked }
    }
    const next = { ...state, emailMasked: masked }
    this.store.write(next)
    return { ok: true, userId: next.userId, emailMasked: masked }
  }

  login(request: LoginRequest): LoginResult {
    const state = this.store.read()
    if (request.provider !== 'email') {
      return {
        ok: false,
        error: { kind: 'UNSUPPORTED_CAPABILITY', message: '当前版本仅支持邮箱验证码登录', retryable: false }
      }
    }
    const email = typeof request.payload.email === 'string' ? request.payload.email : ''
    const code = typeof request.payload.code === 'string' ? request.payload.code : ''
    if (!email || code !== DEMO_EMAIL_CODE) {
      return {
        ok: false,
        error: { kind: 'AUTH_FAILED', message: '邮箱或验证码不正确（演示环境固定为 123456）', retryable: false }
      }
    }
    const next: ControlPlaneState = {
      ...state,
      initialized: true,
      signedIn: true,
      userId: state.userId || randomUUID(),
      emailMasked: maskEmail(email)
    }
    this.store.write(next)
    return { ok: true, userId: next.userId }
  }

  logout(): OkResult {
    const state = this.store.read()
    this.store.write({ ...state, signedIn: false })
    return { ok: true }
  }

  listSchools(query?: string): SchoolItem[] {
    const needle = (query ?? '').trim().toLowerCase()
    return this.allFixtures()
      .filter(({ school }) => {
        if (!needle) return true
        const haystack = [
          school.name,
          school.shortName,
          school.slug,
          school.city ?? '',
          ...(school.domains ?? [])
        ]
        return haystack.some((item) => item.toLowerCase().includes(needle))
      })
      .map((fixture) => ({ ...fixture.school, capabilities: [...fixture.capabilities] }))
  }

  selectSchool(slug: string): SchoolSelectResult {
    const fixture = this.allFixtures().find((item) => item.school.slug === slug)
    if (!fixture) {
      return {
        ok: false,
        error: { kind: 'NOT_FOUND', message: describeError({ kind: 'NOT_FOUND' }), retryable: false }
      }
    }
    return {
      ok: true,
      profileVersion: fixture.profileVersion,
      capabilities: [...fixture.capabilities]
    }
  }

  /** mock 模式的自建学校：离线演示校验与返回结构与真实控制面一致。 */
  createSchool(input: SchoolCreateInput): SchoolCreateResult {
    const name = input.name.trim()
    const shortName = input.shortName.trim()
    const existing = this.allFixtures()
    if (existing.some((item) => item.school.name.trim().toLowerCase() === name.toLowerCase())) {
      return {
        ok: false,
        error: {
          kind: 'CONFLICT',
          message: '学校名称已存在，请直接搜索并选择该学校',
          retryable: false
        }
      }
    }
    const domains = (input.domains ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean)
    if (domains.length > 0) {
      const occupied = existing
        .flatMap((item) => item.school.domains ?? [])
        .find((domain) => domains.includes(domain.toLowerCase()))
      if (occupied) {
        return {
          ok: false,
          error: {
            kind: 'CONFLICT',
            message: `域名已被其他学校使用：${occupied}`,
            retryable: false
          }
        }
      }
    }
    let slug = input.slug?.trim().toLowerCase()
    if (slug) {
      if (existing.some((item) => item.school.slug === slug)) {
        return {
          ok: false,
          error: { kind: 'CONFLICT', message: 'slug 已被占用，请更换或留空自动生成', retryable: false }
        }
      }
    } else {
      const base =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'school'
      slug = base.length >= 2 ? base : 'school'
      if (existing.some((item) => item.school.slug === slug)) {
        slug = `${slug}-${randomUUID().slice(0, 4)}`
      }
    }
    const capabilities = input.adapter
      ? [
          `auth.${input.adapter.authMode}`,
          'academic.calendar',
          'academic.schedule',
          'academic.grades',
          'academic.exams'
        ]
      : []
    const school: SchoolItem = {
      id: randomUUID(),
      slug,
      name,
      shortName,
      ...(input.city?.trim() ? { city: input.city.trim() } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      status: 'active',
      source: 'user',
      campuses: [{ id: 'main', name: '主校区' }],
      capabilities,
      policy: {}
    }
    if (input.adapter) {
      this.createdAdapters.set(slug, input.adapter)
      this.adapterVersions.set(slug, '2026.12.1')
    }
    const fixture: SchoolFixture = {
      ...EXAMPLE_UNIV,
      school,
      capabilities,
      terms: [],
      holidays: [],
      calendarNote: ''
    }
    this.createdSchools.push(fixture)
    const maintainer: SchoolMaintainerCredential = {
      role: 'owner',
      userId: randomUUID(),
      consoleUsername: `owner-${slug.slice(0, 8)}`,
      consolePassword: `mock-${randomUUID().slice(0, 12)}`,
      displayName: `${name}维护员`
    }
    return { ok: true, school: { ...school, capabilities: [...capabilities] }, maintainer }
  }

  private buildMockAdapterInfo(
    config: SchoolSelfAdapterConfig,
    name = '配置预览学校',
    shortName = '配置预览',
    version = '2026.12.0',
    schoolId = 'preview-school'
  ): SchoolAdapterInfo {
    const capabilities = adapterCapabilities(config)
    const kit = config.kit ?? DEFAULT_ADAPTER_KIT
    const hosts: string[] = []
    for (const rawUrl of [config.authEntryUrl, config.academicBaseUrl]) {
      try {
        const host = new URL(rawUrl).hostname.toLowerCase()
        if (host && !hosts.includes(host)) hosts.push(host)
      } catch {
        // 非法 URL 在 mock 预览中忽略主机
      }
    }
    hosts.sort()
    return {
      available: true,
      profileVersion: version,
      capabilities,
      config,
      profile: {
        schemaVersion: 1,
        profileVersion: version,
        school: { id: schoolId, name, shortName, timezone: 'Asia/Shanghai', locale: 'zh-CN' },
        adapter: { kit, apiVersion: '1.2', minClient: '1.0.0', capabilities },
        auth: { primary: config.authMode, entryUrl: config.authEntryUrl },
        systems: {
          academic: {
            baseUrl: config.academicBaseUrl,
            protocol: kit,
            paths: {
              schedule: config.schedulePath || DEFAULT_ADAPTER_PATHS.schedule,
              grades: config.gradesPath || DEFAULT_ADAPTER_PATHS.grades,
              exams: config.examsPath || DEFAULT_ADAPTER_PATHS.exams
            },
            fieldMap: mergeFieldMap(config.fieldMap),
            termEncoding: mergeTermEncoding(config.termEncoding)
          }
        },
        egressAllowlist: hosts,
        legal: { readOnly: true, authorizationRef: 'USER-SELF-DECLARED' }
      }
    }
  }

  /** P1-H：mock 模式的适配器预览（不落库、不访问网络）。 */
  async previewSchoolAdapter(input: {
    adapter: SchoolSelfAdapterConfig
    name?: string
    shortName?: string
  }): Promise<SchoolAdapterPreviewResult> {
    return {
      ok: true,
      adapter: this.buildMockAdapterInfo(
        input.adapter,
        input.name?.trim() || undefined,
        input.shortName?.trim() || undefined
      )
    }
  }

  /** P1-H：mock 模式读取已保存学校的适配器信息（自建学校从内存映射取配置）。 */
  async getSchoolAdapter(slug: string): Promise<SchoolAdapterInfo | undefined> {
    const result = await this.getSchoolAdapterResult(slug)
    return result.ok ? result.adapter : undefined
  }

  /** P1-I：mock 模式读取当前用户维护（自建）的学校列表。 */
  async listMySchools(): Promise<SchoolMineResult> {
    return {
      ok: true,
      items: this.createdSchools.map((fixture) => ({
        ...fixture.school,
        capabilities: [...fixture.capabilities]
      }))
    }
  }

  /** P1-I：mock 模式读取已保存适配器（带错误语义；平台预置学校 available=false）。 */
  async getSchoolAdapterResult(slug: string): Promise<SchoolAdapterResult> {
    const fixture = this.allFixtures().find((item) => item.school.slug === slug)
    if (!fixture) {
      return {
        ok: false,
        error: { kind: 'NOT_FOUND', message: describeError({ kind: 'NOT_FOUND' }), retryable: false }
      }
    }
    const config = this.createdAdapters.get(slug)
    if (!config) return { ok: true, adapter: { available: false, capabilities: [...fixture.capabilities] } }
    return {
      ok: true,
      adapter: this.buildMockAdapterInfo(
        config,
        fixture.school.name,
        fixture.school.shortName,
        this.adapterVersions.get(slug) ?? fixture.profileVersion,
        slug
      )
    }
  }

  /** P1-I：mock 模式更新自建学校适配器（仅创建者可更新；版本补丁号递增）。 */
  async updateSchoolAdapter(
    slug: string,
    adapter: SchoolSelfAdapterConfig
  ): Promise<SchoolAdapterResult> {
    const fixture = this.createdSchools.find((item) => item.school.slug === slug)
    if (!fixture) {
      const exists = this.allFixtures().some((item) => item.school.slug === slug)
      const error: WireError = exists
        ? { kind: 'FORBIDDEN', message: '仅该校维护者可更新适配器配置', retryable: false }
        : { kind: 'NOT_FOUND', message: describeError({ kind: 'NOT_FOUND' }), retryable: false }
      return { ok: false, error }
    }
    const current = this.adapterVersions.get(slug) ?? fixture.profileVersion ?? '2026.12.1'
    const parts = current.split('.')
    const patch = Number(parts[parts.length - 1] ?? '1')
    const nextVersion = `${parts.slice(0, -1).join('.')}.${(Number.isFinite(patch) ? patch : 1) + 1}`
    const capabilities = adapterCapabilities(adapter)
    this.createdAdapters.set(slug, adapter)
    this.adapterVersions.set(slug, nextVersion)
    fixture.profileVersion = nextVersion
    fixture.capabilities = capabilities
    fixture.school = { ...fixture.school, capabilities: [...capabilities] }
    return {
      ok: true,
      adapter: this.buildMockAdapterInfo(
        adapter,
        fixture.school.name,
        fixture.school.shortName,
        nextVersion,
        slug
      )
    }
  }

  describe(error: unknown): string {
    return describeError(error as { kind?: string; message?: string })
  }

  // ---- P1-C 搭子广场与通知（委托 MockCommunityBackend） ----
  communityList(schoolId: string, query: CommunityListQuery): Promise<CommunityListResult> {
    return this.communityBackend.communityList(schoolId, query)
  }

  communityMine(schoolId: string, query: CommunityMineQuery): Promise<CommunityListResult> {
    return this.communityBackend.communityMine(schoolId, query)
  }

  communityGet(schoolId: string, id: string): Promise<CommunityPostResult> {
    return this.communityBackend.communityGet(schoolId, id)
  }

  communityCreate(schoolId: string, input: CommunityPostInput): Promise<CommunityPostResult> {
    return this.communityBackend.communityCreate(schoolId, input)
  }

  communityUpdate(
    schoolId: string,
    input: CommunityPostUpdateInput
  ): Promise<CommunityPostResult> {
    return this.communityBackend.communityUpdate(schoolId, input)
  }

  communitySetContactPolicy(
    schoolId: string,
    id: string,
    contactPolicy: ContactPolicy
  ): Promise<CommunityPostResult> {
    return this.communityBackend.communitySetContactPolicy(schoolId, id, contactPolicy)
  }

  communityClose(schoolId: string, id: string): Promise<CommunityPostResult> {
    return this.communityBackend.communityClose(schoolId, id)
  }

  communityAppeal(schoolId: string, id: string, reason: string): Promise<AppealResult> {
    return this.communityBackend.communityAppeal(schoolId, id, reason)
  }

  communityApplications(
    schoolId: string,
    postId: string,
    query: { status?: ApplicationStatus; cursor?: string; limit?: number }
  ): Promise<ApplicationListResult> {
    return this.communityBackend.communityApplications(schoolId, postId, query)
  }

  communityApply(schoolId: string, postId: string, message: string): Promise<ApplicationResult> {
    return this.communityBackend.communityApply(schoolId, postId, message)
  }

  communityDecideApplication(
    schoolId: string,
    applicationId: string,
    decision: 'accept' | 'reject',
    note?: string
  ): Promise<ApplicationResult> {
    return this.communityBackend.communityDecideApplication(
      schoolId,
      applicationId,
      decision,
      note
    )
  }

  communityRemoveApplicant(
    schoolId: string,
    postId: string,
    applicationId: string
  ): Promise<OkErrorResult> {
    return this.communityBackend.communityRemoveApplicant(schoolId, postId, applicationId)
  }

  communityMyApplications(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<MyApplicationListResult> {
    return this.communityBackend.communityMyApplications(schoolId, query)
  }

  communityReport(
    schoolId: string,
    input: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }
  ): Promise<ReportResult> {
    return this.communityBackend.communityReport(schoolId, input)
  }

  communityMyReports(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<ReportListResult> {
    return this.communityBackend.communityMyReports(schoolId, query)
  }

  communityGetProfile(): Promise<UserProfileResult> {
    return this.communityBackend.communityGetProfile()
  }

  communityUpdateProfile(input: {
    nickname?: string
    college?: string
  }): Promise<UserProfileResult> {
    return this.communityBackend.communityUpdateProfile(input)
  }

  communityGetUser(schoolId: string, userId: string): Promise<PublicUserResult> {
    return this.communityBackend.communityGetUser(schoolId, userId)
  }

  notifyList(query: {
    unreadOnly?: boolean
    cursor?: string
    limit?: number
  }): Promise<NotificationListResult> {
    return this.communityBackend.notifyList(query)
  }

  notifyMarkRead(id: string): Promise<OkErrorResult> {
    return this.communityBackend.notifyMarkRead(id)
  }

  notifyMarkAllRead(): Promise<MarkAllReadResult> {
    return this.communityBackend.notifyMarkAllRead()
  }

  // ---- P1-D 隐私中心（mock 与 real 行为一致：同意记录 / 导出示例 JSON / 删除重置本地状态） ----
  privacyConsents(): PrivacyConsentsResult {
    return { ok: true, items: [...(this.store.read().consents ?? [])] }
  }

  privacySetConsent(input: PrivacySetConsentInput): PrivacyConsentResult {
    const state = this.store.read()
    const list = [...(state.consents ?? [])]
    const now = new Date().toISOString()
    const index = list.findIndex(
      (item) => item.purpose === input.purpose && item.policyVersion === input.policyVersion
    )
    const existing = index >= 0 ? list[index] : undefined
    const record: ConsentItem = input.granted
      ? {
          id: existing?.id ?? randomUUID(),
          purpose: input.purpose,
          policyVersion: input.policyVersion,
          granted: true,
          grantedAt: now
        }
      : {
          id: existing?.id ?? randomUUID(),
          purpose: input.purpose,
          policyVersion: input.policyVersion,
          granted: false,
          ...(existing?.grantedAt ? { grantedAt: existing.grantedAt } : {}),
          revokedAt: now
        }
    if (index >= 0) list[index] = record
    else list.push(record)
    this.store.update({ consents: list })
    return { ok: true, consent: record }
  }

  async privacyExport(): Promise<{
    ok: boolean
    payload?: PrivacyExportPayload
    error?: { kind: string; message: string; retryable: boolean }
  }> {
    const state = this.store.read()
    const now = new Date()
    const requestId = randomUUID()
    const generatedAt = now.toISOString()
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()
    const bundle = {
      requestId,
      formatVersion: PRIVACY_EXPORT_FORMAT_VERSION,
      generatedAt,
      expiresAt,
      account: {
        userId: state.userId || 'mock-user',
        status: 'active',
        ...(state.emailMasked ? { emailMasked: state.emailMasked } : {}),
        createdAt: generatedAt
      },
      devices: [
        {
          id: 'mock-device',
          name: 'Campus Buddy Desktop（演示）',
          platform: 'win32',
          arch: 'x64',
          appVersion: '0.1.0',
          status: 'active',
          createdAt: generatedAt
        }
      ],
      consents: (state.consents ?? []).map((item) => ({
        ...(item.id ? { id: item.id } : {}),
        purpose: item.purpose,
        policyVersion: item.policyVersion,
        granted: item.granted,
        ...(item.grantedAt ? { grantedAt: item.grantedAt } : {}),
        ...(item.revokedAt ? { revokedAt: item.revokedAt } : {})
      })),
      bindings: [],
      posts: [],
      applications: [],
      notifications: [],
      reports: []
    }
    return {
      ok: true,
      payload: {
        requestId,
        exportedAt: generatedAt,
        content: `${JSON.stringify(bundle, null, 2)}\n`
      }
    }
  }

  privacyDelete(): PrivacyDeleteResult {
    const now = Date.now()
    return {
      ok: true,
      requestId: randomUUID(),
      scheduledAt: new Date(now + PRIVACY_DELETE_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString()
    }
  }

  resetAfterDelete(): void {
    this.store.write({
      initialized: true,
      signedIn: true,
      userId: randomUUID(),
      emailMasked: undefined,
      consents: []
    })
    this.communityBackend.reset()
  }
}
