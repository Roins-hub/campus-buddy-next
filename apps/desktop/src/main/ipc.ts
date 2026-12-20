/** 主进程 IPC 处理器：全部通道先做 senderFrame 校验与 zod 入参校验，再执行业务逻辑。 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describeError } from '../shared/errors'
import { isoDateOf } from '../shared/format'
import { validateRequest, type IpcChannel } from '../shared/ipc-schemas'
import type {
  AcademicResponse,
  AdapterDiagnosisInput,
  AdapterDiagnosisReport,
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
  SchoolAdapterInfo,
  SchoolAdapterResult,
  SchoolCalendarConfig,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolItem,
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
  UserProfileResult,
  WireError
} from '../shared/ipc-types'
import {
  PRIVACY_SUMMARY_PURPOSE,
  PRIVACY_SUMMARY_VERSION
} from '../shared/privacy'
import type {
  ChatBackend,
  ConnectorBackend,
  ControlPlaneBackend,
  MaybePromise
} from './backend/types'
import {
  applyCalendarToSchedule,
  computeCalendarData,
  scheduleWeekOverride
} from './calendar'
import { SETTINGS_WHITELIST, type JsonStore, type SettingsState } from './state/store'
import { verifyUpdateResponse } from './update'
import { DEFAULT_UPDATE_PUBLIC_KEY } from './update-public-key'
import type { TimetableService } from './timetable/service'
import type { ModelConfigService } from './model-config'
import type { RuntimeConfigService } from './runtime-config'

export interface DesktopServices {
  info: () => AppInfo
  controlPlane: ControlPlaneBackend
  connector: ConnectorBackend
  chat: ChatBackend
  timetable: TimetableService
  settingsStore: JsonStore<SettingsState>
  /** 隐私导出文件保存目录（userData/exports） */
  exportsDirectory: string
  getSelectedSchoolSlug: () => string | undefined
  setSelectedSchoolSlug: (slug: string) => MaybePromise<void>
  getSelectedSchool: () => MaybePromise<SchoolItem | undefined>
  /** P1-G 真实模式：按当前所选学校写入/刷新连接器 profile 并重启子进程（mock 模式可省略） */
  prepareConnector?: () => MaybePromise<void>
  /** P1-H：用独立临时连接器按给定 profile 做只读诊断（不打断当前学校绑定会话） */
  runAdapterDiagnosis?: (
    profile: Record<string, unknown>,
    slug?: string
  ) => MaybePromise<AdapterDiagnosisResult>
  /** P1-I：下载更新安装包到 userData/updates 并校验 sha256 */
  downloadUpdate?: (input: UpdateDownloadInput) => Promise<UpdateDownloadResult>
  /** P1-I：启动已校验的本机更新安装包 */
  installUpdate?: (input: UpdateInstallInput) => Promise<UpdateInstallResult>
  /** BYOK：自定义模型设置（API Key 经系统安全存储加密保存；真实模式由本地 agent-runtime 直连） */
  modelConfig?: ModelConfigService
  /** 运行模式与服务器配置（离线演示 / 真实控制面） */
  runtimeConfig?: RuntimeConfigService
}

export interface IpcDeps {
  openExternal: (url: string) => Promise<void>
  isAllowedExternalUrl: (url: string) => boolean
  /** 把助手事件推送给渲染进程（campus:chat:event） */
  emitChatEvent: (payload: ChatEventPayload) => void
  /** 保存运行模式后重启应用（campus:runtime:relaunch） */
  relaunchApp?: () => void
}

export type InvokeHandler = (payload: unknown) => Promise<unknown>

function errorResult<T>(kind: string): T {
  return {
    ok: false,
    error: { kind, message: describeError({ kind }), retryable: false }
  } as unknown as T
}

function wireErrorOf(kind: string): WireError {
  return { kind, message: describeError({ kind }), retryable: false }
}

/** 解析当前所选学校上下文：真实学校用控制面 UUID，mock 学校无 id 时用 slug 占位。 */
async function resolveScopedSchoolId(services: DesktopServices): Promise<string | undefined> {
  const school = await services.getSelectedSchool()
  if (!school) return undefined
  return school.id ?? `slug:${school.slug}`
}

/** 读取控制面校历配置（real 模式；未配置/404/异常返回 undefined 由调用方回退连接器）。 */
async function loadSchoolCalendar(
  controlPlane: ControlPlaneBackend,
  school: SchoolItem
): Promise<SchoolCalendarConfig | undefined> {
  if (!controlPlane.getSchoolCalendar) return undefined
  try {
    return await controlPlane.getSchoolCalendar(school.slug)
  } catch {
    return undefined
  }
}

/** 09-A1 门禁：是否已同意当前版本的隐私摘要（未同意不允许绑定校园账号）。 */
async function hasPrivacySummaryConsent(controlPlane: ControlPlaneBackend): Promise<boolean> {
  if (!controlPlane.privacyConsents) return true
  try {
    const result = await controlPlane.privacyConsents()
    if (!result.ok) return false
    return result.items.some(
      (item) =>
        item.purpose === PRIVACY_SUMMARY_PURPOSE &&
        item.policyVersion === PRIVACY_SUMMARY_VERSION &&
        item.granted
    )
  } catch {
    return false
  }
}

/** 退出校园绑定：先清本地连接器，再尽力删除控制面上的该学校绑定记录；同时清空助手会话。 */
async function logoutCampus(
  services: DesktopServices,
  school: SchoolItem | undefined
): Promise<void> {
  await services.connector.logout()
  await services.chat.reset?.()
  if (school?.id && services.controlPlane.deleteBindingsForSchool) {
    try {
      await services.controlPlane.deleteBindingsForSchool(school.id)
    } catch {
      // 本地已解绑；云端清理失败不阻塞
    }
  }
}

export function createIpcHandlers(
  services: DesktopServices,
  deps: IpcDeps
): Record<IpcChannel, InvokeHandler> {
  const { controlPlane, connector, timetable } = services

  const prepareConnector = async (): Promise<void> => {
    try {
      await services.prepareConnector?.()
    } catch {
      // 连接器按校配置失败不阻塞 IPC；后续调用以 NOT_CONFIGURED 兜底并退回手工导入
    }
  }

  return {
    'campus:app:info': async () => services.info(),

    'campus:auth:status': async (): Promise<AuthStatus> =>
      await controlPlane.status(services.getSelectedSchoolSlug()),

    'campus:auth:login': async (payload): Promise<LoginResult> => {
      const result = await controlPlane.login(payload as LoginRequest)
      if (result.ok) await services.chat.reset?.()
      return result
    },

    'campus:auth:logout': async (): Promise<OkResult> => {
      const school = await services.getSelectedSchool()
      await logoutCampus(services, school)
      return await controlPlane.logout()
    },

    'campus:auth:emailCode': async (payload): Promise<EmailCodeResult> => {
      const { email, purpose } = payload as { email: string; purpose: EmailPurpose }
      return await controlPlane.requestEmailCode(email, purpose)
    },

    'campus:auth:emailVerify': async (payload): Promise<EmailVerifyResult> => {
      const { email, code, purpose } = payload as {
        email: string
        code: string
        purpose: EmailPurpose
      }
      return await controlPlane.verifyEmail(email, code, purpose)
    },

    'campus:school:list': async (payload): Promise<SchoolListResult> => {
      const query = (payload as { query?: string }).query
      return { items: await controlPlane.listSchools(query) }
    },

    'campus:school:create': async (payload): Promise<SchoolCreateResult> => {
      if (!controlPlane.createSchool) {
        return errorResult<SchoolCreateResult>('UNSUPPORTED_CAPABILITY')
      }
      return await controlPlane.createSchool(payload as SchoolCreateInput)
    },

    'campus:school:mine': async (): Promise<SchoolMineResult> => {
      if (!controlPlane.listMySchools) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.listMySchools()
    },

    'campus:school:getAdapter': async (payload): Promise<SchoolAdapterResult> => {
      if (!controlPlane.getSchoolAdapterResult) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.getSchoolAdapterResult(
        (payload as { schoolSlug: string }).schoolSlug
      )
    },

    'campus:school:updateAdapter': async (payload): Promise<SchoolAdapterResult> => {
      if (!controlPlane.updateSchoolAdapter) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { schoolSlug, adapter } = payload as {
        schoolSlug: string
        adapter: SchoolSelfAdapterConfig
      }
      return await controlPlane.updateSchoolAdapter(schoolSlug, adapter)
    },

    'campus:school:diagnoseAdapter': async (payload): Promise<AdapterDiagnosisResult> => {
      const input = payload as AdapterDiagnosisInput
      if (!services.runAdapterDiagnosis) {
        return errorResult<AdapterDiagnosisResult>('UNSUPPORTED_CAPABILITY')
      }
      let adapter: SchoolAdapterInfo | undefined
      let slug: string | undefined
      if (input.adapter) {
        if (!controlPlane.previewSchoolAdapter) {
          return errorResult<AdapterDiagnosisResult>('UNSUPPORTED_CAPABILITY')
        }
        const preview = await controlPlane.previewSchoolAdapter({
          adapter: input.adapter,
          name: input.name,
          shortName: input.shortName
        })
        if (!preview.ok || !preview.adapter) {
          return { ok: false, error: preview.error ?? wireErrorOf('INTERNAL') }
        }
        adapter = preview.adapter
      } else if (input.schoolSlug) {
        if (!controlPlane.getSchoolAdapter) {
          return errorResult<AdapterDiagnosisResult>('UNSUPPORTED_CAPABILITY')
        }
        slug = input.schoolSlug
        adapter = await controlPlane.getSchoolAdapter(slug)
        if (!adapter) return { ok: false, error: wireErrorOf('NOT_FOUND') }
        if (!adapter.available) {
          return {
            ok: true,
            report: {
              overall: 'fail',
              capabilities: [...adapter.capabilities],
              checks: [
                {
                  id: 'profile',
                  label: 'profile 配置',
                  status: 'fail',
                  message:
                    '该校尚未配置自助适配器，当前可使用 ICS/CSV 手工导入课表与知识库/助手'
                }
              ]
            }
          }
        }
      } else {
        return { ok: false, error: wireErrorOf('BAD_REQUEST') }
      }
      if (!adapter.profile) return { ok: false, error: wireErrorOf('INTERNAL') }
      let diagnosis: AdapterDiagnosisResult
      try {
        diagnosis = await services.runAdapterDiagnosis(adapter.profile, slug)
      } catch {
        return errorResult<AdapterDiagnosisResult>('UPSTREAM_DOWN')
      }
      if (!diagnosis.ok || !diagnosis.report) return diagnosis
      const report: AdapterDiagnosisReport = {
        ...diagnosis.report,
        capabilities: [...adapter.capabilities],
        ...(adapter.profileVersion ? { profileVersion: adapter.profileVersion } : {})
      }
      const allowlist = adapter.profile.egressAllowlist
      if (Array.isArray(allowlist)) {
        const hosts = allowlist.filter((item): item is string => typeof item === 'string')
        if (hosts.length > 0) report.hosts = hosts
      }
      return { ok: true, report }
    },

    'campus:school:select': async (payload): Promise<SchoolSelectResult> => {
      const { schoolSlug } = payload as { schoolSlug: string }
      const result = await controlPlane.selectSchool(schoolSlug)
      if (!result.ok) return result
      const previous = services.getSelectedSchoolSlug()
      if (previous && previous !== schoolSlug) {
        // 切换学校：清空上一所学校的身份缓存与绑定状态，并尽力删除云端绑定
        const previousSchool = await services.getSelectedSchool()
        await logoutCampus(services, previousSchool)
      }
      await services.setSelectedSchoolSlug(schoolSlug)
      // P1-G：按新学校刷新连接器 profile，必要时重启子进程
      await prepareConnector()
      return result
    },

    'campus:connector:status': async (): Promise<ConnectorStatus> => {
      const school = await services.getSelectedSchool()
      if (!school) return { bound: false, capabilities: [] }
      await prepareConnector()
      return await connector.getStatus([...school.capabilities])
    },

    'campus:connector:bind': async (payload): Promise<ConnectorBindResult> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult<ConnectorBindResult>('NOT_CONFIGURED')
      await prepareConnector()
      if (!(await hasPrivacySummaryConsent(controlPlane))) {
        return {
          ok: false,
          error: {
            kind: 'CONSENT_REQUIRED',
            message: describeError({ kind: 'CONSENT_REQUIRED' }),
            retryable: false
          }
        }
      }
      const { switchAccount } = payload as { switchAccount?: boolean }
      const result = await connector.bind({ switchAccount: switchAccount === true })
      if (result.ok) await services.chat.reset?.()
      if (
        result.ok &&
        result.maskedAccount &&
        result.subjectRef &&
        school.id &&
        controlPlane.attestBinding
      ) {
        // 本地绑定成功：向控制面上传绑定证明（只包含随机 subjectRef 与掩码账号）
        const attest = await controlPlane.attestBinding({
          schoolId: school.id,
          adapterId: `${school.slug}-jwglxt_v9`,
          subjectRef: result.subjectRef,
          maskedSubject: result.maskedAccount
        })
        if (!attest.ok) {
          return {
            ok: false,
            error: attest.error ?? {
              kind: 'UPSTREAM_DOWN',
              message: describeError({ kind: 'UPSTREAM_DOWN' }),
              retryable: true
            }
          }
        }
      }
      return result
    },

    'campus:connector:logout': async (): Promise<OkResult> => {
      const school = await services.getSelectedSchool()
      await logoutCampus(services, school)
      return { ok: true }
    },

    'campus:academic:calendar': async (): Promise<AcademicResponse<CalendarData>> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult('NOT_CONFIGURED')
      // P1-E1（10-A2）：real 模式优先使用控制面校历；未配置/404 回退连接器校历
      const calendar = await loadSchoolCalendar(controlPlane, school)
      if (calendar) {
        return { ok: true, data: computeCalendarData(calendar, isoDateOf(new Date())) }
      }
      await prepareConnector()
      return await connector.calendar()
    },

    'campus:academic:schedule': async (payload): Promise<AcademicResponse<ScheduleData>> => {
      const slug = services.getSelectedSchoolSlug()
      const school = slug ? await services.getSelectedSchool() : undefined
      if (!slug || !school) return errorResult('NOT_CONFIGURED')
      const query = payload as ScheduleQuery
      await prepareConnector()
      const status = await connector.getStatus([...school.capabilities])
      if (status.bound) {
        // 控制面校历优先：传给连接器 week 并覆盖响应的 term/teachingWeek
        const calendar = await loadSchoolCalendar(controlPlane, school)
        const override = calendar
          ? scheduleWeekOverride(calendar, query, isoDateOf(new Date()))
          : undefined
        if (override) {
          const response = await connector.schedule({ ...query, week: override.week })
          if (response.ok && response.data) {
            return { ok: true, data: applyCalendarToSchedule(response.data, override) }
          }
          return response
        }
        return await connector.schedule(query)
      }
      // 手工导入课表仍按导入时指定的学期起始周计算
      const imported = timetable.scheduleFromImport(slug, query)
      if (imported) return { ok: true, data: imported }
      return errorResult('AUTH_REQUIRED')
    },

    'campus:academic:grades': async (payload): Promise<AcademicResponse<GradesData>> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult('NOT_CONFIGURED')
      await prepareConnector()
      return await connector.grades(payload as GradesQuery)
    },

    'campus:academic:exams': async (payload): Promise<AcademicResponse<ExamsData>> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult('NOT_CONFIGURED')
      await prepareConnector()
      return await connector.exams(payload as GradesQuery)
    },

    'campus:timetable:import': async (payload): Promise<TimetableImportResult> => {
      const slug = services.getSelectedSchoolSlug()
      const school = slug ? await services.getSelectedSchool() : undefined
      if (!slug || !school) return errorResult('NOT_CONFIGURED')
      return timetable.import(slug, payload as TimetableImportRequest)
    },

    'campus:timetable:clear': async (): Promise<OkResult> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug) return { ok: false }
      return timetable.clear(slug)
    },

    'campus:chat:send': async (payload): Promise<ChatSendResult> => {
      const { conversationId, text } = payload as { conversationId: string; text: string }
      return await services.chat.send({ conversationId, text }, deps.emitChatEvent)
    },

    'campus:chat:cancel': async (payload): Promise<ChatCancelResult> => {
      const { runId } = payload as { runId: string }
      return await services.chat.cancel(runId)
    },

    'campus:settings:get': async (payload): Promise<{ value?: unknown }> => {
      const { key } = payload as { key: string }
      if (!SETTINGS_WHITELIST.has(key)) return {}
      const values = services.settingsStore.read().values
      return values[key] === undefined ? {} : { value: values[key] }
    },

    'campus:settings:set': async (payload): Promise<OkResult> => {
      const { key, value } = payload as { key: string; value: unknown }
      if (!SETTINGS_WHITELIST.has(key)) return { ok: false }
      const values = { ...services.settingsStore.read().values, [key]: value }
      services.settingsStore.write({ values })
      return { ok: true }
    },

    'campus:runtime:get': async (): Promise<RuntimeGetResult> => {
      const service = services.runtimeConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      return { ok: true, info: service.get() }
    },

    'campus:runtime:set': async (payload): Promise<RuntimeSetResult> => {
      const service = services.runtimeConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      const { mode, controlPlaneUrl } = payload as { mode: RuntimeMode; controlPlaneUrl: string }
      return service.set({ mode, controlPlaneUrl })
    },

    'campus:runtime:test': async (payload): Promise<RuntimeTestResult> => {
      const service = services.runtimeConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      try {
        return await service.test((payload as { controlPlaneUrl: string }).controlPlaneUrl)
      } catch {
        return { ok: false, error: wireErrorOf('INTERNAL') }
      }
    },

    'campus:runtime:relaunch': async (): Promise<OkResult> => {
      deps.relaunchApp?.()
      return { ok: true }
    },

    'campus:shell:openExternal': async (payload): Promise<OkResult> => {
      const { url } = payload as { url: string }
      if (!deps.isAllowedExternalUrl(url)) return { ok: false }
      await deps.openExternal(url)
      return { ok: true }
    },

    'campus:model:get': async (): Promise<ModelSettingsResult> => {
      const service = services.modelConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      return { ok: true, config: service.get() }
    },

    'campus:model:set': async (payload): Promise<ModelSettingsResult> => {
      const service = services.modelConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      return service.set(payload as ModelSettingsInput)
    },

    'campus:model:test': async (payload): Promise<ModelTestResult> => {
      const service = services.modelConfig
      if (!service) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      try {
        return await service.test(payload as ModelTestInput)
      } catch {
        return { ok: false, error: wireErrorOf('INTERNAL') }
      }
    },

    'campus:update:check': async (payload): Promise<UpdateCheckResult> => {
      if (!controlPlane.checkDesktopUpdate) return { available: false }
      const info = services.info()
      const requested = (payload as { channel?: 'stable' | 'beta' }).channel
      const envChannel = process.env.CAMPUS_DESKTOP_UPDATE_CHANNEL === 'beta' ? 'beta' : 'stable'
      const channel = requested ?? envChannel
      try {
        const response = await controlPlane.checkDesktopUpdate({
          platform: info.platform,
          arch: info.arch,
          channel,
          currentVersion: info.version
        })
        return verifyUpdateResponse(
          response,
          process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY || DEFAULT_UPDATE_PUBLIC_KEY,
          {
          platform: info.platform,
          arch: info.arch,
          channel,
          currentVersion: info.version
        })
      } catch {
        return { available: false }
      }
    },

    'campus:update:download': async (payload): Promise<UpdateDownloadResult> => {
      if (!services.downloadUpdate) {
        return errorResult<UpdateDownloadResult>('UNSUPPORTED_CAPABILITY')
      }
      try {
        return await services.downloadUpdate(payload as UpdateDownloadInput)
      } catch {
        return errorResult<UpdateDownloadResult>('INTERNAL')
      }
    },

    'campus:update:install': async (payload): Promise<UpdateInstallResult> => {
      if (!services.installUpdate) {
        return errorResult<UpdateInstallResult>('UNSUPPORTED_CAPABILITY')
      }
      try {
        return await services.installUpdate(payload as UpdateInstallInput)
      } catch {
        return errorResult<UpdateInstallResult>('INTERNAL')
      }
    },

    'campus:community:list': async (payload): Promise<CommunityListResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, items: [], error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityList) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityList(schoolId, payload as CommunityListQuery)
    },

    'campus:community:mine': async (payload): Promise<CommunityListResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, items: [], error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityMine) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityMine(schoolId, payload as CommunityMineQuery)
    },

    'campus:community:get': async (payload): Promise<CommunityPostResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityGet) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      return await controlPlane.communityGet(schoolId, (payload as { id: string }).id)
    },

    'campus:community:create': async (payload): Promise<CommunityPostResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityCreate) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityCreate(schoolId, payload as CommunityPostInput)
    },

    'campus:community:update': async (payload): Promise<CommunityPostResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityUpdate) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityUpdate(schoolId, payload as CommunityPostUpdateInput)
    },

    'campus:community:setContactPolicy': async (payload): Promise<CommunityPostResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communitySetContactPolicy) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { id, contactPolicy } = payload as { id: string; contactPolicy: ContactPolicy }
      return await controlPlane.communitySetContactPolicy(schoolId, id, contactPolicy)
    },

    'campus:community:close': async (payload): Promise<CommunityPostResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityClose) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityClose(schoolId, (payload as { id: string }).id)
    },

    'campus:community:appeal': async (payload): Promise<AppealResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityAppeal) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { id, reason } = payload as { id: string; reason: string }
      return await controlPlane.communityAppeal(schoolId, id, reason)
    },

    'campus:community:applications': async (payload): Promise<ApplicationListResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, items: [], error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityApplications) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { postId, ...query } = payload as {
        postId: string
        status?: ApplicationStatus
        cursor?: string
        limit?: number
      }
      return await controlPlane.communityApplications(schoolId, postId, query)
    },

    'campus:community:apply': async (payload): Promise<ApplicationResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityApply) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { postId, message } = payload as { postId: string; message: string }
      return await controlPlane.communityApply(schoolId, postId, message)
    },

    'campus:community:decideApplication': async (payload): Promise<ApplicationResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityDecideApplication) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { applicationId, decision, note } = payload as {
        applicationId: string
        decision: 'accept' | 'reject'
        note?: string
      }
      return await controlPlane.communityDecideApplication(
        schoolId,
        applicationId,
        decision,
        note
      )
    },

    'campus:community:removeApplicant': async (payload): Promise<OkErrorResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityRemoveApplicant) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      const { postId, applicationId } = payload as { postId: string; applicationId: string }
      return await controlPlane.communityRemoveApplicant(schoolId, postId, applicationId)
    },

    'campus:community:myApplications': async (payload): Promise<MyApplicationListResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, items: [], error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityMyApplications) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityMyApplications(
        schoolId,
        payload as { cursor?: string; limit?: number }
      )
    },

    'campus:community:report': async (payload): Promise<ReportResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityReport) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityReport(
        schoolId,
        payload as {
          targetType: ReportTargetType
          targetId: string
          reason: ReportReason
          detail?: string
        }
      )
    },

    'campus:community:myReports': async (payload): Promise<ReportListResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, items: [], error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityMyReports) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityMyReports(
        schoolId,
        payload as { cursor?: string; limit?: number }
      )
    },

    'campus:community:getProfile': async (): Promise<UserProfileResult> => {
      if (!controlPlane.communityGetProfile) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityGetProfile()
    },

    'campus:community:updateProfile': async (payload): Promise<UserProfileResult> => {
      if (!controlPlane.communityUpdateProfile) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityUpdateProfile(
        payload as { nickname?: string; college?: string }
      )
    },

    'campus:community:getUser': async (payload): Promise<PublicUserResult> => {
      const schoolId = await resolveScopedSchoolId(services)
      if (!schoolId) return { ok: false, error: wireErrorOf('NOT_CONFIGURED') }
      if (!controlPlane.communityGetUser) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.communityGetUser(schoolId, (payload as { userId: string }).userId)
    },

    'campus:notify:list': async (payload): Promise<NotificationListResult> => {
      if (!controlPlane.notifyList) {
        return { ok: false, items: [], unread: 0, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.notifyList(
        payload as { unreadOnly?: boolean; cursor?: string; limit?: number }
      )
    },

    'campus:notify:markRead': async (payload): Promise<OkErrorResult> => {
      if (!controlPlane.notifyMarkRead) return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      return await controlPlane.notifyMarkRead((payload as { id: string }).id)
    },

    'campus:notify:markAllRead': async (): Promise<MarkAllReadResult> => {
      if (!controlPlane.notifyMarkAllRead) {
        return { ok: false, error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.notifyMarkAllRead()
    },

    // ---- P1-D 隐私中心 ----
    'campus:privacy:consents': async (): Promise<PrivacyConsentsResult> => {
      if (!controlPlane.privacyConsents) {
        return { ok: false, items: [], error: wireErrorOf('UNSUPPORTED_CAPABILITY') }
      }
      return await controlPlane.privacyConsents()
    },

    'campus:privacy:setConsent': async (payload): Promise<PrivacyConsentResult> => {
      if (!controlPlane.privacySetConsent) {
        return errorResult<PrivacyConsentResult>('UNSUPPORTED_CAPABILITY')
      }
      return await controlPlane.privacySetConsent(payload as PrivacySetConsentInput)
    },

    'campus:privacy:export': async (): Promise<PrivacyExportResult> => {
      if (!controlPlane.privacyExport) return errorResult<PrivacyExportResult>('UNSUPPORTED_CAPABILITY')
      try {
        const result = await controlPlane.privacyExport()
        if (!result.ok || !result.payload) {
          return {
            ok: false,
            error: result.error ?? wireErrorOf('INTERNAL')
          }
        }
        const { requestId, exportedAt, content } = result.payload
        const safeId = /^[A-Za-z0-9-]{8,64}$/.test(requestId) ? requestId : randomUUID()
        mkdirSync(services.exportsDirectory, { recursive: true })
        const filePath = join(services.exportsDirectory, `privacy-export-${safeId}.json`)
        writeFileSync(filePath, content, 'utf8')
        return { ok: true, filePath, requestId, exportedAt }
      } catch {
        return errorResult<PrivacyExportResult>('INTERNAL')
      }
    },

    'campus:privacy:delete': async (): Promise<PrivacyDeleteResult> => {
      if (!controlPlane.privacyDelete) return errorResult<PrivacyDeleteResult>('UNSUPPORTED_CAPABILITY')
      const result = await controlPlane.privacyDelete('用户主动申请注销')
      if (!result.ok) return result
      // 云端注销成功后立即清除本机数据：连接器会话、助手记录、课表缓存、设置、控制面会话/绑定
      const school = await services.getSelectedSchool()
      await logoutCampus(services, school)
      const slug = services.getSelectedSchoolSlug()
      if (slug) timetable.clear(slug)
      services.settingsStore.write({ values: {} })
      await controlPlane.resetAfterDelete?.()
      return result
    }
  }
}

export interface IpcMainLike {
  handle: (channel: string, listener: (event: unknown, payload: unknown) => unknown) => void
}

/** 仅信任主窗口主 frame 发来的 IPC 请求。 */
export function isTrustedSender(event: unknown, mainFrame: unknown): boolean {
  if (!event || typeof event !== 'object' || !mainFrame) return false
  return (event as { senderFrame?: unknown }).senderFrame === mainFrame
}

export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: Record<string, InvokeHandler>,
  isTrusted: (event: unknown) => boolean,
  onError?: (channel: string, error: unknown) => void
): void {
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, payload) => {
      if (!isTrusted(event)) {
        throw new Error('IPC 请求来源不被允许')
      }
      let parsed: unknown
      try {
        parsed = validateRequest(channel as IpcChannel, payload)
      } catch {
        throw new Error('IPC 请求参数校验失败')
      }
      try {
        return await handler(parsed)
      } catch (error) {
        onError?.(channel, error)
        throw new Error(describeError({ kind: 'INTERNAL' }))
      }
    })
  }
}
