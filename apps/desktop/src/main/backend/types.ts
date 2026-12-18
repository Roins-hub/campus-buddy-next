/** 桌面端后端抽象：mock（M3 离线演示）与 real（M4 控制面 HTTP + Python 连接器 MCP）共用。 */

import type {
  AcademicResponse,
  AdapterDiagnosisResult,
  AppealResult,
  ApplicationListResult,
  ApplicationResult,
  ApplicationStatus,
  AuthStatus,
  CalendarData,
  ChatEventPayload,
  ChatSendRequest,
  CommunityListQuery,
  CommunityListResult,
  CommunityMineQuery,
  CommunityPostInput,
  CommunityPostResult,
  CommunityPostUpdateInput,
  ConnectorBindResult,
  ConnectorStatus,
  ContactPolicy,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  ExamsData,
  GradesData,
  GradesQuery,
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
  ScheduleData,
  ScheduleQuery,
  SchoolAdapterInfo,
  SchoolAdapterResult,
  SchoolCalendarConfig,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolItem,
  SchoolMineResult,
  SchoolSelectResult,
  SchoolSelfAdapterConfig,
  UserProfileResult,
  WireError
} from '../../shared/ipc-types'

export type MaybePromise<T> = T | Promise<T>

export interface BindingAttestInput {
  schoolId: string
  adapterId: string
  subjectRef: string
  maskedSubject: string
}

export interface PrivacyExportPayload {
  requestId: string
  exportedAt: string
  /** 导出包 JSON 文本（已格式化），由 IPC 层写入 userData/exports 后返回 filePath */
  content: string
}

export interface SchoolAdapterPreviewResult {
  ok: boolean
  adapter?: SchoolAdapterInfo
  error?: WireError
}

export interface ControlPlaneBackend {
  status(schoolId?: string): MaybePromise<AuthStatus>
  login(request: LoginRequest): MaybePromise<LoginResult>
  logout(): MaybePromise<OkResult>
  requestEmailCode(email: string, purpose: EmailPurpose): MaybePromise<EmailCodeResult>
  verifyEmail(email: string, code: string, purpose: EmailPurpose): MaybePromise<EmailVerifyResult>
  listSchools(query?: string): MaybePromise<SchoolItem[]>
  selectSchool(slug: string): MaybePromise<SchoolSelectResult>
  /** 真实控制面：用户自建学校（提交即生效；一次性返回控制台维护者账号） */
  createSchool?(input: SchoolCreateInput): MaybePromise<SchoolCreateResult>
  /** 真实控制面：读取用户自建学校的自助适配器配置与生成 profile（未配置/失败返回 undefined） */
  getSchoolAdapter?(slug: string): Promise<SchoolAdapterInfo | undefined>
  /** P1-I：读取已保存学校适配器（带错误语义，供编辑表单预填） */
  getSchoolAdapterResult?(slug: string): Promise<SchoolAdapterResult>
  /** P1-I：当前用户维护（自建）的学校列表 */
  listMySchools?(): Promise<SchoolMineResult>
  /** P1-I：更新用户自建学校的自助适配器配置（仅维护者；PUT + Idempotency-Key） */
  updateSchoolAdapter?(
    slug: string,
    adapter: SchoolSelfAdapterConfig
  ): Promise<SchoolAdapterResult>
  /** 真实控制面：预览自助适配器配置生成的 profile（不落库、不访问学校系统） */
  previewSchoolAdapter?(input: {
    adapter: SchoolSelfAdapterConfig
    name?: string
    shortName?: string
  }): Promise<SchoolAdapterPreviewResult>
  /** 真实控制面：读取学校校历配置（未配置/404 返回 undefined，由调用方回退连接器） */
  getSchoolCalendar?(slug: string): Promise<SchoolCalendarConfig | undefined>
  /** 真实控制面：用设备私钥对 canonical 原文签名 */
  signBindingProof?(payload: string): string
  attestBinding?(input: BindingAttestInput): Promise<{ ok: boolean; error?: WireError }>
  deleteBindingsForSchool?(schoolId: string): Promise<void>
  /** 真实控制面：取得当前设备账号的 access token（仅内存，供本地 agent-runtime 转发） */
  getAccessToken?(): Promise<string>

  // ---- P1-C 搭子广场与通知（mock 与 real 共用；schoolId 为当前所选学校上下文） ----
  communityList?(schoolId: string, query: CommunityListQuery): Promise<CommunityListResult>
  communityMine?(schoolId: string, query: CommunityMineQuery): Promise<CommunityListResult>
  communityGet?(schoolId: string, id: string): Promise<CommunityPostResult>
  communityCreate?(schoolId: string, input: CommunityPostInput): Promise<CommunityPostResult>
  communityUpdate?(schoolId: string, input: CommunityPostUpdateInput): Promise<CommunityPostResult>
  communitySetContactPolicy?(
    schoolId: string,
    id: string,
    contactPolicy: ContactPolicy
  ): Promise<CommunityPostResult>
  communityClose?(schoolId: string, id: string): Promise<CommunityPostResult>
  communityAppeal?(schoolId: string, id: string, reason: string): Promise<AppealResult>
  communityApplications?(
    schoolId: string,
    postId: string,
    query: { status?: ApplicationStatus; cursor?: string; limit?: number }
  ): Promise<ApplicationListResult>
  communityApply?(
    schoolId: string,
    postId: string,
    message: string
  ): Promise<ApplicationResult>
  communityDecideApplication?(
    schoolId: string,
    applicationId: string,
    decision: 'accept' | 'reject',
    note?: string
  ): Promise<ApplicationResult>
  communityRemoveApplicant?(
    schoolId: string,
    postId: string,
    applicationId: string
  ): Promise<OkErrorResult>
  communityMyApplications?(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<MyApplicationListResult>
  communityReport?(
    schoolId: string,
    input: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }
  ): Promise<ReportResult>
  communityMyReports?(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<ReportListResult>
  communityGetProfile?(): Promise<UserProfileResult>
  communityUpdateProfile?(input: {
    nickname?: string
    college?: string
  }): Promise<UserProfileResult>
  communityGetUser?(schoolId: string, userId: string): Promise<PublicUserResult>
  notifyList?(query: {
    unreadOnly?: boolean
    cursor?: string
    limit?: number
  }): Promise<NotificationListResult>
  notifyMarkRead?(id: string): Promise<OkErrorResult>
  notifyMarkAllRead?(): Promise<MarkAllReadResult>

  // ---- P1-D 隐私中心（mock 与 real 共用；导出内容由 IPC 层落盘） ----
  privacyConsents?(): MaybePromise<PrivacyConsentsResult>
  privacySetConsent?(input: PrivacySetConsentInput): MaybePromise<PrivacyConsentResult>
  privacyExport?(): MaybePromise<{
    ok: boolean
    payload?: PrivacyExportPayload
    error?: WireError
  }>
  privacyDelete?(reason?: string): MaybePromise<PrivacyDeleteResult>
  /** 删除账号成功后的本机会话重置：清除设备/会话凭据，回到未登录/新设备状态 */
  resetAfterDelete?(): MaybePromise<void>

  // ---- P1-E 发布硬化：桌面更新检查（真实控制面与可选 mock 共用） ----
  checkDesktopUpdate?(input: {
    platform: 'win32' | 'darwin' | 'linux'
    arch: 'x64' | 'arm64'
    channel: 'stable' | 'beta'
    currentVersion: string
  }): Promise<DesktopUpdateResponse>
}

export interface DesktopUpdateReleasePayload {
  releaseId: string
  version: string
  channel: 'stable' | 'beta'
  platform: 'win32' | 'darwin' | 'linux'
  arch: 'x64' | 'arm64'
  downloadUrl: string
  sha256: string
  signature: string
  sizeBytes?: number
  releaseNotes?: string
  publishedAt: string
  direction: 'upgrade' | 'rollback'
  rolloutPercent: number
}

export interface DesktopUpdateResponse {
  available: boolean
  currentVersion: string
  channel: 'stable' | 'beta'
  release?: DesktopUpdateReleasePayload
}

export interface ConnectorBackend {
  getStatus(capabilities: string[]): MaybePromise<ConnectorStatus>
  logout(): MaybePromise<OkResult>
  calendar(): MaybePromise<AcademicResponse<CalendarData>>
  schedule(query: ScheduleQuery): MaybePromise<AcademicResponse<ScheduleData>>
  grades(query?: GradesQuery): MaybePromise<AcademicResponse<GradesData>>
  exams(query?: GradesQuery): MaybePromise<AcademicResponse<ExamsData>>
  bind(options: { switchAccount?: boolean }): MaybePromise<ConnectorBindResult>
  /** P1-H：只读连接诊断（真实连接器调用 adapter_diagnose；mock 返回模拟报告） */
  diagnoseAdapter?(): MaybePromise<AdapterDiagnosisResult>
}

export type ChatEventEmitter = (payload: ChatEventPayload) => void

/** 助手对话后端：mock（离线演示）与 real（本地 agent-runtime + 控制面模型网关）共用。 */
export interface ChatBackend {
  /** 立即返回 runId；运行事件通过 emit 异步推送（run.started / message.delta / tool.call / tool.result / run.completed / run.failed） */
  send(input: ChatSendRequest, emit: ChatEventEmitter): Promise<{ runId: string }>
  cancel(runId: string): Promise<{ ok: boolean }>
  /** 换校/换号/退出登录时调用：取消进行中的运行并清空会话状态 */
  reset?(): Promise<void> | void
  /** 应用退出时释放资源（子进程、回环端口、进行中的请求） */
  dispose?(): Promise<void> | void
}
