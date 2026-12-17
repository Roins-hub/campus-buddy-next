/** 桌面端后端抽象：mock（M3 离线演示）与 real（M4 控制面 HTTP + Python 连接器 MCP）共用。 */

import type {
  AcademicResponse,
  AuthStatus,
  CalendarData,
  ChatEventPayload,
  ChatSendRequest,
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
  OkResult,
  ScheduleData,
  ScheduleQuery,
  SchoolItem,
  SchoolSelectResult,
  WireError
} from '../../shared/ipc-types'

export type MaybePromise<T> = T | Promise<T>

export interface BindingAttestInput {
  schoolId: string
  adapterId: string
  subjectRef: string
  maskedSubject: string
}

export interface ControlPlaneBackend {
  status(schoolId?: string): MaybePromise<AuthStatus>
  login(request: LoginRequest): MaybePromise<LoginResult>
  logout(): MaybePromise<OkResult>
  requestEmailCode(email: string, purpose: EmailPurpose): MaybePromise<EmailCodeResult>
  verifyEmail(email: string, code: string, purpose: EmailPurpose): MaybePromise<EmailVerifyResult>
  listSchools(query?: string): MaybePromise<SchoolItem[]>
  selectSchool(slug: string): MaybePromise<SchoolSelectResult>
  /** 真实控制面：用设备私钥对 canonical 原文签名 */
  signBindingProof?(payload: string): string
  attestBinding?(input: BindingAttestInput): Promise<{ ok: boolean; error?: WireError }>
  deleteBindingsForSchool?(schoolId: string): Promise<void>
  /** 真实控制面：取得当前设备账号的 access token（仅内存，供本地 agent-runtime 转发） */
  getAccessToken?(): Promise<string>
}

export interface ConnectorBackend {
  getStatus(capabilities: string[]): MaybePromise<ConnectorStatus>
  logout(): MaybePromise<OkResult>
  calendar(): MaybePromise<AcademicResponse<CalendarData>>
  schedule(query: ScheduleQuery): MaybePromise<AcademicResponse<ScheduleData>>
  grades(query?: GradesQuery): MaybePromise<AcademicResponse<GradesData>>
  exams(query?: GradesQuery): MaybePromise<AcademicResponse<ExamsData>>
  bind(options: { switchAccount?: boolean }): MaybePromise<ConnectorBindResult>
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
