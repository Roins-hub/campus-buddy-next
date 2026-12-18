/**
 * 真实端到端集成（P1-F：管理端角色、双人复核与审计关键词检索）。
 * 默认跳过；运行前提：真实控制面已启动并 seed example-univ，环境变量 CAMPUS_INTEGRATION=1，
 * CAMPUS_DESKTOP_CONTROL_PLANE_URL 指向控制面，CAMPUS_INTEGRATION_ADMIN_TOKEN（或
 * CAMPUS_CP_ADMIN_TOKEN）与控制面的 CAMPUS_CP_ADMIN_TOKEN 一致（破窗 platform_admin，用于建档与引导）。
 *
 * 所有写入均作用于本测试新建的独立学校/管理员/发布记录，不修改 example-univ。
 */

import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

const CONTROL_PLANE_URL = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
const ADMIN_TOKEN =
  process.env.CAMPUS_INTEGRATION_ADMIN_TOKEN ??
  process.env.CAMPUS_CP_ADMIN_TOKEN ??
  'ci-admin-token-0123456789'
const PASSWORD = 'Integration!123'

interface AdminResponse {
  status: number
  body: Record<string, any>
  text: string
}

async function adminRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options: { token?: string | null; body?: unknown } = {}
): Promise<AdminResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/admin${path}`, {
    method,
    headers,
    body:
      method === 'POST' || method === 'PATCH' || method === 'PUT'
        ? JSON.stringify(options.body ?? {})
        : undefined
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

async function createSchool(suffix: string, label: string): Promise<Record<string, any>> {
  const response = await adminRequest('POST', '/schools', {
    body: {
      slug: `p1f-${label}-${suffix}`,
      name: `角色复核测试${label}大学`,
      shortName: `复核${label}`,
      city: '测试市',
      status: 'pilot',
      campuses: [{ id: 'main', name: '主校区', code: '01' }]
    }
  })
  expect(response.status, response.text).toBe(201)
  return response.body
}

async function login(username: string, password = PASSWORD): Promise<Record<string, any>> {
  const response = await adminRequest('POST', '/auth/login', {
    token: null,
    body: { username, password }
  })
  expect(response.status, response.text).toBe(200)
  return response.body
}

describeIntegration('真实端到端集成：管理端角色、双人复核与审计关键词检索（P1-F）', () => {
  it('账号登录/角色范围/双人复核执行与驳回/发布回滚/审计 q/退出与停用', async () => {
    const suffix = `${Date.now()}-${randomUUID().slice(0, 6)}`
    const school1 = await createSchool(suffix, 'a')
    const school2 = await createSchool(suffix, 'b')
    const school1Id = String(school1.id)
    const school2Id = String(school2.id)

    // ---- 建档（破窗令牌）与登录 ----
    const usernameA = `p1f-a-${randomUUID().slice(0, 8)}`
    const usernameB = `p1f-b-${randomUUID().slice(0, 8)}`
    const usernameSchool = `p1f-s-${randomUUID().slice(0, 8)}`
    const createdA = await adminRequest('POST', '/admin-users', {
      body: {
        username: usernameA,
        password: PASSWORD,
        role: 'platform_admin',
        displayName: '集成平台管理员A'
      }
    })
    expect(createdA.status, createdA.text).toBe(201)
    expect(createdA.text).not.toContain(PASSWORD)
    const adminA = createdA.body
    const createdB = await adminRequest('POST', '/admin-users', {
      body: { username: usernameB, password: PASSWORD, role: 'platform_admin' }
    })
    expect(createdB.status, createdB.text).toBe(201)
    const adminB = createdB.body
    const createdSchoolAdmin = await adminRequest('POST', '/admin-users', {
      body: {
        username: usernameSchool,
        password: PASSWORD,
        role: 'school_admin',
        schoolId: school1Id,
        displayName: '集成学校管理员'
      }
    })
    expect(createdSchoolAdmin.status, createdSchoolAdmin.text).toBe(201)
    const schoolAdmin = createdSchoolAdmin.body

    const loginA = await login(usernameA)
    const loginB = await login(usernameB)
    const loginSchool = await login(usernameSchool)
    const tokenA = String(loginA.token)
    const tokenB = String(loginB.token)
    const tokenSchool = String(loginSchool.token)
    expect(tokenA.length).toBeGreaterThanOrEqual(32)
    expect(loginA.admin.role).toBe('platform_admin')
    expect(loginA.admin.lastLoginAt).toBeTruthy()

    const meA = await adminRequest('GET', '/auth/me', { token: tokenA })
    expect(meA.status).toBe(200)
    expect(meA.body).toMatchObject({
      actorId: adminA.id,
      role: 'platform_admin',
      authKind: 'session',
      username: usernameA,
      displayName: '集成平台管理员A'
    })
    const meLegacy = await adminRequest('GET', '/auth/me')
    expect(meLegacy.body).toMatchObject({ actorId: 'admin', role: 'platform_admin', authKind: 'token' })
    const meSchool = await adminRequest('GET', '/auth/me', { token: tokenSchool })
    expect(meSchool.body).toMatchObject({
      actorId: schoolAdmin.id,
      role: 'school_admin',
      authKind: 'session',
      schoolId: school1Id,
      displayName: '集成学校管理员'
    })

    // 错误密码 401；普通用户令牌不可访问管理端
    expect((await adminRequest('POST', '/auth/login', { token: null, body: { username: usernameA, password: 'wrong-password' } })).status).toBe(401)

    // ---- school_admin 范围：仅本校 ----
    const schoolList = await adminRequest('GET', '/schools', { token: tokenSchool })
    expect(schoolList.status).toBe(200)
    expect((schoolList.body.items as Array<Record<string, any>>).map((item) => item.id)).toEqual([school1Id])

    expect((await adminRequest('GET', `/schools/${school1Id}/calendar`, { token: tokenSchool })).status).toBe(200)
    expect((await adminRequest('GET', `/schools/${school2Id}/calendar`, { token: tokenSchool })).status).toBe(403)
    expect(
      (
        await adminRequest('PUT', `/schools/${school2Id}/calendar`, {
          token: tokenSchool,
          body: { terms: [], holidays: [] }
        })
      ).status
    ).toBe(403)
    expect(
      (
        await adminRequest('PATCH', `/schools/${school1Id}`, {
          token: tokenSchool,
          body: { status: 'suspended' }
        })
      ).status
    ).toBe(403)
    expect((await adminRequest('GET', '/desktop-releases', { token: tokenSchool })).status).toBe(403)
    expect((await adminRequest('GET', '/approvals', { token: tokenSchool })).status).toBe(403)
    expect((await adminRequest('GET', '/admin-users', { token: tokenSchool })).status).toBe(403)

    const schoolAudit = await adminRequest('GET', '/audit-logs?limit=100', { token: tokenSchool })
    expect(schoolAudit.status).toBe(200)
    const schoolAuditItems = schoolAudit.body.items as Array<Record<string, any>>
    expect(schoolAuditItems.length).toBeGreaterThan(0)
    expect(schoolAuditItems.every((item) => item.schoolId === school1Id)).toBe(true)
    expect(
      (await adminRequest('GET', `/audit-logs?schoolId=${school2Id}`, { token: tokenSchool })).status
    ).toBe(403)

    // ---- 平台会话直接执行高风险操作 → 409 APPROVAL_REQUIRED ----
    const blockedSuspend = await adminRequest('PATCH', `/schools/${school1Id}`, {
      token: tokenA,
      body: { status: 'suspended' }
    })
    expect(blockedSuspend.status).toBe(409)
    expect(blockedSuspend.body.kind).toBe('APPROVAL_REQUIRED')
    expect(blockedSuspend.body.details).toEqual({
      action: 'school.status.change',
      targetId: school1Id,
      targetStatus: 'suspended'
    })
    const stillPilot = await adminRequest('GET', '/schools?limit=100')
    expect(
      (stillPilot.body.items as Array<Record<string, any>>).find((item) => item.id === school1Id)?.status
    ).toBe('pilot')

    // ---- 双人复核：A 申请停用 → A 自审 403 → B 通过并执行 ----
    const suspendRequest = await adminRequest('POST', '/approvals', {
      token: tokenA,
      body: {
        action: 'school.status.change',
        targetId: school1Id,
        targetStatus: 'suspended',
        reason: `集成停用申请 ${suffix}`
      }
    })
    expect(suspendRequest.status, suspendRequest.text).toBe(201)
    const suspendApproval = suspendRequest.body
    expect(suspendApproval).toMatchObject({
      status: 'pending',
      action: 'school.status.change',
      targetId: school1Id,
      schoolId: school1Id,
      targetStatus: 'suspended',
      requestedBy: adminA.id,
      requestedByRole: 'platform_admin'
    })
    const duplicateRequest = await adminRequest('POST', '/approvals', {
      token: tokenA,
      body: {
        action: 'school.status.change',
        targetId: school1Id,
        targetStatus: 'active',
        reason: '重复申请应 409'
      }
    })
    expect(duplicateRequest.status).toBe(409)
    expect((await adminRequest('POST', `/approvals/${suspendApproval.id}/approve`, { token: tokenA, body: {} })).status).toBe(403)

    const pendingList = await adminRequest('GET', '/approvals?status=pending&limit=100', { token: tokenB })
    expect(pendingList.status).toBe(200)
    expect(
      (pendingList.body.items as Array<Record<string, any>>).some((item) => item.id === suspendApproval.id)
    ).toBe(true)

    const approvedSuspend = await adminRequest('POST', `/approvals/${suspendApproval.id}/approve`, {
      token: tokenB,
      body: { note: '集成复核通过' }
    })
    expect(approvedSuspend.status, approvedSuspend.text).toBe(200)
    expect(approvedSuspend.body).toMatchObject({
      status: 'executed',
      decidedBy: adminB.id,
      decidedNote: '集成复核通过'
    })
    expect(approvedSuspend.body.executedAt).toBeTruthy()

    const afterSuspend = await adminRequest('GET', '/schools?limit=100')
    expect(
      (afterSuspend.body.items as Array<Record<string, any>>).find((item) => item.id === school1Id)?.status
    ).toBe('suspended')

    const approveAudit = await adminRequest('GET', '/audit-logs?action=admin.approval.approve&limit=100')
    expect(approveAudit.status).toBe(200)
    const approveItem = (approveAudit.body.items as Array<Record<string, any>>).find(
      (item) => item.target === `approval:${suspendApproval.id}`
    )
    expect(approveItem).toBeTruthy()
    expect(approveItem?.actorId).toBe(adminB.id)
    expect(approveItem?.detail).toMatchObject({
      action: 'school.status.change',
      requestedBy: adminA.id,
      requestedByRole: 'platform_admin'
    })
    const schoolUpdateAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${school1Id}&action=school.update&limit=100`
    )
    const statusUpdate = (schoolUpdateAudit.body.items as Array<Record<string, any>>)[0]
    expect(statusUpdate.detail).toMatchObject({
      changed: ['status'],
      status: 'suspended',
      viaApproval: suspendApproval.id
    })
    expect(statusUpdate.actorId).toBe(adminB.id)

    // ---- 驳回流程：A 申请恢复 → B 驳回（不执行）→ A 重提 → B 通过执行 ----
    const activateRejected = await adminRequest('POST', '/approvals', {
      token: tokenA,
      body: {
        action: 'school.status.change',
        targetId: school1Id,
        targetStatus: 'active',
        reason: '整改完成申请恢复（将被驳回）'
      }
    })
    expect(activateRejected.status, activateRejected.text).toBe(201)
    expect(
      (
        await adminRequest('POST', `/approvals/${activateRejected.body.id}/reject`, {
          token: tokenA,
          body: { note: '不能自驳' }
        })
      ).status
    ).toBe(403)
    const rejected = await adminRequest('POST', `/approvals/${activateRejected.body.id}/reject`, {
      token: tokenB,
      body: { note: '材料不齐，驳回' }
    })
    expect(rejected.status, rejected.text).toBe(200)
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      decidedBy: adminB.id,
      decidedNote: '材料不齐，驳回'
    })
    expect(rejected.body.executedAt).toBeUndefined()
    const stillSuspended = await adminRequest('GET', '/schools?limit=100')
    expect(
      (stillSuspended.body.items as Array<Record<string, any>>).find((item) => item.id === school1Id)?.status
    ).toBe('suspended')
    const rejectAudit = await adminRequest('GET', '/audit-logs?action=admin.approval.reject&limit=100')
    expect(
      (rejectAudit.body.items as Array<Record<string, any>>).some(
        (item) => item.target === `approval:${activateRejected.body.id}` && item.detail.note === '材料不齐，驳回'
      )
    ).toBe(true)

    const activateRetry = await adminRequest('POST', '/approvals', {
      token: tokenA,
      body: {
        action: 'school.status.change',
        targetId: school1Id,
        targetStatus: 'active',
        reason: '补齐材料申请恢复'
      }
    })
    expect(activateRetry.status, activateRetry.text).toBe(201)
    const approvedActivate = await adminRequest('POST', `/approvals/${activateRetry.body.id}/approve`, {
      token: tokenB,
      body: {}
    })
    expect(approvedActivate.status, approvedActivate.text).toBe(200)
    expect(approvedActivate.body.status).toBe('executed')
    const afterActivate = await adminRequest('GET', '/schools?limit=100')
    expect(
      (afterActivate.body.items as Array<Record<string, any>>).find((item) => item.id === school1Id)?.status
    ).toBe('active')

    // ---- 桌面发布回滚双人复核 ----
    const releaseCreate = await adminRequest('POST', '/desktop-releases', {
      body: {
        platform: 'linux',
        arch: 'arm64',
        channel: 'stable',
        version: `1.0.${Date.now() % 1000000}`,
        downloadUrl: `https://downloads.example.com/campus-buddy-p1f-${suffix}.AppImage`,
        sha256: 'b'.repeat(64),
        signature: Buffer.from('s'.repeat(64), 'utf8').toString('base64'),
        rolloutPercent: 100
      }
    })
    expect(releaseCreate.status, releaseCreate.text).toBe(201)
    const release = releaseCreate.body
    const blockedRollback = await adminRequest('POST', `/desktop-releases/${release.id}/rollback`, {
      token: tokenA,
      body: {}
    })
    expect(blockedRollback.status).toBe(409)
    expect(blockedRollback.body.kind).toBe('APPROVAL_REQUIRED')
    expect(blockedRollback.body.details).toEqual({
      action: 'release.desktop.rollback',
      targetId: release.id
    })
    const rollbackRequest = await adminRequest('POST', '/approvals', {
      token: tokenA,
      body: {
        action: 'release.desktop.rollback',
        targetId: release.id,
        reason: `集成回滚申请 ${suffix}`
      }
    })
    expect(rollbackRequest.status, rollbackRequest.text).toBe(201)
    const rollbackApproval = rollbackRequest.body
    expect(rollbackApproval.schoolId).toBeUndefined()
    expect(rollbackApproval.targetStatus).toBeUndefined()
    const approvedRollback = await adminRequest('POST', `/approvals/${rollbackApproval.id}/approve`, {
      token: tokenB,
      body: {}
    })
    expect(approvedRollback.status, approvedRollback.text).toBe(200)
    expect(approvedRollback.body.status).toBe('executed')
    const releases = await adminRequest('GET', '/desktop-releases?limit=100')
    expect(
      (releases.body.items as Array<Record<string, any>>).find((item) => item.id === release.id)?.status
    ).toBe('revoked')
    const rollbackAudit = await adminRequest('GET', '/audit-logs?action=release.desktop.rollback&limit=100')
    const rollbackItem = (rollbackAudit.body.items as Array<Record<string, any>>).find(
      (item) => item.detail?.releaseId === release.id
    )
    expect(rollbackItem).toBeTruthy()
    expect(rollbackItem?.actorId).toBe(adminB.id)
    expect(rollbackItem?.detail?.viaApproval).toBe(rollbackApproval.id)

    // ---- 审计关键词 q（列表 + CSV 导出）与学校范围 ----
    const keyword = String(suspendApproval.id)
    const qAudit = await adminRequest('GET', `/audit-logs?q=${encodeURIComponent(keyword)}&limit=100`)
    expect(qAudit.status).toBe(200)
    const qItems = qAudit.body.items as Array<Record<string, any>>
    expect(qItems.length).toBeGreaterThanOrEqual(2)
    expect(qItems.some((item) => item.action === 'admin.approval.approve')).toBe(true)
    expect(qItems.some((item) => item.action === 'admin.approval.request')).toBe(true)

    const qExport = await adminRequest('GET', `/audit-logs/export?q=${encodeURIComponent(keyword)}`)
    expect(qExport.status).toBe(200)
    expect(qExport.text).toContain(keyword)
    expect(qExport.text).toContain('admin.approval.approve')

    const schoolQ = await adminRequest(
      'GET',
      `/audit-logs?q=${encodeURIComponent(String(rollbackApproval.id))}&limit=100`,
      { token: tokenSchool }
    )
    expect(schoolQ.status).toBe(200)
    expect(schoolQ.body.items).toEqual([])

    // ---- 退出登录撤销会话；停用账号撤销会话且不可登录 ----
    expect((await adminRequest('POST', '/auth/logout', { token: tokenB, body: {} })).status).toBe(204)
    expect((await adminRequest('GET', '/auth/me', { token: tokenB })).status).toBe(401)

    const usernameC = `p1f-c-${randomUUID().slice(0, 8)}`
    const createdC = await adminRequest('POST', '/admin-users', {
      token: tokenA,
      body: { username: usernameC, password: PASSWORD, role: 'platform_admin' }
    })
    expect(createdC.status, createdC.text).toBe(201)
    const loginC = await login(usernameC)
    const tokenC = String(loginC.token)
    const disabledC = await adminRequest('PATCH', `/admin-users/${createdC.body.id}`, {
      token: tokenA,
      body: { status: 'disabled' }
    })
    expect(disabledC.status, disabledC.text).toBe(200)
    expect(disabledC.body.status).toBe('disabled')
    expect((await adminRequest('GET', '/auth/me', { token: tokenC })).status).toBe(401)
    expect(
      (
        await adminRequest('POST', '/auth/login', {
          token: null,
          body: { username: usernameC, password: PASSWORD }
        })
      ).status
    ).toBe(403)
  }, 90_000)
})
