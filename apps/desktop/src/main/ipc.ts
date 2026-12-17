/** 主进程 IPC 处理器：全部通道先做 senderFrame 校验与 zod 入参校验，再执行业务逻辑。 */

import { describeError } from '../shared/errors'
import { validateRequest, type IpcChannel } from '../shared/ipc-schemas'
import type {
  AcademicResponse,
  AppInfo,
  AuthStatus,
  CalendarData,
  ChatCancelResult,
  ChatEventPayload,
  ChatSendResult,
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
  SchoolListResult,
  SchoolSelectResult,
  TimetableImportRequest,
  TimetableImportResult
} from '../shared/ipc-types'
import type {
  ChatBackend,
  ConnectorBackend,
  ControlPlaneBackend,
  MaybePromise
} from './backend/types'
import { SETTINGS_WHITELIST, type JsonStore, type SettingsState } from './state/store'
import type { TimetableService } from './timetable/service'

export interface DesktopServices {
  info: () => AppInfo
  controlPlane: ControlPlaneBackend
  connector: ConnectorBackend
  chat: ChatBackend
  timetable: TimetableService
  settingsStore: JsonStore<SettingsState>
  getSelectedSchoolSlug: () => string | undefined
  setSelectedSchoolSlug: (slug: string) => MaybePromise<void>
  getSelectedSchool: () => MaybePromise<SchoolItem | undefined>
}

export interface IpcDeps {
  openExternal: (url: string) => Promise<void>
  isAllowedExternalUrl: (url: string) => boolean
  /** 把助手事件推送给渲染进程（campus:chat:event） */
  emitChatEvent: (payload: ChatEventPayload) => void
}

export type InvokeHandler = (payload: unknown) => Promise<unknown>

function errorResult<T>(kind: string): T {
  return {
    ok: false,
    error: { kind, message: describeError({ kind }), retryable: false }
  } as unknown as T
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
      return result
    },

    'campus:connector:status': async (): Promise<ConnectorStatus> => {
      const school = await services.getSelectedSchool()
      if (!school) return { bound: false, capabilities: [] }
      return await connector.getStatus([...school.capabilities])
    },

    'campus:connector:bind': async (payload): Promise<ConnectorBindResult> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult<ConnectorBindResult>('NOT_CONFIGURED')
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
      return await connector.calendar()
    },

    'campus:academic:schedule': async (payload): Promise<AcademicResponse<ScheduleData>> => {
      const slug = services.getSelectedSchoolSlug()
      const school = slug ? await services.getSelectedSchool() : undefined
      if (!slug || !school) return errorResult('NOT_CONFIGURED')
      const query = payload as ScheduleQuery
      const status = await connector.getStatus([...school.capabilities])
      if (status.bound) {
        return await connector.schedule(query)
      }
      const imported = timetable.scheduleFromImport(slug, query)
      if (imported) return { ok: true, data: imported }
      return errorResult('AUTH_REQUIRED')
    },

    'campus:academic:grades': async (payload): Promise<AcademicResponse<GradesData>> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult('NOT_CONFIGURED')
      return await connector.grades(payload as GradesQuery)
    },

    'campus:academic:exams': async (payload): Promise<AcademicResponse<ExamsData>> => {
      const school = await services.getSelectedSchool()
      if (!school) return errorResult('NOT_CONFIGURED')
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

    'campus:shell:openExternal': async (payload): Promise<OkResult> => {
      const { url } = payload as { url: string }
      if (!deps.isAllowedExternalUrl(url)) return { ok: false }
      await deps.openExternal(url)
      return { ok: true }
    },

    'campus:update:check': async () => ({ available: false }),

    'campus:community:list': async () => ({ items: [] }),

    'campus:notify:list': async () => ({ items: [], unread: 0 })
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
