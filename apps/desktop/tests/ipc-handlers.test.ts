import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  createIpcHandlers,
  registerIpcHandlers,
  type DesktopServices,
  type IpcMainLike
} from '../src/main/ipc'
import { MockChatBackend } from '../src/main/mock/mock-chat'
import { MockConnector } from '../src/main/mock/mock-connector'
import { MockControlPlane, type ControlPlaneState } from '../src/main/mock/mock-control-plane'
import { EXAMPLE_UNIV, type SchoolFixture } from '../src/main/mock/fixture-data'
import { plainCodec } from '../src/main/control-plane/client'
import { ModelConfigService } from '../src/main/model-config'
import { RuntimeConfigService } from '../src/main/runtime-config'
import { JsonStore, type SettingsState } from '../src/main/state/store'
import { TimetableService } from '../src/main/timetable/service'
import type { ChatEventPayload } from '../src/shared/ipc-types'

interface Harness {
  invoke: (channel: string, payload?: unknown, trusted?: boolean) => Promise<any>
  bindUrls: string[]
  openedExternal: string[]
  chatEvents: ChatEventPayload[]
  relaunched: { count: number }
  cleanup: () => void
}

const cleanupList: Array<() => void> = []

afterEach(() => {
  while (cleanupList.length > 0) cleanupList.pop()?.()
})

function makeHarness(extraSchool?: SchoolFixture): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-desktop-'))
  const cleanup = (): void => rmSync(dir, { recursive: true, force: true })
  cleanupList.push(cleanup)

  const settingsStore = new JsonStore<SettingsState>(join(dir, 'settings.json'), { values: {} })
  const controlPlaneStore = new JsonStore<ControlPlaneState>(join(dir, 'control-plane.json'), {
    initialized: false,
    signedIn: false,
    userId: ''
  })
  const fixtures = extraSchool ? [EXAMPLE_UNIV, extraSchool] : [EXAMPLE_UNIV]
  const controlPlane = new MockControlPlane(controlPlaneStore, () => fixtures)
  controlPlane.bootstrap()
  const bindUrls: string[] = []
  const openedExternal: string[] = []
  const chatEvents: ChatEventPayload[] = []
  const relaunched = { count: 0 }
  const connector = new MockConnector({
    todayProvider: () => '2026-12-17',
    bindTimeoutMs: 4000,
    openBindWindow: (url) => {
      bindUrls.push(url)
      return () => undefined
    }
  })
  const timetable = new TimetableService(join(dir, 'timetables'), {
    anchorDate: EXAMPLE_UNIV.anchorDate,
    anchorWeek: EXAMPLE_UNIV.anchorWeek,
    term: EXAMPLE_UNIV.terms[0].name,
    todayProvider: () => '2026-12-17'
  })
  const getSelectedSchool = async () => {
    const slug = settingsStore.read().values.selectedSchoolSlug
    if (typeof slug !== 'string') return undefined
    return controlPlane.listSchools().find((item) => item.slug === slug)
  }
  const chat = new MockChatBackend({
    connector,
    getSelectedSchool,
    now: () => new Date('2026-12-17T10:00:00'),
    delayMs: 0
  })
  const services: DesktopServices = {
    info: () => ({ version: '0.1.0', platform: 'win32', arch: 'x64', locale: 'zh-CN' }),
    controlPlane,
    connector,
    chat,
    timetable,
    settingsStore,
    exportsDirectory: join(dir, 'exports'),
    getSelectedSchoolSlug: () => {
      const value = settingsStore.read().values.selectedSchoolSlug
      return typeof value === 'string' ? value : undefined
    },
    setSelectedSchoolSlug: (slug) => {
      settingsStore.write({ values: { ...settingsStore.read().values, selectedSchoolSlug: slug } })
    },
    getSelectedSchool,
    runAdapterDiagnosis: async () => connector.diagnoseAdapter(),
    modelConfig: new ModelConfigService(join(dir, 'model'), plainCodec),
    runtimeConfig: new RuntimeConfigService(dir, {})
  }
  const handlers = createIpcHandlers(services, {
    openExternal: async (url) => {
      openedExternal.push(url)
    },
    isAllowedExternalUrl: (url) => {
      try {
        const parsed = new URL(url)
        return (
          parsed.protocol === 'https:' &&
          (parsed.hostname === 'example.edu.cn' || parsed.hostname.endsWith('.example.edu.cn'))
        )
      } catch {
        return false
      }
    },
    emitChatEvent: (payload) => {
      chatEvents.push(payload)
    },
    relaunchApp: () => {
      relaunched.count += 1
    }
  })
  const registered = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>()
  const ipcMain: IpcMainLike = {
    handle: (channel, listener) => {
      registered.set(channel, listener as (event: unknown, payload: unknown) => Promise<unknown>)
    }
  }
  const trustedEvent = { senderFrame: 'main-frame' }
  registerIpcHandlers(
    ipcMain,
    handlers,
    (event) => (event as { senderFrame?: string } | null)?.senderFrame === 'main-frame'
  )
  const invoke = async (
    channel: string,
    payload: unknown = {},
    trusted = true
  ): Promise<any> => {
    const listener = registered.get(channel)
    if (!listener) throw new Error(`未注册处理器: ${channel}`)
    return listener(trusted ? trustedEvent : { senderFrame: 'child-frame' }, payload)
  }
  return { invoke, bindUrls, openedExternal, chatEvents, relaunched, cleanup }
}

async function waitFor<T>(getter: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = getter()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('等待条件超时')
}

describe('IPC 安全与校验', () => {
  it('拒绝非主窗口 frame 与非法入参', async () => {
    const harness = makeHarness()
    await expect(harness.invoke('campus:auth:status', {}, false)).rejects.toThrow('来源不被允许')
    await expect(
      harness.invoke('campus:school:select', { schoolSlug: 'BAD SLUG' })
    ).rejects.toThrow('参数校验失败')
    expect(await harness.invoke('campus:app:info')).toMatchObject({ platform: 'win32' })
  })
})

describe('学校选择、绑定与学业查询闭环', () => {
  it('搜索学校、切校前未配置、绑定引导、手工导入、绑定后查询与解绑', async () => {
    const harness = makeHarness()
    const byName = await harness.invoke('campus:school:list', { query: '示例' })
    expect(byName.items).toHaveLength(1)
    expect(byName.items[0]).toMatchObject({ slug: 'example-univ', city: '示例市' })
    expect(byName.items[0].capabilities).toContain('academic.schedule')
    expect((await harness.invoke('campus:school:list', { query: 'example.edu.cn' })).items).toHaveLength(1)
    expect((await harness.invoke('campus:school:list', { query: '不存在' })).items).toHaveLength(0)

    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'NOT_CONFIGURED'
    )

    const selected = await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    expect(selected).toMatchObject({ ok: true, profileVersion: '2026.12.1' })
    expect((await harness.invoke('campus:settings:get', { key: 'selectedSchoolSlug' })).value).toBe(
      'example-univ'
    )

    const statusBefore = await harness.invoke('campus:connector:status')
    expect(statusBefore.bound).toBe(false)
    expect(statusBefore.capabilities).toContain('academic.schedule')
    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'AUTH_REQUIRED'
    )

    // 未绑定时走手工导入课表兜底
    const imported = await harness.invoke('campus:timetable:import', {
      format: 'csv',
      content: [
        '课程,星期,节次,周次,地点,教师',
        '数据结构,4,5-6,1-16,C305,王老师',
        '体育,4,7-8,1-16单,体育馆,赵老师'
      ].join('\n')
    })
    expect(imported).toMatchObject({ ok: true, imported: 2, skipped: 0 })
    const importedSchedule = await harness.invoke('campus:academic:schedule', { day: 'today' })
    expect(importedSchedule.ok).toBe(true)
    expect(importedSchedule.data.source).toBe('manual_import')
    expect(importedSchedule.data.teachingWeek).toBe(15)
    expect(importedSchedule.data.courses.map((course: { name: string }) => course.name)).toEqual([
      '数据结构',
      '体育'
    ])
    await harness.invoke('campus:timetable:clear')
    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'AUTH_REQUIRED'
    )

    // 通过本机回环页面完成绑定（09-A1：先主动同意隐私摘要）
    await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    const bindPromise = harness.invoke('campus:connector:bind', {})
    const bindUrl = await waitFor(() => harness.bindUrls[0])
    const parsed = new URL(bindUrl)
    const response = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: parsed.origin },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'my-secret-password',
        captcha: '7+3'
      })
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('20****34')
    const bindResult = await bindPromise
    expect(bindResult).toMatchObject({ ok: true, maskedAccount: '20****34' })
    expect(bindResult.subjectRef).toMatch(/^subj_/)

    const statusAfter = await harness.invoke('campus:connector:status')
    expect(statusAfter).toMatchObject({ bound: true, maskedAccount: '20****34' })

    const today = await harness.invoke('campus:academic:schedule', { day: 'today' })
    expect(today.ok).toBe(true)
    expect(today.data.source).toBe('school_system')
    expect(today.data.courses.map((course: { name: string }) => course.name)).toEqual([
      '数据结构',
      '体育'
    ])
    const grades = await harness.invoke('campus:academic:grades')
    expect(grades.ok).toBe(true)
    expect(grades.data.weightedGpa).toBe(3.97)
    const exams = await harness.invoke('campus:academic:exams')
    expect(exams.ok).toBe(true)
    expect(exams.data.items).toHaveLength(2)

    await harness.invoke('campus:connector:logout')
    expect((await harness.invoke('campus:connector:status')).bound).toBe(false)
    expect((await harness.invoke('campus:academic:grades')).error?.kind).toBe('AUTH_REQUIRED')
  })

  it('P1-G 用户自建学校：提交即生效、返回维护者凭据、重复名称冲突并可进入学校', async () => {
    const harness = makeHarness()
    const created = await harness.invoke('campus:school:create', {
      name: '自建测试大学',
      shortName: '自建测试',
      city: '测试市',
      domains: ['self-test.edu.cn'],
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'https://ids.self-test.edu.cn/authserver',
        academicBaseUrl: 'https://jw.self-test.edu.cn'
      }
    })
    expect(created.ok).toBe(true)
    expect(created.school).toMatchObject({
      slug: 'school',
      name: '自建测试大学',
      source: 'user',
      status: 'active',
      capabilities: [
        'auth.cas',
        'academic.calendar',
        'academic.schedule',
        'academic.grades',
        'academic.exams'
      ]
    })
    expect(created.maintainer).toMatchObject({
      role: 'owner',
      consoleUsername: 'owner-school'
    })
    expect(created.maintainer.consolePassword).toMatch(/^mock-/)

    const listed = await harness.invoke('campus:school:list', { query: '自建测试' })
    expect(listed.items.map((item: { slug: string }) => item.slug)).toEqual(['school'])
    expect(listed.items[0].source).toBe('user')

    const duplicate = await harness.invoke('campus:school:create', {
      name: '自建测试大学',
      shortName: '重复'
    })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error.kind).toBe('CONFLICT')

    const manual = await harness.invoke('campus:school:create', {
      name: '无适配器大学',
      shortName: '无适配'
    })
    expect(manual.ok).toBe(true)
    expect(manual.school.capabilities).toEqual([])

    const selected = await harness.invoke('campus:school:select', {
      schoolSlug: 'school'
    })
    expect(selected).toMatchObject({ ok: true, profileVersion: '2026.12.1' })
    expect((await harness.invoke('campus:settings:get', { key: 'selectedSchoolSlug' })).value).toBe(
      'school'
    )
    const status = await harness.invoke('campus:connector:status')
    expect(status.bound).toBe(false)
    expect(status.capabilities).toContain('academic.schedule')

    await expect(
      harness.invoke('campus:school:create', { name: '缺简称', shortName: '' })
    ).rejects.toThrow('参数校验失败')
  })

  it('P1-H 自助适配器诊断：草稿配置预览、已保存学校复测与参数二选一校验', async () => {
    const harness = makeHarness()
    const draft = await harness.invoke('campus:school:diagnoseAdapter', {
      name: '诊断预览大学',
      shortName: '诊断预览',
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'https://ids.self.edu.cn/authserver',
        academicBaseUrl: 'https://jw.self.edu.cn'
      }
    })
    expect(draft.ok).toBe(true)
    expect(draft.report).toMatchObject({
      overall: 'pass',
      profileVersion: '2026.12.0',
      capabilities: [
        'auth.cas',
        'academic.calendar',
        'academic.schedule',
        'academic.grades',
        'academic.exams'
      ],
      hosts: ['ids.self.edu.cn', 'jw.self.edu.cn']
    })
    expect(draft.report.checks).toHaveLength(8)
    expect(draft.report.checks[0]).toMatchObject({ id: 'profile', status: 'pass' })

    const created = await harness.invoke('campus:school:create', {
      name: '诊断测试大学',
      shortName: '诊断测试',
      adapter: {
        authMode: 'jw_password',
        authEntryUrl: 'https://cas.self2.edu.cn/login',
        academicBaseUrl: 'https://jw.self2.edu.cn'
      }
    })
    expect(created.ok).toBe(true)
    const saved = await harness.invoke('campus:school:diagnoseAdapter', {
      schoolSlug: created.school.slug
    })
    expect(saved.ok).toBe(true)
    expect(saved.report.overall).toBe('pass')
    expect(saved.report.profileVersion).toBe('2026.12.1')
    expect(saved.report.capabilities[0]).toBe('auth.jw_password')
    expect(saved.report.hosts).toEqual(['cas.self2.edu.cn', 'jw.self2.edu.cn'])

    const manual = await harness.invoke('campus:school:create', {
      name: '手工导入大学',
      shortName: '手工大'
    })
    expect(manual.ok).toBe(true)
    const manualDiag = await harness.invoke('campus:school:diagnoseAdapter', {
      schoolSlug: manual.school.slug
    })
    expect(manualDiag.ok).toBe(true)
    expect(manualDiag.report.overall).toBe('fail')
    expect(manualDiag.report.checks[0].id).toBe('profile')
    expect(manualDiag.report.checks[0].message).toContain('尚未配置自助适配器')

    const missing = await harness.invoke('campus:school:diagnoseAdapter', {
      schoolSlug: 'missing-school'
    })
    expect(missing).toMatchObject({ ok: false, error: { kind: 'NOT_FOUND' } })

    await expect(
      harness.invoke('campus:school:diagnoseAdapter', {
        schoolSlug: 'school',
        adapter: {
          authMode: 'cas',
          authEntryUrl: 'https://ids.self.edu.cn/authserver',
          academicBaseUrl: 'https://jw.self.edu.cn'
        }
      })
    ).rejects.toThrow('参数校验失败')
    await expect(harness.invoke('campus:school:diagnoseAdapter', {})).rejects.toThrow(
      '参数校验失败'
    )
  })

  it('P1-I 编辑已保存适配器：维护学校列表、预填读取、保存更新、更新后诊断与权限/校验', async () => {
    const harness = makeHarness()
    const created = await harness.invoke('campus:school:create', {
      name: '可编辑适配器大学',
      shortName: '可编辑',
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'https://ids.edit.edu.cn/authserver',
        academicBaseUrl: 'https://jw.edit.edu.cn',
        kit: 'jwglxt_v9'
      }
    })
    expect(created.ok).toBe(true)
    const slug = created.school.slug

    const mine = await harness.invoke('campus:school:mine')
    expect(mine.ok).toBe(true)
    expect(mine.items.map((item: { slug: string }) => item.slug)).toContain(slug)

    const detail = await harness.invoke('campus:school:getAdapter', { schoolSlug: slug })
    expect(detail.ok).toBe(true)
    expect(detail.adapter).toMatchObject({
      available: true,
      config: { authMode: 'cas', kit: 'jwglxt_v9', academicBaseUrl: 'https://jw.edit.edu.cn' }
    })
    expect(detail.adapter.profile.systems.academic).toMatchObject({
      protocol: 'jwglxt_v9',
      fieldMap: { courseName: 'kcmc' },
      termEncoding: { '2': '12' }
    })

    const updated = await harness.invoke('campus:school:updateAdapter', {
      schoolSlug: slug,
      adapter: {
        authMode: 'jw_password',
        authEntryUrl: 'https://cas2.edit.edu.cn/login',
        academicBaseUrl: 'https://jw2.edit.edu.cn',
        kit: 'jwglxt_v9_json',
        fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
        termEncoding: { '2': '22' }
      }
    })
    expect(updated.ok).toBe(true)
    expect(updated.adapter.profileVersion).not.toBe(detail.adapter.profileVersion)
    expect(updated.adapter.config).toMatchObject({
      authMode: 'jw_password',
      kit: 'jwglxt_v9_json',
      fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
      termEncoding: { '2': '22' }
    })
    expect(updated.adapter.profile).toMatchObject({
      adapter: { kit: 'jwglxt_v9_json' },
      systems: {
        academic: {
          protocol: 'jwglxt_v9_json',
          fieldMap: { courseName: 'kc_mc', teacher: 'xm', location: 'cd_mc' },
          termEncoding: { '1': '3', '2': '22', '3': '16' }
        }
      }
    })

    // 更新后再诊断：使用新配置版本、能力与出站白名单
    const diagnosed = await harness.invoke('campus:school:diagnoseAdapter', {
      schoolSlug: slug
    })
    expect(diagnosed.ok).toBe(true)
    expect(diagnosed.report.profileVersion).toBe(updated.adapter.profileVersion)
    expect(diagnosed.report.capabilities[0]).toBe('auth.jw_password')
    expect(diagnosed.report.hosts).toEqual(['cas2.edit.edu.cn', 'jw2.edit.edu.cn'])

    // 平台预置学校：不在「我维护的学校」中、适配器 available=false、更新返回 FORBIDDEN
    const example = await harness.invoke('campus:school:getAdapter', { schoolSlug: 'example-univ' })
    expect(example.ok).toBe(true)
    expect(example.adapter.available).toBe(false)
    const forbidden = await harness.invoke('campus:school:updateAdapter', {
      schoolSlug: 'example-univ',
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'https://ids.edit.edu.cn/authserver',
        academicBaseUrl: 'https://jw.edit.edu.cn'
      }
    })
    expect(forbidden).toMatchObject({ ok: false, error: { kind: 'FORBIDDEN' } })
    const missing = await harness.invoke('campus:school:getAdapter', { schoolSlug: 'missing-univ' })
    expect(missing).toMatchObject({ ok: false, error: { kind: 'NOT_FOUND' } })
    await expect(
      harness.invoke('campus:school:updateAdapter', {
        schoolSlug: slug,
        adapter: {
          authMode: 'cas',
          authEntryUrl: 'https://ids.edit.edu.cn/authserver',
          academicBaseUrl: 'https://jw.edit.edu.cn',
          fieldMap: { unknownField: 'x' }
        }
      })
    ).rejects.toThrow('参数校验失败')
  })

  it('切换学校会清空原学校绑定状态并保持数据隔离', async () => {
    const second: SchoolFixture = {
      ...EXAMPLE_UNIV,
      school: {
        ...EXAMPLE_UNIV.school,
        slug: 'zeta-univ',
        name: '另一大学',
        shortName: '另一',
        city: '另一市',
        domains: ['zeta.edu.cn']
      }
    }
    const harness = makeHarness(second)
    await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })

    const bindPromise = harness.invoke('campus:connector:bind', {})
    const bindUrl = await waitFor(() => harness.bindUrls[0])
    const parsed = new URL(bindUrl)
    await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: parsed.origin },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'any-password',
        captcha: '7+3'
      })
    })
    expect((await bindPromise).ok).toBe(true)
    expect((await harness.invoke('campus:connector:status')).bound).toBe(true)

    await harness.invoke('campus:timetable:import', {
      format: 'csv',
      content: '课程,星期,节次,周次,地点\n旧学校课程,4,1-2,1-16,A101'
    })

    const switched = await harness.invoke('campus:school:select', { schoolSlug: 'zeta-univ' })
    expect(switched.ok).toBe(true)
    expect((await harness.invoke('campus:connector:status')).bound).toBe(false)
    expect((await harness.invoke('campus:settings:get', { key: 'selectedSchoolSlug' })).value).toBe(
      'zeta-univ'
    )
    // 新学校不会看到原学校手工导入课表
    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'AUTH_REQUIRED'
    )
  })
})

describe('账号、邮箱、设置与外链', () => {
  it('邮箱绑定、错误验证码、重复绑定冲突、退出与邮箱登录', async () => {
    const harness = makeHarness()
    const initial = await harness.invoke('campus:auth:status')
    expect(initial.signedIn).toBe(true)
    expect(initial.userId).toBeTruthy()

    expect(
      await harness.invoke('campus:auth:emailCode', {
        email: 'alice@example.com',
        purpose: 'bind_email'
      })
    ).toMatchObject({ ok: true, expiresIn: 600 })
    expect(
      (
        await harness.invoke('campus:auth:emailVerify', {
          email: 'alice@example.com',
          code: '000000',
          purpose: 'bind_email'
        })
      ).error?.kind
    ).toBe('BAD_REQUEST')
    const verified = await harness.invoke('campus:auth:emailVerify', {
      email: 'alice@example.com',
      code: '123456',
      purpose: 'bind_email'
    })
    expect(verified).toMatchObject({ ok: true, emailMasked: 'a***@example.com' })
    expect((await harness.invoke('campus:auth:status')).emailMasked).toBe('a***@example.com')

    expect(
      (
        await harness.invoke('campus:auth:emailCode', {
          email: 'other@example.com',
          purpose: 'bind_email'
        })
      ).error?.kind
    ).toBe('CONFLICT')

    await harness.invoke('campus:auth:logout')
    expect((await harness.invoke('campus:auth:status')).signedIn).toBe(false)
    expect(
      await harness.invoke('campus:auth:emailCode', {
        email: 'bob@example.com',
        purpose: 'login'
      })
    ).toMatchObject({ ok: true })
    expect(
      (
        await harness.invoke('campus:auth:login', {
          provider: 'email',
          payload: { email: 'bob@example.com', code: '000000' }
        })
      ).ok
    ).toBe(false)
    const login = await harness.invoke('campus:auth:login', {
      provider: 'email',
      payload: { email: 'bob@example.com', code: '123456' }
    })
    expect(login.ok).toBe(true)
    const status = await harness.invoke('campus:auth:status')
    expect(status.signedIn).toBe(true)
    expect(status.emailMasked).toBe('b***@example.com')
  })

  it('设置键白名单与外链白名单', async () => {
    const harness = makeHarness()
    expect(await harness.invoke('campus:settings:set', { key: 'selectedSchoolSlug', value: 'example-univ' })).toEqual({ ok: true })
    expect(await harness.invoke('campus:settings:set', { key: 'evil', value: 1 })).toEqual({ ok: false })
    expect(await harness.invoke('campus:settings:get', { key: 'evil' })).toEqual({})

    expect(
      await harness.invoke('campus:shell:openExternal', { url: 'https://jw.example.edu.cn/x' })
    ).toEqual({ ok: true })
    expect(harness.openedExternal).toEqual(['https://jw.example.edu.cn/x'])
    expect(
      await harness.invoke('campus:shell:openExternal', { url: 'http://example.edu.cn/x' })
    ).toEqual({ ok: false })
    expect(
      await harness.invoke('campus:shell:openExternal', { url: 'https://evil.example.com/x' })
    ).toEqual({ ok: false })
  })
})

describe('助手对话 IPC（mock 后端）', () => {
  it('校验入参，未选学校失败，未绑定给引导，绑定后回答课表并返回制度引用', async () => {
    const harness = makeHarness()
    await expect(
      harness.invoke('campus:chat:send', { conversationId: 'conv-12345678', text: '' })
    ).rejects.toThrow('参数校验失败')
    await expect(
      harness.invoke('campus:chat:send', {
        conversationId: 'conv-12345678',
        text: '你好',
        extra: 1
      })
    ).rejects.toThrow('参数校验失败')

    const noSchool = await harness.invoke('campus:chat:send', {
      conversationId: 'conv-12345678',
      text: '明天有什么课？'
    })
    expect(noSchool.runId).toBeTruthy()
    const noSchoolFailed = await waitFor(() =>
      harness.chatEvents.find(
        (item) => item.runId === noSchool.runId && item.event === 'run.failed'
      )
    )
    expect(noSchoolFailed.data?.kind).toBe('NOT_CONFIGURED')

    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    harness.chatEvents.length = 0

    const unbound = await harness.invoke('campus:chat:send', {
      conversationId: 'conv-12345678',
      text: '明天有什么课？'
    })
    await waitFor(() =>
      harness.chatEvents.find(
        (item) => item.runId === unbound.runId && item.event === 'run.completed'
      )
    )
    const unboundEvents = harness.chatEvents.filter((item) => item.runId === unbound.runId)
    const unboundResult = unboundEvents.find((item) => item.event === 'tool.result')
    expect(unboundResult?.data).toMatchObject({
      ok: false,
      summary: '查询失败（AUTH_REQUIRED）'
    })
    const unboundCompleted = unboundEvents[unboundEvents.length - 1].data ?? {}
    expect(String(unboundCompleted.content)).toContain('绑定校园账号')
    expect(String(unboundCompleted.content)).not.toContain('线性代数')

    await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    const bindPromise = harness.invoke('campus:connector:bind', {})
    const bindUrl = await waitFor(() => harness.bindUrls[0])
    const parsed = new URL(bindUrl)
    const response = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: parsed.origin },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'demo-password',
        captcha: '7+3'
      })
    })
    expect(response.status).toBe(200)
    expect((await bindPromise).ok).toBe(true)
    harness.chatEvents.length = 0

    const bound = await harness.invoke('campus:chat:send', {
      conversationId: 'conv-12345678',
      text: '明天有什么课？'
    })
    await waitFor(() =>
      harness.chatEvents.find(
        (item) => item.runId === bound.runId && item.event === 'run.completed'
      )
    )
    const boundEvents = harness.chatEvents.filter((item) => item.runId === bound.runId)
    const boundContent = String(boundEvents[boundEvents.length - 1].data?.content)
    expect(boundContent).toContain('明天（2026-12-18，周五）')
    expect(boundContent).toContain('线性代数')
    expect(boundContent).toContain('A202')

    harness.chatEvents.length = 0
    const knowledge = await harness.invoke('campus:chat:send', {
      conversationId: 'conv-12345678',
      text: '补考怎么申请？'
    })
    await waitFor(() =>
      harness.chatEvents.find(
        (item) => item.runId === knowledge.runId && item.event === 'run.completed'
      )
    )
    const knowledgeEvents = harness.chatEvents.filter((item) => item.runId === knowledge.runId)
    const completed = knowledgeEvents[knowledgeEvents.length - 1].data ?? {}
    const citations = completed.citations as Array<Record<string, unknown>>
    expect(citations.map((item) => item.docTitle)).toContain('补考申请指南')
    expect(String(completed.content)).toContain('我不能代为提交')

    expect(await harness.invoke('campus:chat:cancel', { runId: 'no-such-run' })).toEqual({
      ok: false
    })
  })
})

describe('搭子广场与通知 IPC（mock 后端）', () => {
  const payload = {
    type: 'study',
    title: '图书馆复习搭子',
    body: '周五晚上一起复习高数，欢迎同学加入',
    tags: ['高数'],
    startsAt: '2027-01-05T11:00:00.000Z',
    location: '主校区图书馆 3 楼',
    campusId: 'main',
    capacity: 3,
    contact: '13800138000',
    contactPolicy: 'on_accept'
  }

  it('未选学校不可用；发布/机审驳回重提/可见性/关闭/申诉/资料与通知闭环', async () => {
    const harness = makeHarness()
    expect((await harness.invoke('campus:community:list', {})).error?.kind).toBe('NOT_CONFIGURED')
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })

    // 敏感词触发 mock 机审拦截（rejected），可在修改后重新提交
    const risky = await harness.invoke('campus:community:create', {
      ...payload,
      title: '代考高数',
      body: '可以代考，安全靠谱'
    })
    expect(risky.ok).toBe(true)
    expect(risky.post.status).toBe('rejected')
    expect(risky.post.rejectionReason).toContain('代考')
    expect((await harness.invoke('campus:community:list', {})).items).toHaveLength(0)
    expect((await harness.invoke('campus:community:mine', {})).items[0].status).toBe('rejected')

    // 被驳回帖子可申诉，重复申诉冲突
    const appeal = await harness.invoke('campus:community:appeal', {
      id: risky.post.id,
      reason: '内容已修改，请管理员复核'
    })
    expect(appeal.ok).toBe(true)
    expect(appeal.appeal.status).toBe('pending')
    expect(
      (
        await harness.invoke('campus:community:appeal', {
          id: risky.post.id,
          reason: '再次提交申诉理由'
        })
      ).error?.kind
    ).toBe('CONFLICT')

    // 修改重提通过（mock 自动复核为 published）
    const resubmit = await harness.invoke('campus:community:update', {
      id: risky.post.id,
      title: '高数复习搭子',
      body: '周五晚一起复习高数'
    })
    expect(resubmit.ok).toBe(true)
    expect(resubmit.post.status).toBe('published')
    expect(resubmit.post.rejectionReason).toBeUndefined()

    // 正常发布（mock 自动通过）
    const created = await harness.invoke('campus:community:create', payload)
    expect(created.ok).toBe(true)
    const post = created.post
    expect(post.author.nickname).toMatch(/^同学-[0-9A-F]{4}$/)
    expect(post.contactPolicy).toBe('on_accept')

    // 列表筛选与详情
    const list = await harness.invoke('campus:community:list', { type: 'study', q: '图书馆' })
    expect(list.ok).toBe(true)
    expect(list.items.map((item: { id: string }) => item.id)).toContain(post.id)
    expect((await harness.invoke('campus:community:list', { type: 'sport' })).items).toHaveLength(0)
    expect((await harness.invoke('campus:community:get', { id: post.id })).post.title).toBe(
      '图书馆复习搭子'
    )

    // 联系方式可见性切换
    const publicPost = await harness.invoke('campus:community:setContactPolicy', {
      id: post.id,
      contactPolicy: 'public'
    })
    expect(publicPost.post.contactPolicy).toBe('public')

    // 自己的帖子不能报名/举报
    expect(
      (
        await harness.invoke('campus:community:apply', {
          postId: post.id,
          message: '自己报名'
        })
      ).error?.kind
    ).toBe('BAD_REQUEST')
    expect(
      (
        await harness.invoke('campus:community:report', {
          targetType: 'post',
          targetId: post.id,
          reason: 'spam'
        })
      ).error?.kind
    ).toBe('BAD_REQUEST')

    // 关闭后状态变为 closed，重复关闭冲突
    const closed = await harness.invoke('campus:community:close', { id: post.id })
    expect(closed.post.status).toBe('closed')
    expect((await harness.invoke('campus:community:close', { id: post.id })).error?.kind).toBe(
      'CONFLICT'
    )

    // 修改展示资料后帖子作者展示同步更新
    const profile = await harness.invoke('campus:community:updateProfile', {
      nickname: '小明',
      college: '计算机学院'
    })
    expect(profile.profile).toMatchObject({ nickname: '小明', college: '计算机学院' })
    const afterProfile = await harness.invoke('campus:community:get', { id: post.id })
    expect(afterProfile.post.author).toMatchObject({ nickname: '小明', college: '计算机学院' })
    const publicUser = await harness.invoke('campus:community:getUser', {
      userId: profile.profile.userId
    })
    expect(publicUser.user.nickname).toBe('小明')

    // 通知：单条已读与全部已读
    const notifications = await harness.invoke('campus:notify:list', {})
    expect(notifications.ok).toBe(true)
    expect(notifications.items.length).toBeGreaterThan(0)
    expect(notifications.unread).toBe(notifications.items.length)
    const first = notifications.items[0]
    expect(await harness.invoke('campus:notify:markRead', { id: first.id })).toEqual({ ok: true })
    const afterRead = await harness.invoke('campus:notify:list', {})
    expect(afterRead.unread).toBe(notifications.unread - 1)
    const allRead = await harness.invoke('campus:notify:markAllRead')
    expect(allRead.updated).toBe(afterRead.unread)
    expect((await harness.invoke('campus:notify:list', {})).unread).toBe(0)
  })

  it('切换学校后广场上下文隔离', async () => {
    const second: SchoolFixture = {
      ...EXAMPLE_UNIV,
      school: {
        ...EXAMPLE_UNIV.school,
        slug: 'zeta-univ',
        name: '另一大学',
        shortName: '另一',
        city: '另一市',
        domains: ['zeta.edu.cn']
      }
    }
    const harness = makeHarness(second)
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    expect((await harness.invoke('campus:community:create', payload)).ok).toBe(true)
    expect((await harness.invoke('campus:community:list', {})).items).toHaveLength(1)
    await harness.invoke('campus:school:select', { schoolSlug: 'zeta-univ' })
    expect((await harness.invoke('campus:community:list', {})).items).toHaveLength(0)
    expect((await harness.invoke('campus:community:mine', {})).items).toHaveLength(0)
  })
})

describe('隐私中心：同意门禁、导出与删除', () => {
  it('未同意隐私摘要时绑定返回 CONSENT_REQUIRED，同意后可绑定，撤回后再次被拒', async () => {
    const harness = makeHarness()
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    expect((await harness.invoke('campus:privacy:consents')).items).toEqual([])

    const blocked = await harness.invoke('campus:connector:bind', {})
    expect(blocked.ok).toBe(false)
    expect(blocked.error.kind).toBe('CONSENT_REQUIRED')
    expect(harness.bindUrls).toHaveLength(0)

    const consent = await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    expect(consent.ok).toBe(true)
    expect(consent.consent.granted).toBe(true)
    expect((await harness.invoke('campus:privacy:consents')).items).toHaveLength(1)

    // 同意后可正常完成绑定
    const bindPromise = harness.invoke('campus:connector:bind', {})
    const bindUrl = await waitFor(() => harness.bindUrls[0])
    const parsed = new URL(bindUrl)
    const loginResponse = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: parsed.origin },
      body: new URLSearchParams({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'any-password',
        captcha: '7+3'
      })
    })
    expect(loginResponse.status).toBe(200)
    expect((await bindPromise).ok).toBe(true)
    expect((await harness.invoke('campus:connector:status')).bound).toBe(true)

    // 撤回后再次绑定被拒（需重新主动同意）
    const revoked = await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: false
    })
    expect(revoked.ok).toBe(true)
    expect(revoked.consent.granted).toBe(false)
    expect((await harness.invoke('campus:privacy:consents')).items[0]).toMatchObject({
      purpose: 'privacy_summary',
      granted: false
    })
    const blockedAgain = await harness.invoke('campus:connector:bind', { switchAccount: true })
    expect(blockedAgain.ok).toBe(false)
    expect(blockedAgain.error?.kind).toBe('CONSENT_REQUIRED')
  })

  it('导出保存 JSON 文件且不含凭据；删除账号立即清空本机状态并返回 30 天工单', async () => {
    const harness = makeHarness()
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    await harness.invoke('campus:privacy:setConsent', {
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    const before = await harness.invoke('campus:auth:status')
    expect(before.signedIn).toBe(true)

    // 生成一条社区数据与手工课表，验证删除后一并清理
    expect(
      (
        await harness.invoke('campus:community:create', {
          type: 'study',
          title: '隐私删除前的帖子',
          body: '删除账号后本机 mock 数据应被清空',
          startsAt: '2027-01-05T11:00:00.000Z',
          location: '主校区图书馆',
          capacity: 3,
          contact: '13800138000'
        })
      ).ok
    ).toBe(true)
    expect(
      (
        await harness.invoke('campus:timetable:import', {
          format: 'csv',
          content: '课程,星期,节次,周次,地点\n高数,1,1-2,1-16,A101'
        })
      ).ok
    ).toBe(true)

    const exported = await harness.invoke('campus:privacy:export')
    expect(exported.ok).toBe(true)
    expect(exported.requestId).toBeTruthy()
    expect(exported.filePath).toContain(`privacy-export-${exported.requestId}.json`)
    expect(existsSync(exported.filePath)).toBe(true)
    const rawText = readFileSync(exported.filePath, 'utf8')
    expect(rawText).not.toContain('privateKey')
    expect(rawText).not.toContain('accessToken')
    expect(rawText).not.toContain('password')
    const bundle = JSON.parse(rawText) as Record<string, any>
    expect(bundle.requestId).toBe(exported.requestId)
    expect(bundle.formatVersion).toBe('1.0')
    expect(bundle.account.userId).toBe(before.userId)
    expect(bundle.consents).toHaveLength(1)
    expect(bundle.consents[0]).toMatchObject({ purpose: 'privacy_summary', granted: true })
    expect(Array.isArray(bundle.devices)).toBe(true)
    expect(bundle.devices).toHaveLength(1)
    expect(bundle.expiresAt > bundle.generatedAt).toBe(true)
    expect(Array.isArray(bundle.posts)).toBe(true)
    expect(Array.isArray(bundle.applications)).toBe(true)
    expect(Array.isArray(bundle.notifications)).toBe(true)
    expect(Array.isArray(bundle.reports)).toBe(true)

    await expect(harness.invoke('campus:privacy:delete', { confirm: false })).rejects.toThrow(
      '参数校验失败'
    )

    const deleted = await harness.invoke('campus:privacy:delete', { confirm: true })
    expect(deleted.ok).toBe(true)
    expect(deleted.requestId).toBeTruthy()
    const scheduled = new Date(deleted.scheduledAt).getTime()
    const deltaDays = (scheduled - Date.now()) / (24 * 60 * 60 * 1000)
    expect(deltaDays).toBeGreaterThan(29)
    expect(deltaDays).toBeLessThanOrEqual(30.01)

    // 本机数据清除：设置清空、学校上下文丢失、课表缓存清空
    expect((await harness.invoke('campus:settings:get', { key: 'selectedSchoolSlug' })).value).toBeUndefined()
    expect((await harness.invoke('campus:community:list', {})).error?.kind).toBe('NOT_CONFIGURED')
    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'NOT_CONFIGURED'
    )

    // 重新选择学校：连接器已登出、课表已清空、mock 数据与新匿名账号隔离
    await harness.invoke('campus:school:select', { schoolSlug: 'example-univ' })
    expect((await harness.invoke('campus:connector:status')).bound).toBe(false)
    expect((await harness.invoke('campus:privacy:consents')).items).toEqual([])
    expect((await harness.invoke('campus:community:list', {})).items).toHaveLength(0)
    expect((await harness.invoke('campus:academic:schedule', { day: 'today' })).error?.kind).toBe(
      'AUTH_REQUIRED'
    )
    const after = await harness.invoke('campus:auth:status')
    expect(after.signedIn).toBe(true)
    expect(after.userId).not.toBe(before.userId)
    expect(after.emailMasked).toBeUndefined()
  })
})

describe('BYOK 自定义模型设置 IPC', () => {
  it('get/set 只返回掩码状态，校验非法地址且不泄露 API Key', async () => {
    const harness = makeHarness()
    const initial = await harness.invoke('campus:model:get')
    expect(initial).toEqual({
      ok: true,
      config: { enabled: false, baseUrl: '', model: '', apiKeySet: false }
    })

    const saved = await harness.invoke('campus:model:set', {
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-ipc-secret-abcd'
    })
    expect(saved.ok).toBe(true)
    expect(saved.config).toEqual({
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKeySet: true,
      apiKeyMasked: '••••abcd'
    })
    expect(JSON.stringify(saved)).not.toContain('sk-ipc-secret-abcd')

    const rejected = await harness.invoke('campus:model:set', {
      enabled: true,
      baseUrl: 'ftp://example.com/v1',
      model: 'gpt-4o-mini'
    })
    expect(rejected.ok).toBe(false)
    expect(rejected.error.kind).toBe('BAD_REQUEST')

    const testRejected = await harness.invoke('campus:model:test', {
      baseUrl: 'https://u:p@example.com/v1',
      model: 'm'
    })
    expect(testRejected.ok).toBe(false)
    expect(testRejected.error.kind).toBe('BAD_REQUEST')

    await expect(
      harness.invoke('campus:model:set', { enabled: true, baseUrl: 'https://a.example/v1' })
    ).rejects.toThrow('参数校验失败')
  })

  it('运行模式与服务器配置：读取、校验、保存与重启', async () => {
    const harness = makeHarness()
    const initial = await harness.invoke('campus:runtime:get')
    expect(initial.ok).toBe(true)
    expect(initial.info).toMatchObject({
      mode: 'mock',
      controlPlaneUrl: 'http://127.0.0.1:8000',
      source: 'default',
      editable: true,
      envLocked: false
    })

    const badUrl = await harness.invoke('campus:runtime:set', {
      mode: 'real',
      controlPlaneUrl: 'http://campus.example.com'
    })
    expect(badUrl.ok).toBe(false)
    expect(badUrl.error.kind).toBe('BAD_REQUEST')

    const saved = await harness.invoke('campus:runtime:set', {
      mode: 'real',
      controlPlaneUrl: 'https://campus.example.com/'
    })
    expect(saved.ok).toBe(true)
    expect(saved.restartRequired).toBe(true)
    expect(saved.info).toMatchObject({
      mode: 'real',
      controlPlaneUrl: 'https://campus.example.com',
      source: 'config',
      editable: true
    })

    const reread = await harness.invoke('campus:runtime:get')
    expect(reread.info.mode).toBe('real')

    const relaunch = await harness.invoke('campus:runtime:relaunch')
    expect(relaunch.ok).toBe(true)
    expect(harness.relaunched.count).toBe(1)

    await expect(
      harness.invoke('campus:runtime:set', {
        mode: 'mock',
        controlPlaneUrl: 'http://127.0.0.1:8000',
        extra: true
      })
    ).rejects.toThrow('参数校验失败')
  })
})
