/** 桌面端后端抽象：mock（M3 离线演示）与 real（M4 控制面 HTTP + Python 连接器 MCP）共用。 */

import type {
  AcademicResponse,
  AuthStatus,
  CalendarData,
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
