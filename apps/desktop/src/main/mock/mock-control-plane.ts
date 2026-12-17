/** 桌面端 mock 控制面（M3 离线演示用）：设备优先账号 + 邮箱验证码绑定/登录。
 *
 * 真实控制面接入见 src/main/control-plane/client.ts（M4）；本类保留用于无后端的离线演示与单测。
 * 开发/演示环境固定验证码为 123456（界面会提示），邮箱只保存掩码。
 */

import { randomUUID } from 'node:crypto'

import { describeError } from '../../shared/errors'
import { maskEmail } from '../../shared/format'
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
  SchoolItem,
  SchoolSelectResult,
  UserProfileResult
} from '../../shared/ipc-types'
import type { PrivacyExportPayload } from '../backend/types'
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

  constructor(
    private readonly store: JsonStore<ControlPlaneState>,
    private readonly schoolsProvider: () => SchoolFixture[] = () => [EXAMPLE_UNIV]
  ) {
    this.communityBackend = new MockCommunityBackend(
      () => this.store.read().userId || 'mock-user'
    )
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
    return this.schoolsProvider()
      .filter(({ school }) => {
        if (!needle) return true
        const haystack = [school.name, school.shortName, school.slug, school.city ?? '']
        return (
          haystack.some((item) => item.toLowerCase().includes(needle)) ||
          (school.domains ?? []).some((domain) => domain.toLowerCase().includes(needle))
        )
      })
      .map((fixture) => ({ ...fixture.school, capabilities: [...fixture.capabilities] }))
  }

  selectSchool(slug: string): SchoolSelectResult {
    const fixture = this.schoolsProvider().find((item) => item.school.slug === slug)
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
