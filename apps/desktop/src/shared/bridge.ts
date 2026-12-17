/** preload 通过 contextBridge 暴露的具名 API（不暴露通用 ipcRenderer）。 */

import type {
  AcademicResponse,
  AppInfo,
  AuthStatus,
  CalendarData,
  ChatCancelResult,
  ChatEventPayload,
  ChatSendRequest,
  ChatSendResult,
  CommunityListResult,
  ConnectorBindResult,
  ConnectorStatus,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  ExamsData,
  GradesData,
  GradesQuery,
  LoginRequest,
  LoginResult,
  NotificationListResult,
  OkResult,
  ScheduleData,
  ScheduleQuery,
  SchoolListResult,
  SchoolSelectResult,
  TimetableImportRequest,
  TimetableImportResult,
  UpdateCheckResult
} from './ipc-types'

export interface CampusBuddyBridge {
  versions: {
    electron: string
    chrome: string
    node: string
  }
  app: {
    info: () => Promise<AppInfo>
  }
  auth: {
    status: () => Promise<AuthStatus>
    login: (payload: LoginRequest) => Promise<LoginResult>
    logout: () => Promise<OkResult>
    emailCode: (payload: { email: string; purpose: EmailPurpose }) => Promise<EmailCodeResult>
    emailVerify: (payload: {
      email: string
      code: string
      purpose: EmailPurpose
    }) => Promise<EmailVerifyResult>
  }
  school: {
    list: (payload?: { query?: string }) => Promise<SchoolListResult>
    select: (payload: { schoolSlug: string }) => Promise<SchoolSelectResult>
  }
  connector: {
    status: () => Promise<ConnectorStatus>
    bind: (payload?: { adapterId?: string; switchAccount?: boolean }) => Promise<ConnectorBindResult>
    logout: () => Promise<OkResult>
  }
  academic: {
    calendar: () => Promise<AcademicResponse<CalendarData>>
    schedule: (payload?: ScheduleQuery) => Promise<AcademicResponse<ScheduleData>>
    grades: (payload?: GradesQuery) => Promise<AcademicResponse<GradesData>>
    exams: (payload?: GradesQuery) => Promise<AcademicResponse<ExamsData>>
  }
  timetable: {
    import: (payload: TimetableImportRequest) => Promise<TimetableImportResult>
    clear: () => Promise<OkResult>
  }
  settings: {
    get: (payload: { key: string }) => Promise<{ value?: unknown }>
    set: (payload: { key: string; value: unknown }) => Promise<OkResult>
  }
  shell: {
    openExternal: (payload: { url: string }) => Promise<OkResult>
  }
  update: {
    check: (payload?: { channel?: 'stable' | 'beta' }) => Promise<UpdateCheckResult>
  }
  community: {
    list: (payload?: Record<string, unknown>) => Promise<CommunityListResult>
  }
  notify: {
    list: () => Promise<NotificationListResult>
  }
  chat: {
    send: (payload: ChatSendRequest) => Promise<ChatSendResult>
    cancel: (payload: { runId: string }) => Promise<ChatCancelResult>
    /** 订阅主进程推送的对话事件；返回取消订阅函数 */
    onEvent: (callback: (payload: ChatEventPayload) => void) => () => void
  }
}
