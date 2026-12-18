/**
 * 真实端到端集成（P1-G：用户自建学校与自助适配器配置）。
 * 默认跳过；运行前提：真实控制面已启动并 seed example-univ，环境变量 CAMPUS_INTEGRATION=1，
 * CAMPUS_DESKTOP_CONTROL_PLANE_URL 指向控制面，CAMPUS_INTEGRATION_ADMIN_TOKEN（或
 * CAMPUS_CP_ADMIN_TOKEN）与控制面的 CAMPUS_CP_ADMIN_TOKEN 一致（破窗 platform_admin，用于审计校验）。
 *
 * 所有写入均作用于本测试新建的独立学校/用户，不修改 example-univ。
 */

import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { resolveRepoRoot } from '../src/main/connector/launch'
import { writeSchoolProfile } from '../src/main/connector/profile-files'
import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'
import type { SchoolSelfAdapterConfig } from '../src/shared/ipc-types'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

const CONTROL_PLANE_URL = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
const ADMIN_TOKEN =
  process.env.CAMPUS_INTEGRATION_ADMIN_TOKEN ??
  process.env.CAMPUS_CP_ADMIN_TOKEN ??
  'ci-admin-token-0123456789'

interface JsonResponse {
  status: number
  body: Record<string, any>
  text: string
}

async function jsonRequest(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  options: { token?: string | null; body?: unknown; idempotent?: boolean } = {}
): Promise<JsonResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (options.idempotent ?? (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  if (method !== 'GET') headers['Content-Type'] = 'application/json'
  const response = await fetch(`${CONTROL_PLANE_URL}/v1${path}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {})
  })
  const text = await response.text()
  let body: Record<string, any> = {}
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, any>
    } catch {
      body = {}
    }
  }
  return { status: response.status, body, text }
}

describeIntegration('真实端到端集成：用户自建学校与自助适配器配置（P1-G）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-p1g-'))

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('用户 JWT 建校 → 目录可见 → adapter profile → 维护者管理本校 → 越权与查重 → 审计', async () => {
    const suffix = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
    const slug = `p1g-self-${suffix}`
    const hostBase = `p1g-${suffix}.edu.cn`
    const name = `集成自建大学${suffix.slice(-6)}`
    const shortName = `集成${suffix.slice(-4)}`

    const owner = new ControlPlaneClient({
      baseUrl: CONTROL_PLANE_URL,
      stateFilePath: join(tempDir, 'owner-session.json'),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    const other = new ControlPlaneClient({
      baseUrl: CONTROL_PLANE_URL,
      stateFilePath: join(tempDir, 'other-session.json'),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    expect((await owner.status()).signedIn).toBe(true)
    expect((await other.status()).signedIn).toBe(true)
    const ownerToken = await owner.getAccessToken()
    const otherToken = await other.getAccessToken()

    // 1. 用户自建学校（带自助适配器）：提交即生效
    const created = await owner.createSchool({
      slug,
      name,
      shortName,
      city: '集成市',
      domains: [`p1g-${suffix}.edu.cn`],
      adapter: {
        authMode: 'cas',
        authEntryUrl: `https://ids.${hostBase}/authserver`,
        academicBaseUrl: `https://jw.${hostBase}`,
        captchaType: 'slider'
      }
    })
    expect(created.ok, JSON.stringify(created)).toBe(true)
    expect(created.school).toMatchObject({
      id: expect.any(String),
      slug,
      name,
      shortName,
      city: '集成市',
      status: 'active',
      source: 'user',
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
      consoleUsername: expect.stringMatching(/^owner-/),
      consolePassword: expect.any(String)
    })
    const schoolId = String(created.school?.id)
    const maintainer = created.maintainer!

    // 2. 公共目录与另一用户搜索可见（source=user）
    const listedByOther = await other.listSchools(slug)
    const found = listedByOther.find((item) => item.slug === slug)
    expect(found).toMatchObject({ slug, name, source: 'user', status: 'active' })
    expect(found?.capabilities).toContain('academic.schedule')
    const mine = await jsonRequest('GET', '/schools/mine', { token: ownerToken })
    expect(mine.status).toBe(200)
    expect(mine.body.items.map((item: { slug: string }) => item.slug)).toContain(slug)
    const otherMine = await jsonRequest('GET', '/schools/mine', { token: otherToken })
    expect(otherMine.body.items).toEqual([])
    // P1-I：桌面端客户端维护学校列表（/schools/mine）与带错误语义的适配器读取
    const clientMine = await owner.listMySchools()
    expect(clientMine.ok).toBe(true)
    expect(clientMine.items.map((item) => item.slug)).toContain(slug)
    expect(clientMine.items.find((item) => item.slug === slug)?.source).toBe('user')
    const otherClientMine = await other.listMySchools()
    expect(otherClientMine).toEqual({ ok: true, items: [] })
    const detailedAdapter = await owner.getSchoolAdapterResult(slug)
    expect(detailedAdapter.ok).toBe(true)
    expect(detailedAdapter.adapter?.config?.authMode).toBe('cas')
    expect(await owner.getSchoolAdapterResult('missing-p1i-school')).toMatchObject({
      ok: false,
      error: { kind: 'NOT_FOUND' }
    })

    // 3. 读取自助适配器与生成的 profile，并落盘到本机 userData/profiles
    const adapter = await owner.getSchoolAdapter(slug)
    expect(adapter).toMatchObject({
      available: true,
      capabilities: [
        'auth.cas',
        'academic.calendar',
        'academic.schedule',
        'academic.grades',
        'academic.exams'
      ],
      config: { authMode: 'cas', authEntryUrl: `https://ids.${hostBase}/authserver` }
    })
    expect(adapter?.profileVersion).toMatch(/^\d{4}\.\d{2}\.\d+$/)
    const profile = adapter?.profile as Record<string, any>
    expect(profile).toMatchObject({
      schemaVersion: 1,
      profileVersion: adapter?.profileVersion,
      school: { id: slug, name, shortName },
      adapter: { kit: 'jwglxt_v9' },
      auth: { primary: 'cas', entryUrl: `https://ids.${hostBase}/authserver` },
      systems: { academic: { baseUrl: `https://jw.${hostBase}`, protocol: 'jwglxt_v9' } },
      legal: { readOnly: true, authorizationRef: 'USER-SELF-DECLARED' }
    })
    expect(new Set(profile.egressAllowlist)).toEqual(
      new Set([`ids.${hostBase}`, `jw.${hostBase}`])
    )
    expect(profile.calendar.terms).toEqual([])
    const profilePath = writeSchoolProfile(tempDir, slug, profile)
    const savedProfile = JSON.parse(readFileSync(profilePath, 'utf8')) as Record<string, any>
    expect(savedProfile).toMatchObject({ schemaVersion: 1, profileVersion: adapter?.profileVersion })
    // 确认仓库根可解析（供 resolveSchoolConnectorLaunch 使用）
    expect(
      resolveRepoRoot(resolve(__dirname, '..', '..', '..', 'apps', 'desktop'))
    ).toBe(resolve(__dirname, '..', '..', '..'))

    // 3.1 P1-H：预览接口按草稿配置生成 profile 且不落库
    const previewName = `预览${suffix.slice(-6)}`
    const preview = await jsonRequest('POST', '/schools/adapter/preview', {
      token: ownerToken,
      body: {
        name: previewName,
        shortName: '预览校',
        config: {
          authMode: 'jw_password',
          authEntryUrl: `https://cas.preview-${suffix}.edu.cn/login`,
          academicBaseUrl: `https://jw.preview-${suffix}.edu.cn`
        }
      }
    })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.available).toBe(true)
    expect(preview.body.profileVersion).toMatch(/^\d{4}\.\d{2}\.0$/)
    expect(preview.body.capabilities).toContain('auth.jw_password')
    expect(preview.body.profile).toMatchObject({
      schemaVersion: 1,
      school: { id: 'preview-school', name: previewName, shortName: '预览校' },
      auth: { primary: 'jw_password' },
      legal: { readOnly: true }
    })
    expect(new Set(preview.body.profile.egressAllowlist)).toEqual(
      new Set([`cas.preview-${suffix}.edu.cn`, `jw.preview-${suffix}.edu.cn`])
    )
    expect(await other.listSchools(previewName)).toEqual([])

    // 3.2 P1-I/J：预览同样合并 kit/字段映射/学期编码覆盖（不落库）
    const previewCustom = await jsonRequest('POST', '/schools/adapter/preview', {
      token: ownerToken,
      body: {
        config: {
          authMode: 'cas',
          authEntryUrl: `https://ids.${hostBase}/authserver`,
          academicBaseUrl: `https://jw.${hostBase}`,
          kit: 'jwglxt_v9_json',
          fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
          termEncoding: { '2': '22' }
        }
      }
    })
    expect(previewCustom.status, previewCustom.text).toBe(200)
    expect(previewCustom.body.profile.adapter.kit).toBe('jwglxt_v9_json')
    expect(previewCustom.body.profile.systems.academic.protocol).toBe('jwglxt_v9_json')
    expect(previewCustom.body.profile.systems.academic.fieldMap).toMatchObject({
      courseName: 'kc_mc',
      teacher: 'xm',
      location: 'cd_mc'
    })
    expect(previewCustom.body.profile.systems.academic.termEncoding).toEqual({
      '1': '3',
      '2': '22',
      '3': '16'
    })

    // 4. 自动创建的 school_admin 控制台账号可登录并维护本校校历/知识库/审核策略
    const login = await jsonRequest('POST', '/admin/auth/login', {
      token: null,
      body: {
        username: maintainer.consoleUsername,
        password: maintainer.consolePassword
      },
      idempotent: false
    })
    expect(login.status, login.text).toBe(200)
    expect(login.body.admin).toMatchObject({ role: 'school_admin', schoolId })
    const consoleToken = String(login.body.token)
    const me = await jsonRequest('GET', '/admin/auth/me', { token: consoleToken })
    expect(me.body).toMatchObject({ role: 'school_admin', schoolId })
    const consoleSchools = await jsonRequest('GET', '/admin/schools', { token: consoleToken })
    expect(consoleSchools.body.items).toHaveLength(1)
    expect(consoleSchools.body.items[0]).toMatchObject({ slug, source: 'user' })

    const terms = [
      {
        name: '2026-2027 学年第一学期',
        startDate: '2026-09-07',
        endDate: '2027-01-15',
        firstWeekMonday: '2026-09-07'
      }
    ]
    const putCalendar = await jsonRequest('PUT', `/admin/schools/${schoolId}/calendar`, {
      token: consoleToken,
      body: { calendarNote: '集成自建校历', terms, holidays: ['2026-10-01'] }
    })
    expect(putCalendar.status, putCalendar.text).toBe(200)
    const publicCalendar = await owner.getSchoolCalendar(slug)
    expect(publicCalendar?.terms[0].firstWeekMonday).toBe('2026-09-07')

    // 校历维护后生成的 profile 同步校历
    const synced = await owner.getSchoolAdapter(slug)
    const syncedProfile = synced?.profile as Record<string, any>
    expect(syncedProfile.calendar.terms).toEqual([
      {
        name: '2026-2027 学年第一学期',
        startDate: '2026-09-07',
        endDate: '2027-01-15',
        teachingWeekStart: 1
      }
    ])
    expect(syncedProfile.calendar.teachingWeekAnchor).toEqual({
      date: '2026-09-07',
      week: 1
    })
    expect(syncedProfile.calendar.holidays).toEqual(['2026-10-01'])

    const policy = await jsonRequest('PUT', `/admin/schools/${schoolId}/moderation-policy`, {
      token: consoleToken,
      body: { reviewMode: 'post', sensitiveWords: ['代课'], postDailyLimit: 8 }
    })
    expect(policy.status, policy.text).toBe(200)
    const docContent = Buffer.from(
      '集成自建大学图书馆开放时间为每日 7:00 至 22:30。',
      'utf8'
    ).toString('base64')
    const upload = await jsonRequest('POST', `/admin/schools/${schoolId}/knowledge/docs`, {
      token: consoleToken,
      body: {
        title: '图书馆开放时间',
        filename: 'library.txt',
        contentBase64: docContent
      }
    })
    expect(upload.status, upload.text).toBe(201)
    const search = await jsonRequest('POST', '/knowledge/search', {
      token: ownerToken,
      body: { schoolId, query: '图书馆开放时间', topK: 3 }
    })
    expect(search.status, search.text).toBe(200)
    expect(search.body.chunks.length).toBeGreaterThanOrEqual(1)

    // school_admin 越权边界
    const forbiddenPatch = await jsonRequest('PATCH', `/admin/schools/${schoolId}`, {
      token: consoleToken,
      body: { status: 'suspended' }
    })
    expect(forbiddenPatch.status).toBe(403)
    const forbiddenUsers = await jsonRequest('GET', '/admin/admin-users', {
      token: consoleToken
    })
    expect(forbiddenUsers.status).toBe(403)

    // 5. 其他用户不可更新 adapter（403）；维护者可更新且版本/能力/白名单刷新
    const otherUpdate = await jsonRequest('PUT', `/schools/${slug}/adapter`, {
      token: otherToken,
      body: {
        authMode: 'jw_password',
        authEntryUrl: `https://cas2.${hostBase}/login`,
        academicBaseUrl: `https://jw2.${hostBase}`
      }
    })
    expect(otherUpdate.status).toBe(403)

    const updateBody: SchoolSelfAdapterConfig = {
      authMode: 'jw_password',
      authEntryUrl: `https://cas2.${hostBase}/login`,
      academicBaseUrl: `https://jw2.${hostBase}`,
      captchaType: 'image'
    }
    const ownerUpdate = await jsonRequest('PUT', `/schools/${slug}/adapter`, {
      token: ownerToken,
      body: updateBody
    })
    expect(ownerUpdate.status, ownerUpdate.text).toBe(200)
    expect(ownerUpdate.body.capabilities).toEqual([
      'auth.jw_password',
      'academic.calendar',
      'academic.schedule',
      'academic.grades',
      'academic.exams'
    ])
    expect(ownerUpdate.body.config.authMode).toBe('jw_password')
    expect(new Set(ownerUpdate.body.profile.egressAllowlist)).toEqual(
      new Set([`cas2.${hostBase}`, `jw2.${hostBase}`])
    )
    expect(ownerUpdate.body.profile.auth.primary).toBe('jw_password')

    // 5.1 P1-I/J：维护者通过桌面端客户端更新 kit/字段映射/学期编码，profile 合并默认值且版本递增
    const customKit = await owner.updateSchoolAdapter(slug, {
      ...updateBody,
      kit: 'jwglxt_v9_json',
      fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
      termEncoding: { '2': '22' }
    })
    expect(customKit.ok, JSON.stringify(customKit)).toBe(true)
    expect(customKit.adapter?.config).toMatchObject({
      kit: 'jwglxt_v9_json',
      fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
      termEncoding: { '2': '22' }
    })
    expect(customKit.adapter?.profileVersion).not.toBe(ownerUpdate.body.profileVersion)
    expect(customKit.adapter?.profile).toMatchObject({
      adapter: { kit: 'jwglxt_v9_json' },
      systems: {
        academic: {
          protocol: 'jwglxt_v9_json',
          fieldMap: {
            courseName: 'kc_mc',
            teacher: 'xm',
            weekday: 'xqj',
            periods: 'jcs',
            weeks: 'zcd',
            location: 'cd_mc'
          },
          termEncoding: { '1': '3', '2': '22', '3': '16' }
        }
      }
    })
    // 非维护者与非法覆盖项分别返回 FORBIDDEN / VALIDATION_FAILED
    const otherClientUpdate = await other.updateSchoolAdapter(slug, {
      ...updateBody,
      kit: 'jwglxt_v9'
    })
    expect(otherClientUpdate).toMatchObject({ ok: false, error: { kind: 'FORBIDDEN' } })
    const invalidOverride = await owner.updateSchoolAdapter(slug, {
      ...updateBody,
      fieldMap: { courseName: '1bad' }
    } as never)
    expect(invalidOverride).toMatchObject({ ok: false, error: { kind: 'VALIDATION_FAILED' } })

    // 6. 重复名称 409（其他用户）
    const duplicate = await other.createSchool({ name, shortName: '重复' })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error?.kind).toBe('CONFLICT')

    // 7. 审计可查且不含控制台初始密码
    const audit = await jsonRequest('GET', `/admin/audit-logs?q=${encodeURIComponent(slug)}`, {
      token: ADMIN_TOKEN,
      idempotent: false
    })
    expect(audit.status).toBe(200)
    const actions = audit.body.items.map((item: { action: string }) => item.action)
    expect(actions).toContain('school.self_create')
    expect(actions).toContain('school.adapter.update')
    expect(audit.text).not.toContain(maintainer.consolePassword)
  })
})
