import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

import type { CampusBuddyBridge } from '../shared/bridge'
import type {
  AcademicResponse,
  AdapterDiagnosisInput,
  AdapterDiagnosisResult,
  AppealResult,
  ApplicationListResult,
  ApplicationResult,
  ApplicationStatus,
  AppInfo,
  AuthStatus,
  CalendarData,
  ChatCancelResult,
  ChatEventPayload,
  ChatSendRequest,
  ChatSendResult,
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
  ModelSettingsInput,
  ModelSettingsResult,
  ModelTestInput,
  ModelTestResult,
  MyApplicationListResult,
  NotificationListResult,
  NotifyOpenPayload,
  OkErrorResult,
  OkResult,
  PrivacyConsentResult,
  PrivacyConsentsResult,
  PrivacyDeleteResult,
  PrivacyExportResult,
  PrivacySetConsentInput,
  PublicUserResult,
  ReportListResult,
  ReportReason,
  ReportResult,
  ReportTargetType,
  RuntimeGetResult,
  RuntimeMode,
  RuntimeSetResult,
  RuntimeTestResult,
  ScheduleData,
  ScheduleQuery,
  SchoolAdapterResult,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolListResult,
  SchoolMineResult,
  SchoolSelectResult,
  SchoolSelfAdapterConfig,
  TimetableImportRequest,
  TimetableImportResult,
  UpdateCheckResult,
  UpdateDownloadInput,
  UpdateDownloadResult,
  UpdateInstallInput,
  UpdateInstallResult,
  UserProfileResult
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
      invoke<SchoolSelectResult>('campus:school:select', payload),
    create: (payload: SchoolCreateInput) =>
      invoke<SchoolCreateResult>('campus:school:create', payload),
    diagnoseAdapter: (payload: AdapterDiagnosisInput) =>
      invoke<AdapterDiagnosisResult>('campus:school:diagnoseAdapter', payload),
    mine: () => invoke<SchoolMineResult>('campus:school:mine'),
    getAdapter: (payload: { schoolSlug: string }) =>
      invoke<SchoolAdapterResult>('campus:school:getAdapter', payload),
    updateAdapter: (payload: { schoolSlug: string; adapter: SchoolSelfAdapterConfig }) =>
      invoke<SchoolAdapterResult>('campus:school:updateAdapter', payload)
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
  runtime: {
    get: () => invoke<RuntimeGetResult>('campus:runtime:get'),
    set: (payload: { mode: RuntimeMode; controlPlaneUrl: string }) =>
      invoke<RuntimeSetResult>('campus:runtime:set', payload),
    test: (payload: { controlPlaneUrl: string }) =>
      invoke<RuntimeTestResult>('campus:runtime:test', payload),
    relaunch: () => invoke<OkResult>('campus:runtime:relaunch')
  },
  shell: {
    openExternal: (payload: { url: string }) =>
      invoke<OkResult>('campus:shell:openExternal', payload)
  },
  model: {
    get: () => invoke<ModelSettingsResult>('campus:model:get'),
    set: (payload: ModelSettingsInput) => invoke<ModelSettingsResult>('campus:model:set', payload),
    test: (payload: ModelTestInput) => invoke<ModelTestResult>('campus:model:test', payload)
  },
  update: {
    check: (payload?: { channel?: 'stable' | 'beta' }) =>
      invoke<UpdateCheckResult>('campus:update:check', payload),
    download: (payload: UpdateDownloadInput) =>
      invoke<UpdateDownloadResult>('campus:update:download', payload),
    install: (payload: UpdateInstallInput) =>
      invoke<UpdateInstallResult>('campus:update:install', payload)
  },
  community: {
    list: (payload?: CommunityListQuery) =>
      invoke<CommunityListResult>('campus:community:list', payload),
    mine: (payload?: CommunityMineQuery) =>
      invoke<CommunityListResult>('campus:community:mine', payload),
    get: (payload: { id: string }) => invoke<CommunityPostResult>('campus:community:get', payload),
    create: (payload: CommunityPostInput) =>
      invoke<CommunityPostResult>('campus:community:create', payload),
    update: (payload: CommunityPostUpdateInput) =>
      invoke<CommunityPostResult>('campus:community:update', payload),
    setContactPolicy: (payload: { id: string; contactPolicy: ContactPolicy }) =>
      invoke<CommunityPostResult>('campus:community:setContactPolicy', payload),
    close: (payload: { id: string }) =>
      invoke<CommunityPostResult>('campus:community:close', payload),
    appeal: (payload: { id: string; reason: string }) =>
      invoke<AppealResult>('campus:community:appeal', payload),
    applications: (payload: {
      postId: string
      status?: ApplicationStatus
      cursor?: string
      limit?: number
    }) => invoke<ApplicationListResult>('campus:community:applications', payload),
    apply: (payload: { postId: string; message: string }) =>
      invoke<ApplicationResult>('campus:community:apply', payload),
    decideApplication: (payload: {
      applicationId: string
      decision: 'accept' | 'reject'
      note?: string
    }) => invoke<ApplicationResult>('campus:community:decideApplication', payload),
    removeApplicant: (payload: { postId: string; applicationId: string }) =>
      invoke<OkErrorResult>('campus:community:removeApplicant', payload),
    myApplications: (payload?: { cursor?: string; limit?: number }) =>
      invoke<MyApplicationListResult>('campus:community:myApplications', payload),
    report: (payload: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }) => invoke<ReportResult>('campus:community:report', payload),
    myReports: (payload?: { cursor?: string; limit?: number }) =>
      invoke<ReportListResult>('campus:community:myReports', payload),
    getProfile: () => invoke<UserProfileResult>('campus:community:getProfile'),
    updateProfile: (payload: { nickname?: string; college?: string }) =>
      invoke<UserProfileResult>('campus:community:updateProfile', payload),
    getUser: (payload: { userId: string }) =>
      invoke<PublicUserResult>('campus:community:getUser', payload)
  },
  notify: {
    list: (payload?: { unreadOnly?: boolean; cursor?: string; limit?: number }) =>
      invoke<NotificationListResult>('campus:notify:list', payload),
    markRead: (payload: { id: string }) =>
      invoke<OkErrorResult>('campus:notify:markRead', payload),
    markAllRead: () => invoke<MarkAllReadResult>('campus:notify:markAllRead'),
    onOpen: (callback: (payload: NotifyOpenPayload) => void) => {
      const listener = (_event: IpcRendererEvent, payload: NotifyOpenPayload): void => {
        callback(payload)
      }
      ipcRenderer.on('campus:notify:open', listener)
      return () => {
        ipcRenderer.removeListener('campus:notify:open', listener)
      }
    }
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
  },
  privacy: {
    consents: () => invoke<PrivacyConsentsResult>('campus:privacy:consents'),
    setConsent: (payload: PrivacySetConsentInput) =>
      invoke<PrivacyConsentResult>('campus:privacy:setConsent', payload),
    export: () => invoke<PrivacyExportResult>('campus:privacy:export'),
    delete: (payload: { confirm: true }) =>
      invoke<PrivacyDeleteResult>('campus:privacy:delete', payload)
  }
}

contextBridge.exposeInMainWorld('campusBuddy', campusBuddy)

export type CampusBuddyBridgeType = CampusBuddyBridge
