import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type { CampusBuddyBridge } from '../shared/bridge'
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
} from '../shared/ipc-types'

// 只暴露具名方法，不暴露通用 ipcRenderer；所有通道名与 packages/contracts/ipc/channels.yaml 对齐
function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(channel, payload ?? {}) as Promise<T>
}

const campusBuddy: CampusBuddyBridge = {
  versions: {
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? ''
  },
  app: {
    info: () => invoke<AppInfo>('campus:app:info')
  },
  auth: {
    status: () => invoke<AuthStatus>('campus:auth:status'),
    login: (payload: LoginRequest) => invoke<LoginResult>('campus:auth:login', payload),
    logout: () => invoke<OkResult>('campus:auth:logout'),
    emailCode: (payload: { email: string; purpose: EmailPurpose }) =>
      invoke<EmailCodeResult>('campus:auth:emailCode', payload),
    emailVerify: (payload: { email: string; code: string; purpose: EmailPurpose }) =>
      invoke<EmailVerifyResult>('campus:auth:emailVerify', payload)
  },
  school: {
    list: (payload?: { query?: string }) => invoke<SchoolListResult>('campus:school:list', payload),
    select: (payload: { schoolSlug: string }) =>
      invoke<SchoolSelectResult>('campus:school:select', payload)
  },
  connector: {
    status: () => invoke<ConnectorStatus>('campus:connector:status'),
    bind: (payload?: { adapterId?: string; switchAccount?: boolean }) =>
      invoke<ConnectorBindResult>('campus:connector:bind', payload),
    logout: () => invoke<OkResult>('campus:connector:logout')
  },
  academic: {
    calendar: () => invoke<AcademicResponse<CalendarData>>('campus:academic:calendar'),
    schedule: (payload?: ScheduleQuery) =>
      invoke<AcademicResponse<ScheduleData>>('campus:academic:schedule', payload),
    grades: (payload?: GradesQuery) =>
      invoke<AcademicResponse<GradesData>>('campus:academic:grades', payload),
    exams: (payload?: GradesQuery) =>
      invoke<AcademicResponse<ExamsData>>('campus:academic:exams', payload)
  },
  timetable: {
    import: (payload: TimetableImportRequest) =>
      invoke<TimetableImportResult>('campus:timetable:import', payload),
    clear: () => invoke<OkResult>('campus:timetable:clear')
  },
  settings: {
    get: (payload: { key: string }) => invoke<{ value?: unknown }>('campus:settings:get', payload),
    set: (payload: { key: string; value: unknown }) =>
      invoke<OkResult>('campus:settings:set', payload)
  },
  shell: {
    openExternal: (payload: { url: string }) =>
      invoke<OkResult>('campus:shell:openExternal', payload)
  },
  update: {
    check: (payload?: { channel?: 'stable' | 'beta' }) =>
      invoke<UpdateCheckResult>('campus:update:check', payload)
  },
  community: {
    list: (payload?: Record<string, unknown>) =>
      invoke<CommunityListResult>('campus:community:list', payload)
  },
  notify: {
    list: () => invoke<NotificationListResult>('campus:notify:list')
  },
  chat: {
    send: (payload: ChatSendRequest) => invoke<ChatSendResult>('campus:chat:send', payload),
    cancel: (payload: { runId: string }) =>
      invoke<ChatCancelResult>('campus:chat:cancel', payload),
    onEvent: (callback: (payload: ChatEventPayload) => void) => {
      const listener = (_event: IpcRendererEvent, payload: ChatEventPayload): void => {
        callback(payload)
      }
      ipcRenderer.on('campus:chat:event', listener)
      return () => {
        ipcRenderer.removeListener('campus:chat:event', listener)
      }
    }
  }
}

contextBridge.exposeInMainWorld('campusBuddy', campusBuddy)

export type CampusBuddyBridgeType = CampusBuddyBridge
