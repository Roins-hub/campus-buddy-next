/** IPC 通道的 TypeScript 类型，字段与 packages/contracts/ipc/channels.yaml 对齐。 */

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

export interface AuthStatus {
  signedIn: boolean
  userId?: string
  schoolId?: string
  emailMasked?: string
}

export type EmailPurpose = 'bind_email' | 'login'
export type LoginProvider = 'phone' | 'email' | 'wechat' | 'qq'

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
  campuses: CampusInfo[]
  capabilities: string[]
  policy: SchoolPolicy
}

export interface SchoolListResult {
  items: SchoolItem[]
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

export interface NotificationListResult {
  items: Array<Record<string, unknown>>
  unread: number
}

export interface CommunityListResult {
  items: Array<Record<string, unknown>>
  nextCursor?: string
}

export interface UpdateCheckResult {
  available: boolean
  version?: string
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
