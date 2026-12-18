/** 管理台前端类型（与 packages/contracts/openapi/campus-buddy.v1.yaml 对齐）。 */

export interface Problem {
  code?: string
  kind?: string
  message?: string
  retryable?: boolean
  traceId?: string
  details?: Record<string, unknown>
}

export type ModerationDecisionKind = 'approve' | 'reject' | 'takedown' | 'ban'

export interface ModerationItem {
  id: string
  targetType: 'post' | 'application' | 'report'
  targetId: string
  schoolId: string
  riskScore: number
  matchedRules: string[]
  status: 'pending' | 'approved' | 'rejected' | 'takedown'
  preview?: string
  content?: Record<string, unknown>
  decision?: ModerationDecisionKind
  decisionReason?: string
  decisionNote?: string
  decidedBy?: string
  decidedAt?: string
  createdAt: string
}

export interface PageMeta {
  nextCursor?: string
  hasMore?: boolean
}

export interface ModerationQueueResponse {
  items: ModerationItem[]
  page: PageMeta
}

export interface ModerationBatchResponse {
  items: ModerationItem[]
  errors: Array<{ id: string; kind: string; message: string }>
}

export interface Appeal {
  id: string
  postId: string
  schoolId: string
  userId: string
  reason: string
  status: 'pending' | 'accepted' | 'rejected'
  postTitle: string
  postStatus: string
  note?: string
  createdAt: string
  decidedAt?: string
}

export interface AppealListResponse {
  items: Appeal[]
  page: PageMeta
}

export type SchoolStatus = 'draft' | 'pilot' | 'active' | 'suspended'

export interface Campus {
  id: string
  name: string
  code?: string
}

export interface SchoolPolicy {
  allowCloudOrchestration?: boolean
  allowTelemetry?: boolean
  allowOfflineCache?: boolean
  modelAllowlist?: string[]
  contentRetentionDays?: number
}

export interface AdminSchool {
  id: string
  slug: string
  name: string
  shortName: string
  city?: string
  domains: string[]
  status: SchoolStatus
  /** 学校来源：platform=平台预置，user=用户自建（P1-G） */
  source?: 'platform' | 'user'
  campuses: Campus[]
  policy: SchoolPolicy
  profileVersion?: string
  minClient?: string
  capabilities: string[]
  signatureRequired?: boolean
  profilePublishedAt?: string
  createdAt: string
  updatedAt: string
}

export interface AdminSchoolListResponse {
  items: AdminSchool[]
  page: PageMeta
}

export interface AuditLog {
  id: string
  schoolId?: string
  actorType: 'user' | 'admin' | 'system'
  actorId: string
  action: string
  target?: string
  detail?: Record<string, unknown>
  createdAt: string
}

export interface AuditLogListResponse {
  items: AuditLog[]
  page: PageMeta
}

// ---------------------------------------------------------------------------
// P1-J 自建学校适配器配置
// ---------------------------------------------------------------------------
export type AdapterAuthMode = 'cas' | 'jw_password'
export type AdapterCaptchaType = 'none' | 'image' | 'slider' | 'sms'
export type AdapterKit = 'jwglxt_v9' | 'jwglxt_v9_json'

export interface AdapterFieldMap {
  courseName?: string
  teacher?: string
  weekday?: string
  periods?: string
  weeks?: string
  location?: string
}

export interface AdapterTermEncoding {
  '1'?: string
  '2'?: string
  '3'?: string
}

export interface SchoolSelfAdapterConfig {
  authMode: AdapterAuthMode
  authEntryUrl: string
  academicBaseUrl: string
  captchaType?: AdapterCaptchaType
  kit?: AdapterKit
  schedulePath?: string
  gradesPath?: string
  examsPath?: string
  fieldMap?: AdapterFieldMap
  termEncoding?: AdapterTermEncoding
}

export interface SchoolAdapterInfo {
  available: boolean
  profileVersion?: string
  capabilities: string[]
  config?: SchoolSelfAdapterConfig
  profile?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// P1-E1 内容配置（校历 / 知识库 / 审核策略）
// ---------------------------------------------------------------------------
export interface SchoolTerm {
  name: string
  startDate: string
  endDate: string
  firstWeekMonday: string
}

export interface SchoolCalendar {
  schoolId: string
  calendarNote: string
  terms: SchoolTerm[]
  holidays: string[]
  updatedAt?: string
  updatedBy?: string
}

export interface KnowledgeDocSummary {
  id: string
  title: string
  sourceUrl: string
  filename?: string
  contentType?: string
  status: string
  chunkCount: number
  createdAt: string
}

export interface KnowledgeDocListResponse {
  items: KnowledgeDocSummary[]
  page: PageMeta
}

export type ReviewMode = 'pre' | 'post'

export interface SchoolModerationPolicy {
  schoolId: string
  reviewMode: ReviewMode
  sensitiveWords: string[]
  postDailyLimit?: number
  effectivePostDailyLimit: number
  updatedAt?: string
  updatedBy?: string
}

// ---------------------------------------------------------------------------
// P1-E 发布硬化：桌面端发布记录
// ---------------------------------------------------------------------------
export type ReleasePlatform = 'win32' | 'darwin' | 'linux'
export type ReleaseArch = 'x64' | 'arm64'
export type ReleaseChannel = 'stable' | 'beta'
export type ReleaseStatus = 'active' | 'revoked'

export interface DesktopRelease {
  id: string
  platform: ReleasePlatform
  arch: ReleaseArch
  channel: ReleaseChannel
  version: string
  downloadUrl: string
  sha256: string
  signature: string
  sizeBytes?: number
  rolloutPercent: number
  status: ReleaseStatus
  releaseNotes?: string
  publishedBy?: string
  publishedAt: string
  createdAt: string
  updatedAt: string
}

export interface DesktopReleaseListResponse {
  items: DesktopRelease[]
  page: PageMeta
}

// ---------------------------------------------------------------------------
// P1-F 管理员角色、会话与双人复核
// ---------------------------------------------------------------------------
export type AdminRole = 'platform_admin' | 'school_admin'
export type AdminAuthKind = 'session' | 'token'

export interface AdminPrincipal {
  actorId: string
  actorType: 'admin'
  role: AdminRole
  authKind: AdminAuthKind
  schoolId?: string
  displayName?: string
  username?: string
}

export interface AdminUser {
  id: string
  username: string
  role: AdminRole
  schoolId?: string
  displayName?: string
  status: 'active' | 'disabled'
  createdAt: string
  updatedAt: string
  lastLoginAt?: string
}

export interface AdminUserListResponse {
  items: AdminUser[]
  page: PageMeta
}

export type ApprovalAction = 'school.status.change' | 'release.desktop.rollback'
export type ApprovalStatus = 'pending' | 'rejected' | 'executed'

export interface AdminApproval {
  id: string
  action: ApprovalAction
  targetId: string
  schoolId?: string
  targetStatus?: SchoolStatus
  reason: string
  status: ApprovalStatus
  requestedBy: string
  requestedByRole: AdminRole
  requestedAt: string
  decidedBy?: string
  decidedNote?: string
  decidedAt?: string
  executedAt?: string
  createdAt: string
}

export interface AdminApprovalListResponse {
  items: AdminApproval[]
  page: PageMeta
}
