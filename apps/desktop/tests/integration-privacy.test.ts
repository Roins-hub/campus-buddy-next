/**
 * 真实端到端集成（P1-D：隐私中心 + 管理台学校管理/审计检索与 CSV 导出）。
 * 默认跳过；运行前提：真实控制面已启动并 seed example-univ，环境变量 CAMPUS_INTEGRATION=1，
 * CAMPUS_DESKTOP_CONTROL_PLANE_URL 指向控制面，CAMPUS_INTEGRATION_ADMIN_TOKEN（或
 * CAMPUS_CP_ADMIN_TOKEN）与控制面的 CAMPUS_CP_ADMIN_TOKEN 一致。
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

const CONTROL_PLANE_URL = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
const ADMIN_TOKEN =
  process.env.CAMPUS_INTEGRATION_ADMIN_TOKEN ??
  process.env.CAMPUS_CP_ADMIN_TOKEN ??
  'ci-admin-token-0123456789'

async function waitFor<T>(
  getter: () => T | undefined | Promise<T | undefined>,
  label: string,
  timeoutMs = 8000
): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await getter()
    if (value !== undefined) return value
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 25))
  }
  throw new Error(`等待超时: ${label}`)
}

interface AdminResponse {
  status: number
  body: Record<string, any>
  headers: Headers
  text: string
}

async function adminRequest(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options: { token?: string | null; body?: unknown } = {}
): Promise<AdminResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/admin${path}`, {
    method,
    headers,
    body: method !== 'GET' ? JSON.stringify(options.body ?? {}) : undefined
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
  return { status: response.status, body, headers: response.headers, text }
}

async function pendingItemFor(
  targetType: 'post' | 'report',
  targetId: string,
  schoolId: string
): Promise<Record<string, any>> {
  return await waitFor(async () => {
    const response = await adminRequest(
      'GET',
      `/moderation/queue?schoolId=${schoolId}&targetType=${targetType}&status=pending&limit=100`
    )
    if (response.status !== 200) return undefined
    return (response.body.items as Array<Record<string, any>>).find(
      (entry) => entry.targetId === targetId
    )
  }, `${targetType}:${targetId} 待审项`)
}

async function approvePost(schoolId: string, postId: string): Promise<void> {
  const item = await pendingItemFor('post', postId, schoolId)
  const response = await adminRequest('POST', `/moderation/${item.id}/decision`, {
    body: { decision: 'approve', reason: '集成测试通过' }
  })
  expect(response.status).toBe(200)
}

describeIntegration('真实端到端集成：隐私中心与管理台（P1-D）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-privacy-integration-'))
  const clients: ControlPlaneClient[] = []

  function makeClient(name: string): ControlPlaneClient {
    const client = new ControlPlaneClient({
      baseUrl: CONTROL_PLANE_URL,
      stateFilePath: join(tempDir, `${name}.json`),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    clients.push(client)
    return client
  }

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('学校新建/编辑/停用启用与审计检索导出；隐私同意、导出下载与删除后不可登录且 UGC 匿名化/关闭', async () => {
    const leaver = makeClient('leaver')
    const other = makeClient('other')
    const leaverStatus = await leaver.status()
    const otherStatus = await other.status()
    expect(leaverStatus.signedIn).toBe(true)
    expect(otherStatus.signedIn).toBe(true)
    expect(leaverStatus.userId).not.toBe(otherStatus.userId)

    const school = (await leaver.listSchools('示例')).find((item) => item.slug === 'example-univ')
    expect(school?.id).toBeTruthy()
    const schoolId = school?.id as string
    const marker = `P1D-${Date.now()}-${randomUUID().slice(0, 6)}`

    // ---- 管理端权限 ----
    const noToken = await adminRequest('GET', '/schools', { token: null })
    expect(noToken.status).toBe(401)
    const wrongToken = await adminRequest('GET', '/schools', { token: 'wrong-admin-token' })
    expect(wrongToken.status).toBe(401)
    const userToken = await leaver.getAccessToken()
    const withUserToken = await fetch(`${CONTROL_PLANE_URL}/v1/admin/schools`, {
      headers: { Authorization: `Bearer ${userToken}` }
    })
    expect(withUserToken.status).toBe(401)

    // ---- 学校管理：列表 / 新建 / 公开目录可见 / 编辑 / 停用 / 启用 ----
    const initialList = await adminRequest('GET', '/schools')
    expect(initialList.status).toBe(200)
    const demo = (initialList.body.items as Array<Record<string, any>>).find(
      (item) => item.slug === 'example-univ'
    )
    expect(demo).toMatchObject({ profileVersion: '2026.12.1', minClient: '1.0.0' })
    expect(demo?.capabilities).toContain('auth.cas')

    const newSlug = `p1d-school-${Date.now()}-${randomUUID().slice(0, 4)}`
    const createdSchool = await adminRequest('POST', '/schools', {
      body: {
        slug: newSlug,
        name: `集成新校 ${marker}`,
        shortName: '集成新校',
        city: '集成市',
        domains: [`${newSlug}.edu.cn`],
        campuses: [
          { id: 'main', name: '主校区', code: '01' },
          { id: 'east', name: '东校区' }
        ],
        policy: {
          allowCloudOrchestration: true,
          allowTelemetry: false,
          contentRetentionDays: 15
        },
        status: 'pilot',
        profileVersion: '2027.1.0',
        minClient: '1.2.0',
        capabilities: ['auth.cas', 'academic.schedule'],
        signatureRequired: true
      }
    })
    expect(createdSchool.status, JSON.stringify(createdSchool.body)).toBe(201)
    const newSchool = createdSchool.body
    expect(newSchool).toMatchObject({
      slug: newSlug,
      status: 'pilot',
      profileVersion: '2027.1.0',
      minClient: '1.2.0',
      capabilities: ['auth.cas', 'academic.schedule'],
      domains: [`${newSlug}.edu.cn`]
    })

    const duplicate = await adminRequest('POST', '/schools', {
      body: { slug: newSlug, name: '重复学校', shortName: '重复' }
    })
    expect(duplicate.status).toBe(409)

    const visible = (await leaver.listSchools(`集成新校 ${marker}`)).find(
      (item) => item.slug === newSlug
    )
    expect(visible).toBeTruthy()
    expect(visible?.capabilities).toEqual(['auth.cas', 'academic.schedule'])

    const updated = await adminRequest('PATCH', `/schools/${newSchool.id}`, {
      body: {
        name: `集成新校更名 ${marker}`,
        status: 'suspended',
        capabilities: ['auth.cas', 'academic.grades'],
        profileVersion: '2027.1.1'
      }
    })
    expect(updated.status, JSON.stringify(updated.body)).toBe(200)
    expect(updated.body).toMatchObject({
      name: `集成新校更名 ${marker}`,
      status: 'suspended',
      profileVersion: '2027.1.1',
      capabilities: ['auth.cas', 'academic.grades']
    })
    expect(updated.body.policy).toMatchObject({
      allowCloudOrchestration: true,
      allowTelemetry: false,
      contentRetentionDays: 15
    })

    // 停用学校社区租户上下文返回 403
    const blocked = await leaver.communityList(newSchool.id, {})
    expect(blocked.ok).toBe(false)
    expect(blocked.error?.kind).toBe('FORBIDDEN')

    const enabled = await adminRequest('PATCH', `/schools/${newSchool.id}`, {
      body: { status: 'active' }
    })
    expect(enabled.status).toBe(200)
    expect(enabled.body.status).toBe('active')
    expect(enabled.body.profileVersion).toBe('2027.1.1')

    const schoolAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${newSchool.id}&action=school.update`
    )
    expect(schoolAudit.status).toBe(200)
    expect(schoolAudit.body.items).toHaveLength(2)
    expect(
      (schoolAudit.body.items as Array<Record<string, any>>).every(
        (item) => item.schoolId === newSchool.id && item.actorType === 'admin'
      )
    ).toBe(true)
    const createAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${newSchool.id}&action=school.create`
    )
    expect(createAudit.body.items).toHaveLength(1)
    expect(createAudit.body.items[0].detail).toMatchObject({ profileVersion: '2027.1.0' })

    // ---- 隐私：同意记录与导出包（仅本人数据、不含凭据/他人信息） ----
    expect(await leaver.privacyConsents()).toEqual({ ok: true, items: [] })
    const consent = await leaver.privacySetConsent({
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    expect(consent.ok).toBe(true)
    expect(consent.consent?.granted).toBe(true)
    expect((await leaver.privacyConsents()).items).toHaveLength(1)

    const profile = await leaver.communityUpdateProfile({
      nickname: '集成注销用户',
      college: '数学学院'
    })
    expect(profile.ok).toBe(true)

    const pendingCreated = await leaver.communityCreate(schoolId, {
      type: 'study',
      title: `${marker} 待审帖`,
      body: '删除账号时待审帖应立即删除',
      startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      location: '主校区图书馆',
      campusId: 'main',
      capacity: 3,
      contact: '13900139000',
      contactPolicy: 'on_accept'
    })
    expect(pendingCreated.ok).toBe(true)
    const pendingPostId = pendingCreated.post!.id

    const publishedCreated = await leaver.communityCreate(schoolId, {
      type: 'study',
      title: `${marker} 已发布帖`,
      body: '删除账号时已发布帖应关闭并清空联系方式',
      startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      location: '主校区图书馆',
      campusId: 'main',
      capacity: 3,
      contact: '13900139000',
      contactPolicy: 'on_accept'
    })
    expect(publishedCreated.ok).toBe(true)
    const publishedPostId = publishedCreated.post!.id
    await approvePost(schoolId, publishedPostId)

    const otherPostCreated = await other.communityCreate(schoolId, {
      type: 'sport',
      title: `${marker} 他人帖子`,
      body: '用于验证导出不包含他人信息',
      startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      location: '主校区操场',
      capacity: 5,
      contact: '13700137000',
      contactPolicy: 'on_accept'
    })
    expect(otherPostCreated.ok).toBe(true)
    const otherPostId = otherPostCreated.post!.id
    await approvePost(schoolId, otherPostId)

    const application = await leaver.communityApply(schoolId, otherPostId, '集成报名申请')
    expect(application.ok).toBe(true)
    const report = await leaver.communityReport(schoolId, {
      targetType: 'post',
      targetId: otherPostId,
      reason: 'spam',
      detail: '集成举报说明'
    })
    expect(report.ok).toBe(true)

    const exported = await leaver.privacyExport()
    expect(exported.ok, JSON.stringify(exported.error)).toBe(true)
    expect(exported.payload?.requestId).toBeTruthy()
    const bundle = JSON.parse(exported.payload?.content ?? '{}') as Record<string, any>
    expect(bundle.formatVersion).toBe('1.0')
    expect(bundle.account.userId).toBe(leaverStatus.userId)
    expect(bundle.consents).toHaveLength(1)
    expect(bundle.consents[0]).toMatchObject({ purpose: 'privacy_summary', granted: true })
    expect(bundle.profile).toMatchObject({ nickname: '集成注销用户', college: '数学学院' })
    const bundlePostIds = (bundle.posts as Array<{ id: string }>).map((item) => item.id)
    expect(bundlePostIds).toContain(pendingPostId)
    expect(bundlePostIds).toContain(publishedPostId)
    expect(bundlePostIds).not.toContain(otherPostId)
    expect(bundle.applications).toHaveLength(1)
    expect(bundle.applications[0].postId).toBe(otherPostId)
    expect(bundle.reports).toHaveLength(1)
    expect(bundle.reports[0].targetId).toBe(otherPostId)
    expect(bundle.reports[0].detail).toBe('集成举报说明')
    expect(bundle.devices.length).toBeGreaterThan(0)

    // 不含凭据、设备公钥、他人信息
    const serialized = JSON.stringify(bundle)
    const leaverToken = await leaver.getAccessToken()
    for (const forbidden of [
      leaverToken,
      'password',
      'refreshToken',
      'publicKey',
      'registrationTokenHash',
      'deviceSignature',
      otherStatus.userId as string,
      '他人帖子'
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
    expect(serialized).not.toContain('13700137000')

    // 越权下载：其他用户访问导出包 404
    const otherToken = await other.getAccessToken()
    const crossDownload = await fetch(
      `${CONTROL_PLANE_URL}/v1/privacy/export/${exported.payload?.requestId}/download`,
      { headers: { Authorization: `Bearer ${otherToken}` } }
    )
    expect(crossDownload.status).toBe(404)

    // ---- 删除账号：立即匿名化 + 不可登录 + 本地/他人可见性 ----
    const deleted = await leaver.privacyDelete('集成测试注销')
    expect(deleted.ok, JSON.stringify(deleted.error)).toBe(true)
    expect(deleted.requestId).toBeTruthy()
    const scheduledMs = new Date(deleted.scheduledAt ?? '').getTime()
    const deltaDays = (scheduledMs - Date.now()) / (24 * 60 * 60 * 1000)
    expect(deltaDays).toBeGreaterThan(29)
    expect(deltaDays).toBeLessThanOrEqual(30.01)

    // 旧令牌立即失效
    const oldTokenMe = await fetch(`${CONTROL_PLANE_URL}/v1/auth/me`, {
      headers: { Authorization: `Bearer ${leaverToken}` }
    })
    expect(oldTokenMe.status).toBe(401)

    // 已发布帖关闭、作者匿名化、联系方式不可见；待审帖被删除
    const closedView = await other.communityGet(schoolId, publishedPostId)
    expect(closedView.ok, JSON.stringify(closedView.error)).toBe(true)
    expect(closedView.post?.status).toBe('closed')
    expect(closedView.post?.author.nickname).toBe('已注销用户')
    expect(closedView.post?.author.college).toBeUndefined()
    expect(closedView.post?.contact).toBeUndefined()
    const pendingView = await other.communityGet(schoolId, pendingPostId)
    expect(pendingView.ok).toBe(false)
    expect(pendingView.error?.kind).toBe('NOT_FOUND')

    // 本人提交的报名申请被删除（他人帖子不再出现该申请人）
    const applications = await other.communityApplications(schoolId, otherPostId, {})
    expect(applications.ok).toBe(true)
    expect(
      applications.items.some((item) => item.applicantId === leaverStatus.userId)
    ).toBe(false)

    // 搜索是否残留手机号/学号等（其它用户帖子应保持正常）
    const otherPosts = await other.communityList(schoolId, { q: marker })
    expect(otherPosts.ok).toBe(true)
    expect(otherPosts.items.some((item) => item.id === otherPostId)).toBe(true)
    expect(otherPosts.items.some((item) => item.id === pendingPostId)).toBe(false)

    // 审计检索：privacy.delete 已记录；CSV 导出脱敏（不含帖子标题/联系方式）
    const privacyAudit = await adminRequest(
      'GET',
      `/audit-logs?action=privacy.delete&actorType=user&actorId=${leaverStatus.userId}`
    )
    expect(privacyAudit.status).toBe(200)
    expect(privacyAudit.body.items).toHaveLength(1)
    expect(privacyAudit.body.items[0].target).toBe(`privacy_delete:${deleted.requestId}`)
    expect(privacyAudit.body.items[0].detail.scheduledAt).toBeTruthy()

    const csvResponse = await fetch(
      `${CONTROL_PLANE_URL}/v1/admin/audit-logs/export?action=privacy.delete&actorType=user`,
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } }
    )
    expect(csvResponse.status).toBe(200)
    expect(csvResponse.headers.get('content-type') ?? '').toContain('text/csv')
    expect(csvResponse.headers.get('content-disposition') ?? '').toContain('attachment')
    const csvBytes = Buffer.from(await csvResponse.arrayBuffer())
    expect(csvBytes[0]).toBe(0xef)
    expect(csvBytes[1]).toBe(0xbb)
    expect(csvBytes[2]).toBe(0xbf)
    const csvText = csvBytes.toString('utf8')
    expect(csvText).toContain('privacy.delete')
    expect(csvText).toContain(leaverStatus.userId)
    expect(csvText).not.toContain('13900139000')
    expect(csvText).not.toContain(`${marker} 已发布帖`)

    // 学校 CSV 导出按学校筛选
    const schoolCsv = await fetch(
      `${CONTROL_PLANE_URL}/v1/admin/audit-logs/export?schoolId=${newSchool.id}`,
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } }
    )
    expect(schoolCsv.status).toBe(200)
    const schoolCsvText = await schoolCsv.text()
    expect(schoolCsvText).toContain('school.create')
    expect(schoolCsvText).toContain('school.update')
    expect(schoolCsvText).toContain(newSchool.id)

    // 无令牌导出被拒
    const csvNoToken = await fetch(`${CONTROL_PLANE_URL}/v1/admin/audit-logs/export`)
    expect(csvNoToken.status).toBe(401)
  })
})
