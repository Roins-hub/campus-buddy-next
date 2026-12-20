/** IPC 通道的 TypeScript 类型，字段与 packages/contracts/ipc/channels.yaml 对齐。 */

import type { AdapterFieldMap, AdapterKit, AdapterTermEncoding } from './adapter-config'

export interface WireError {
  kind: string
  message: string
  retryable: boolean
}

export interface AppInfo {
  version: string
  platform: 'win32' | 'darwin' | 'linux'
  arch: 'x64' | 'arm64'
  locale: string
}

export type RuntimeMode = 'mock' | 'real'

export interface RuntimeConfigInfo {
  /** mock：离线演示（本机数据，不与他人互通）；real：连接控制面服务器 */
  mode: RuntimeMode
  controlPlaneUrl: string
  source: 'env' | 'config' | 'default'
  editable: boolean
  envLocked: boolean
}

export interface RuntimeGetResult {
  ok: boolean
  info?: RuntimeConfigInfo
  error?: WireError
}

export interface RuntimeSetResult {
  ok: boolean
  info?: RuntimeConfigInfo
  restartRequired?: boolean
  error?: WireError
}

export interface RuntimeTestResult {
  ok: boolean
  latencyMs?: number
  serverVersion?: string
  environment?: string
  error?: WireError
}

export interface AuthStatus {
  signedIn: boolean
  userId?: string
  schoolId?: string
  emailMasked?: string
}

export type EmailPurpose = 'bind_email' | 'login'
export type LoginProvider = 'phone' | 'email' | 'wechat' | 'qq' | 'device'

export interface LoginRequest {
  provider: LoginProvider
  payload: Record<string, unknown>
}

export interface LoginResult {
  ok: boolean
  userId?: string
  error?: WireError
}

export interface EmailCodeResult {
  ok: boolean
  expiresIn?: number
  error?: WireError
}

export interface EmailVerifyResult {
  ok: boolean
  userId?: string
  emailMasked?: string
  error?: WireError
}

export interface CampusInfo {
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

export interface SchoolItem {
  id?: string
  slug: string
  name: string
  shortName: string
  city?: string
  domains?: string[]
  status: 'draft' | 'pilot' | 'active' | 'suspended'
  /** 学校来源：platform=平台预置，user=用户自建（P1-G） */
  source?: 'platform' | 'user'
  campuses: CampusInfo[]
  capabilities: string[]
  policy: SchoolPolicy
}

export interface SchoolListResult {
  items: SchoolItem[]
}

/** 用户自建学校的简化适配器配置（P1-G，见 ADR-0014；P1-I 支持 kit/字段映射/学期编码）。 */
export interface SchoolSelfAdapterConfig {
  authMode: 'cas' | 'jw_password'
  authEntryUrl: string
  academicBaseUrl: string
  captchaType?: 'none' | 'image' | 'slider' | 'sms'
  kit?: AdapterKit
  schedulePath?: string
  gradesPath?: string
  examsPath?: string
  fieldMap?: AdapterFieldMap
  termEncoding?: AdapterTermEncoding
}

/** 当前用户维护（自建）的学校列表（P1-I）。 */
export interface SchoolMineResult {
  ok: boolean
  items: SchoolItem[]
  error?: WireError
}

/** 读取/更新已保存学校自助适配器的结果（P1-I）。 */
export interface SchoolAdapterResult {
  ok: boolean
  adapter?: SchoolAdapterInfo
  error?: WireError
}

/** 控制面返回的自助适配器可用性与生成的连接器 profile（不含密钥）。 */
export interface SchoolAdapterInfo {
  available: boolean
  profileVersion?: string
  capabilities: string[]
  config?: SchoolSelfAdapterConfig
  profile?: Record<string, unknown>
}

export interface SchoolCreateInput {
  slug?: string
  name: string
  shortName: string
  city?: string
  domains?: string[]
  adapter?: SchoolSelfAdapterConfig
}

export interface SchoolMaintainerCredential {
  role: 'owner'
  userId: string
  consoleUsername: string
  consolePassword: string
  displayName?: string
}

export interface SchoolCreateResult {
  ok: boolean
  school?: SchoolItem
  maintainer?: SchoolMaintainerCredential
  error?: WireError
}

export type AdapterDiagnosisStatus = 'pass' | 'warn' | 'fail'

export interface AdapterDiagnosisCheck {
  id: string
  label: string
  status: AdapterDiagnosisStatus
  message: string
}

/** 自助适配器只读诊断报告（P1-H）：overall 任一项 fail 则 fail，否则任一项 warn 则 warn。 */
export interface AdapterDiagnosisReport {
  overall: AdapterDiagnosisStatus
  checks: AdapterDiagnosisCheck[]
  capabilities?: string[]
  hosts?: string[]
  profileVersion?: string
}

export interface AdapterDiagnosisResult {
  ok: boolean
  report?: AdapterDiagnosisReport
  error?: WireError
}

export interface AdapterDiagnosisInput {
  schoolSlug?: string
  name?: string
  shortName?: string
  adapter?: SchoolSelfAdapterConfig
}

/** 学校校历配置（P1-E1，10-A2：管理台维护，控制面公共接口读取）。 */
export interface SchoolTerm {
  name: string
  startDate: string
  endDate: string
  firstWeekMonday: string
}

export interface SchoolCalendarConfig {
  schoolId: string
  calendarNote: string
  terms: SchoolTerm[]
  holidays: string[]
  updatedAt?: string
  updatedBy?: string
}

export interface SchoolSelectResult {
  ok: boolean
  profileVersion?: string
  capabilities?: string[]
  error?: WireError
}

export interface ConnectorStatus {
  bound: boolean
  maskedAccount?: string
  capabilities: string[]
  loginPending?: boolean
  lastCheckedAt?: string
}

export interface ConnectorBindResult {
  ok: boolean
  maskedAccount?: string
  subjectRef?: string
  error?: WireError
}

export interface OkResult {
  ok: boolean
}

export interface AcademicTerm {
  year?: number
  semester?: 1 | 2 | 3
}

export interface CourseItem {
  name: string
  teacher?: string
  weekday: number
  periods: string
  weeks: string
  location?: string
}

export interface CalendarData {
  date: string
  weekday: number
  weekdayName?: string
  term?: string
  teachingWeek?: number
  calendarNote?: string
  source?: 'school_profile' | 'manual_import'
}

export interface ScheduleData {
  term?: string
  teachingWeek?: number
  source?: 'school_system' | 'manual_import'
  courses: CourseItem[]
  others?: string[]
}

export interface GradeItem {
  name: string
  credit: number
  score?: string
  gradePoint: number
  nature?: string
}

export interface GradesData {
  term?: string
  weightedGpa?: number
  items: GradeItem[]
}

export interface ExamItem {
  course: string
  time: string
  location: string
  seat?: string
}

export interface ExamsData {
  term?: string
  items: ExamItem[]
}

export interface AcademicResponse<T> {
  ok: boolean
  data?: T
  error?: WireError
}

export interface ScheduleQuery {
  term?: AcademicTerm
  day?: 'today' | 'tomorrow' | 'this_week' | 'next_week'
  weekday?: number
  week?: number
}

export interface GradesQuery {
  term?: AcademicTerm
}

export interface TimetableImportRequest {
  format: 'ics' | 'csv'
  content: string
  termStartDate?: string
}

export interface TimetableImportResult {
  ok: boolean
  imported?: number
  skipped?: number
  warnings?: string[]
  error?: WireError
}

export type CommunityPostType = 'study' | 'sport' | 'team' | 'activity' | 'help'
export type ContactPolicy = 'on_accept' | 'public'
export type CommunityPostStatus = 'pending_review' | 'published' | 'rejected' | 'removed' | 'closed'
export type ApplicationStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'removed'
export type ReportTargetType = 'post' | 'user' | 'application'
export type ReportReason = 'spam' | 'abuse' | 'fraud' | 'privacy' | 'inappropriate' | 'other'
export type CommunityTimeFilter = 'all' | 'today' | 'this_week'

export interface CommunityAuthor {
  id: string
  nickname: string
  college?: string
}

export interface CommunityPost {
  id: string
  schoolId: string
  author: CommunityAuthor
  type: CommunityPostType
  title: string
  body: string
  tags: string[]
  startsAt: string
  location: string
  campusId?: string
  capacity: number
  acceptedCount: number
  applicationCount: number
  contactPolicy: ContactPolicy
  contact?: string
  status: CommunityPostStatus
  rejectionReason?: string
  appealStatus?: 'pending' | 'accepted' | 'rejected'
  myApplicationStatus: 'none' | 'pending' | 'accepted' | 'rejected' | 'removed'
  createdAt: string
  updatedAt: string
}

export interface CommunityListQuery {
  type?: CommunityPostType
  q?: string
  time?: CommunityTimeFilter
  campusId?: string
  cursor?: string
  limit?: number
}

export interface CommunityMineQuery {
  status?: CommunityPostStatus
  cursor?: string
  limit?: number
}

export interface CommunityPostInput {
  type: CommunityPostType
  title: string
  body: string
  tags?: string[]
  startsAt: string
  location: string
  campusId?: string
  capacity: number
  contact: string
  contactPolicy?: ContactPolicy
}

export interface CommunityPostUpdateInput extends Partial<CommunityPostInput> {
  id: string
}

export interface CommunityListResult {
  ok: boolean
  items: CommunityPost[]
  nextCursor?: string
  error?: WireError
}

export interface CommunityPostResult {
  ok: boolean
  post?: CommunityPost
  error?: WireError
}

export interface Application {
  id: string
  postId: string
  applicantId: string
  message?: string
  status: ApplicationStatus
  note?: string
  createdAt: string
  decidedAt?: string
}

export interface ApplicationWithApplicant extends Application {
  applicantNickname: string
  applicantCollege?: string
}

export interface ApplicationListResult {
  ok: boolean
  items: ApplicationWithApplicant[]
  nextCursor?: string
  error?: WireError
}

export interface ApplicationResult {
  ok: boolean
  application?: Application
  error?: WireError
}

export interface MyApplication extends Application {
  post: CommunityPost
}

export interface MyApplicationListResult {
  ok: boolean
  items: MyApplication[]
  nextCursor?: string
  error?: WireError
}

export interface CommunityReportItem {
  id: string
  targetType: ReportTargetType
  targetId: string
  reason: ReportReason
  status: 'open' | 'accepted' | 'rejected' | 'closed'
  resolution?: string
  createdAt: string
  decidedAt?: string
}

export interface ReportResult {
  ok: boolean
  report?: CommunityReportItem
  error?: WireError
}

export interface ReportListResult {
  ok: boolean
  items: CommunityReportItem[]
  nextCursor?: string
  error?: WireError
}

export interface CommunityAppeal {
  id: string
  postId: string
  status: 'pending' | 'accepted' | 'rejected'
  reason: string
  postTitle?: string
  postStatus?: string
  note?: string
  createdAt: string
  decidedAt?: string
}

export interface AppealResult {
  ok: boolean
  appeal?: CommunityAppeal
  error?: WireError
}

export interface UserProfile {
  userId: string
  nickname: string
  college?: string
}

export interface UserProfileResult {
  ok: boolean
  profile?: UserProfile
  error?: WireError
}

export interface PublicUserProfile {
  id: string
  nickname: string
  college?: string
}

export interface PublicUserResult {
  ok: boolean
  user?: PublicUserProfile
  error?: WireError
}

export interface OkErrorResult {
  ok: boolean
  error?: WireError
}

export interface NotificationItem {
  id: string
  type: string
  title: string
  body?: string
  read: boolean
  link?: string
  createdAt: string
}

export interface NotificationListResult {
  ok: boolean
  items: NotificationItem[]
  unread: number
  nextCursor?: string
  error?: WireError
}

export interface MarkAllReadResult {
  ok: boolean
  updated?: number
  error?: WireError
}

// ---- P1-D 隐私中心（用途同意 / 数据导出 / 账号删除） ----
export interface ConsentItem {
  id?: string
  purpose: string
  policyVersion: string
  granted: boolean
  grantedAt?: string
  revokedAt?: string
}

export interface PrivacyConsentsResult {
  ok: boolean
  items: ConsentItem[]
  error?: WireError
}

export interface PrivacySetConsentInput {
  purpose: string
  policyVersion: string
  granted: boolean
}

export interface PrivacyConsentResult {
  ok: boolean
  consent?: ConsentItem
  error?: WireError
}

export interface PrivacyExportResult {
  ok: boolean
  filePath?: string
  requestId?: string
  exportedAt?: string
  error?: WireError
}

export interface PrivacyDeleteResult {
  ok: boolean
  requestId?: string
  scheduledAt?: string
  error?: WireError
}

export interface UpdateCheckResult {
  available: boolean
  version?: string
  channel?: 'stable' | 'beta'
  direction?: 'upgrade' | 'rollback'
  downloadUrl?: string
  sha256?: string
  releaseNotes?: string
  publishedAt?: string
}

export interface UpdateDownloadInput {
  downloadUrl: string
  sha256: string
  version: string
}

export interface UpdateDownloadResult {
  ok: boolean
  filePath?: string
  sizeBytes?: number
  error?: WireError
}

export interface UpdateInstallInput {
  filePath: string
}

export interface UpdateInstallResult {
  ok: boolean
  filePath?: string
  error?: WireError
}

/** BYOK 自定义模型设置（API Key 只在主进程加密保存，渲染层只拿掩码状态与保存结果）。 */
export interface ModelSettings {
  enabled: boolean
  baseUrl: string
  model: string
  apiKeySet: boolean
  apiKeyMasked?: string
}

export interface ModelSettingsInput {
  enabled: boolean
  baseUrl: string
  model: string
  /** 留空表示保持已保存的 API Key；传入非空值则替换 */
  apiKey?: string
  /** 清除已保存的 API Key */
  clearApiKey?: boolean
}

export interface ModelSettingsResult {
  ok: boolean
  config?: ModelSettings
  error?: WireError
}

export interface ModelTestInput {
  baseUrl: string
  model: string
  /** 留空时使用已保存的 API Key 进行测试 */
  apiKey?: string
}

export interface ModelTestResult {
  ok: boolean
  message?: string
  models?: string[]
  error?: WireError
}

/** 桌面通知点击后主进程推送给渲染进程的事件负载（campus:notify:open）。 */
export interface NotifyOpenPayload {
  notificationId: string
}

/** 助手对话事件（对齐 packages/contracts/ipc/channels.yaml 的 campus:chat:event） */
export type ChatEventName =
  | 'run.started'
  | 'message.delta'
  | 'tool.call'
  | 'tool.result'
  | 'run.completed'
  | 'run.failed'

export interface ChatCitation {
  docId: string
  docTitle: string
  sourceUrl: string
  page?: number
  snippet?: string
}

export interface ChatToolError {
  kind: string
  message: string
  retryable: boolean
}

export interface ChatEventPayload {
  runId: string
  event: ChatEventName
  data?: Record<string, unknown>
}

export interface ChatSendRequest {
  conversationId: string
  text: string
}

export interface ChatSendResult {
  runId: string
}

export interface ChatCancelResult {
  ok: boolean
}
