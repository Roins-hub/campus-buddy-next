/** 主进程 IPC 处理器：全部通道先做 senderFrame 校验与 zod 入参校验，再执行业务逻辑。 */

import { describeError } from '../shared/errors'
import { validateRequest, type IpcChannel } from '../shared/ipc-schemas'
import type {
  AcademicResponse,
  AppInfo,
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
  SchoolListResult,
  SchoolSelectResult,
  TimetableImportRequest,
  TimetableImportResult
} from '../shared/ipc-types'
import type { MockConnector } from './mock/mock-connector'
import type { MockControlPlane } from './mock/mock-control-plane'
import type { SchoolFixture } from './mock/fixture-data'
import { SETTINGS_WHITELIST, type JsonStore, type SettingsState } from './state/store'
import type { TimetableService } from './timetable/service'

export interface DesktopServices {
  info: () => AppInfo
  controlPlane: MockControlPlane
  connector: MockConnector
  timetable: TimetableService
  settingsStore: JsonStore<SettingsState>
  schools: () => SchoolFixture[]
  getSelectedSchoolSlug: () => string | undefined
  setSelectedSchoolSlug: (slug: string) => void
}

export interface IpcDeps {
  openExternal: (url: string) => Promise<void>
  isAllowedExternalUrl: (url: string) => boolean
}

export type InvokeHandler = (payload: unknown) => Promise<unknown>

function errorResult<T>(kind: string): T {
  return {
    ok: false,
    error: { kind, message: describeError({ kind }), retryable: false }
  } as unknown as T
}

function selectSchool(services: DesktopServices, slug: string): SchoolFixture | undefined {
  return services.schools().find((fixture) => fixture.school.slug === slug)
}

function toSchoolItem(fixture: SchoolFixture): SchoolItem {
  return { ...fixture.school, capabilities: [...fixture.capabilities] }
}

export function createIpcHandlers(
  services: DesktopServices,
  deps: IpcDeps
): Record<IpcChannel, InvokeHandler> {
  const { controlPlane, connector, timetable } = services

  return {
    'campus:app:info': async () => services.info(),

    'campus:auth:status': async (): Promise<AuthStatus> =>
      controlPlane.status(services.getSelectedSchoolSlug()),

    'campus:auth:login': async (payload): Promise<LoginResult> =>
      controlPlane.login(payload as LoginRequest),

    'campus:auth:logout': async (): Promise<OkResult> => {
      connector.logout()
      return controlPlane.logout()
    },

    'campus:auth:emailCode': async (payload): Promise<EmailCodeResult> => {
      const { email, purpose } = payload as { email: string; purpose: EmailPurpose }
      return controlPlane.requestEmailCode(email, purpose)
    },

    'campus:auth:emailVerify': async (payload): Promise<EmailVerifyResult> => {
      const { email, code, purpose } = payload as {
        email: string
        code: string
        purpose: EmailPurpose
      }
      return controlPlane.verifyEmail(email, code, purpose)
    },

    'campus:school:list': async (payload): Promise<SchoolListResult> => {
      const query = ((payload as { query?: string }).query ?? '').trim().toLowerCase()
      const fixtures = services.schools()
      const filtered = query
        ? fixtures.filter(({ school }) => {
            const haystack = [school.name, school.shortName, school.slug, school.city ?? '']
            return (
              haystack.some((item) => item.toLowerCase().includes(query)) ||
              (school.domains ?? []).some((domain) => domain.toLowerCase().includes(query))
            )
          })
        : fixtures
      return { items: filtered.map(toSchoolItem) }
    },

    'campus:school:select': async (payload): Promise<SchoolSelectResult> => {
      const { schoolSlug } = payload as { schoolSlug: string }
      const fixture = selectSchool(services, schoolSlug)
      if (!fixture) return errorResult<SchoolSelectResult>('NOT_FOUND')
      const previous = services.getSelectedSchoolSlug()
      if (previous && previous !== schoolSlug) {
        // 切换学校：清空上一所学校的身份缓存与绑定状态，回到未绑定
        connector.logout()
      }
      services.setSelectedSchoolSlug(schoolSlug)
      return {
        ok: true,
        profileVersion: fixture.profileVersion,
        capabilities: [...fixture.capabilities]
      }
    },

    'campus:connector:status': async (): Promise<ConnectorStatus> => {
      const slug = services.getSelectedSchoolSlug()
      const fixture = slug ? selectSchool(services, slug) : undefined
      if (!fixture) return { bound: false, capabilities: [] }
      return connector.getStatus([...fixture.capabilities])
    },

    'campus:connector:bind': async (payload): Promise<ConnectorBindResult> => {
      const slug = services.getSelectedSchoolSlug()
      const fixture = slug ? selectSchool(services, slug) : undefined
      if (!fixture) return errorResult<ConnectorBindResult>('NOT_CONFIGURED')
      const { switchAccount } = payload as { switchAccount?: boolean }
      return connector.bind({ switchAccount: switchAccount === true })
    },

    'campus:connector:logout': async (): Promise<OkResult> => connector.logout(),

    'campus:academic:calendar': async (): Promise<AcademicResponse<CalendarData>> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug || !selectSchool(services, slug)) return errorResult('NOT_CONFIGURED')
      return connector.calendar()
    },

    'campus:academic:schedule': async (payload): Promise<AcademicResponse<ScheduleData>> => {
      const slug = services.getSelectedSchoolSlug()
      const fixture = slug ? selectSchool(services, slug) : undefined
      if (!slug || !fixture) return errorResult('NOT_CONFIGURED')
      const query = payload as ScheduleQuery
      if (connector.getStatus(fixture.capabilities).bound) {
        return connector.schedule(query)
      }
      const imported = timetable.scheduleFromImport(slug, query)
      if (imported) return { ok: true, data: imported }
      return errorResult('AUTH_REQUIRED')
    },

    'campus:academic:grades': async (payload): Promise<AcademicResponse<GradesData>> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug || !selectSchool(services, slug)) return errorResult('NOT_CONFIGURED')
      return connector.grades(payload as GradesQuery)
    },

    'campus:academic:exams': async (payload): Promise<AcademicResponse<ExamsData>> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug || !selectSchool(services, slug)) return errorResult('NOT_CONFIGURED')
      return connector.exams(payload as GradesQuery)
    },

    'campus:timetable:import': async (payload): Promise<TimetableImportResult> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug || !selectSchool(services, slug)) return errorResult('NOT_CONFIGURED')
      return timetable.import(slug, payload as TimetableImportRequest)
    },

    'campus:timetable:clear': async (): Promise<OkResult> => {
      const slug = services.getSelectedSchoolSlug()
      if (!slug) return { ok: false }
      return timetable.clear(slug)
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
