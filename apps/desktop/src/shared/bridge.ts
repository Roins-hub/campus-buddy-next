/** preload 通过 contextBridge 暴露的具名 API（不暴露通用 ipcRenderer）。 */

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
    create: (payload: SchoolCreateInput) => Promise<SchoolCreateResult>
    diagnoseAdapter: (payload: AdapterDiagnosisInput) => Promise<AdapterDiagnosisResult>
    mine: () => Promise<SchoolMineResult>
    getAdapter: (payload: { schoolSlug: string }) => Promise<SchoolAdapterResult>
    updateAdapter: (payload: {
      schoolSlug: string
      adapter: SchoolSelfAdapterConfig
    }) => Promise<SchoolAdapterResult>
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
  /** 运行模式与服务器配置（离线演示 / 真实控制面，保存后需重启应用生效） */
  runtime: {
    get: () => Promise<RuntimeGetResult>
    set: (payload: { mode: RuntimeMode; controlPlaneUrl: string }) => Promise<RuntimeSetResult>
    test: (payload: { controlPlaneUrl: string }) => Promise<RuntimeTestResult>
    relaunch: () => Promise<OkResult>
  }
  shell: {
    openExternal: (payload: { url: string }) => Promise<OkResult>
  }
  /** BYOK 自定义模型设置（API Key 只保存于主进程加密文件，读取只返回掩码状态） */
  model: {
    get: () => Promise<ModelSettingsResult>
    set: (payload: ModelSettingsInput) => Promise<ModelSettingsResult>
    test: (payload: ModelTestInput) => Promise<ModelTestResult>
  }
  update: {
    check: (payload?: { channel?: 'stable' | 'beta' }) => Promise<UpdateCheckResult>
    download: (payload: UpdateDownloadInput) => Promise<UpdateDownloadResult>
    install: (payload: UpdateInstallInput) => Promise<UpdateInstallResult>
  }
  community: {
    list: (payload?: CommunityListQuery) => Promise<CommunityListResult>
    mine: (payload?: CommunityMineQuery) => Promise<CommunityListResult>
    get: (payload: { id: string }) => Promise<CommunityPostResult>
    create: (payload: CommunityPostInput) => Promise<CommunityPostResult>
    update: (payload: CommunityPostUpdateInput) => Promise<CommunityPostResult>
    setContactPolicy: (payload: {
      id: string
      contactPolicy: ContactPolicy
    }) => Promise<CommunityPostResult>
    close: (payload: { id: string }) => Promise<CommunityPostResult>
    appeal: (payload: { id: string; reason: string }) => Promise<AppealResult>
    applications: (payload: {
      postId: string
      status?: ApplicationStatus
      cursor?: string
      limit?: number
    }) => Promise<ApplicationListResult>
    apply: (payload: { postId: string; message: string }) => Promise<ApplicationResult>
    decideApplication: (payload: {
      applicationId: string
      decision: 'accept' | 'reject'
      note?: string
    }) => Promise<ApplicationResult>
    removeApplicant: (payload: {
      postId: string
      applicationId: string
    }) => Promise<OkErrorResult>
    myApplications: (payload?: {
      cursor?: string
      limit?: number
    }) => Promise<MyApplicationListResult>
    report: (payload: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }) => Promise<ReportResult>
    myReports: (payload?: { cursor?: string; limit?: number }) => Promise<ReportListResult>
    getProfile: () => Promise<UserProfileResult>
    updateProfile: (payload: {
      nickname?: string
      college?: string
    }) => Promise<UserProfileResult>
    getUser: (payload: { userId: string }) => Promise<PublicUserResult>
  }
  notify: {
    list: (payload?: {
      unreadOnly?: boolean
      cursor?: string
      limit?: number
    }) => Promise<NotificationListResult>
    markRead: (payload: { id: string }) => Promise<OkErrorResult>
    markAllRead: () => Promise<MarkAllReadResult>
    /** 订阅主进程桌面通知点击事件；返回取消订阅函数 */
    onOpen: (callback: (payload: NotifyOpenPayload) => void) => () => void
  }
  chat: {
    send: (payload: ChatSendRequest) => Promise<ChatSendResult>
    cancel: (payload: { runId: string }) => Promise<ChatCancelResult>
    /** 订阅主进程推送的对话事件；返回取消订阅函数 */
    onEvent: (callback: (payload: ChatEventPayload) => void) => () => void
  }
  privacy: {
    consents: () => Promise<PrivacyConsentsResult>
    setConsent: (payload: PrivacySetConsentInput) => Promise<PrivacyConsentResult>
    export: () => Promise<PrivacyExportResult>
    delete: (payload: { confirm: true }) => Promise<PrivacyDeleteResult>
  }
}
