/**
 * 真实端到端集成（P1-C：搭子广场 + 先审后发 + 审核台 + 举报/申诉 + 通知）。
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

async function waitFor<T>(
  getter: () => T | undefined | Promise<T | undefined>,
  label: string,
  timeoutMs = 8000
): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await getter()
    if (value !== undefined) return value
    await sleep(25)
  }
  throw new Error(`等待超时: ${label}`)
}

interface AdminResponse {
  status: number
  body: Record<string, any>
}

async function adminRequest(
  method: 'GET' | 'POST',
  path: string,
  options: { token?: string | null; body?: unknown } = {}
): Promise<AdminResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/admin${path}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined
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
  return { status: response.status, body }
}

async function pendingItemFor(
  targetType: 'post' | 'report',
  targetId: string,
  schoolId: string
): Promise<Record<string, any>> {
  const item = await waitFor(async () => {
    const response = await adminRequest(
      'GET',
      `/moderation/queue?schoolId=${schoolId}&targetType=${targetType}&status=pending&limit=100`
    )
    if (response.status !== 200) return undefined
    const found = (response.body.items as Array<Record<string, any>>).find(
      (entry) => entry.targetId === targetId
    )
    return found
  }, `${targetType}:${targetId} 待审项`)
  return item
}

describeIntegration('真实端到端集成：搭子广场与审核闭环（P1-C）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-community-integration-'))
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

  it('先审后发、机审打码、驳回重提、报名名额、联系方式可见性、举报下架、申诉恢复与通知审计', async () => {
    const author = makeClient('author')
    const applicant = makeClient('applicant')
    const applicant2 = makeClient('applicant2')
    const applicant3 = makeClient('applicant3')
    const badUser = makeClient('bad')

    const authorStatus = await author.status()
    expect(authorStatus.signedIn).toBe(true)
    expect((await applicant.status()).signedIn).toBe(true)

    const school = (await author.listSchools('示例')).find((item) => item.slug === 'example-univ')
    expect(school?.id).toBeTruthy()
    const schoolId = school?.id as string
    const marker = `集成-${Date.now()}-${randomUUID().slice(0, 6)}`

    // 管理端鉴权：未带令牌 401
    const unauthorized = await adminRequest('GET', `/moderation/queue?schoolId=${schoolId}`, {
      token: null
    })
    expect(unauthorized.status).toBe(401)

    // 展示资料：自动匿名昵称 + 自填学院
    const initialProfile = await author.communityGetProfile()
    expect(initialProfile.ok).toBe(true)
    expect(initialProfile.profile?.nickname).toMatch(/^同学-[0-9A-F]{4}$/)
    const updatedProfile = await author.communityUpdateProfile({
      nickname: '集成作者',
      college: '计算机学院'
    })
    expect(updatedProfile.profile).toMatchObject({ nickname: '集成作者', college: '计算机学院' })
    const applicantProfile = await applicant.communityUpdateProfile({ college: '外国语学院' })
    expect(applicantProfile.profile?.college).toBe('外国语学院')

    // 1. 机审：敏感词 + 学号打码，帖子进入 pending_review（仅作者可见）
    const risky = await author.communityCreate(schoolId, {
      type: 'study',
      title: `代考高数 ${marker}`,
      body: '学号 2023010203 可代考，详情面谈。',
      tags: ['代考'],
      startsAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
      location: '主校区图书馆 3 楼',
      campusId: 'main',
      capacity: 2,
      contact: '13800138000',
      contactPolicy: 'on_accept'
    })
    expect(risky.ok).toBe(true)
    const riskyPost = risky.post!
    expect(riskyPost.status).toBe('pending_review')
    expect(riskyPost.body).toContain('[已打码:学号]')
    expect(riskyPost.body).not.toContain('2023010203')
    expect(riskyPost.contact).toBe('13800138000')

    const applicantListBefore = await applicant.communityList(schoolId, { q: marker })
    expect(applicantListBefore.ok).toBe(true)
    expect(applicantListBefore.items.some((item) => item.id === riskyPost.id)).toBe(false)
    const applicantGetBefore = await applicant.communityGet(schoolId, riskyPost.id)
    expect(applicantGetBefore.ok).toBe(false)
    expect(applicantGetBefore.error?.kind).toBe('NOT_FOUND')

    const riskyItem = await pendingItemFor('post', riskyPost.id, schoolId)
    expect(riskyItem.riskScore).toBeGreaterThanOrEqual(0.9)
    expect(riskyItem.matchedRules).toEqual(
      expect.arrayContaining(['sensitive_word:代考', 'pii.student_id'])
    )
    expect(riskyItem.content.body).toContain('[已打码:学号]')
    expect(riskyItem.content.contact).toBe('13800138000')
    expect(String(riskyItem.preview)).not.toContain('13800138000')

    // 2. 管理员驳回（必填理由）→ 作者可见理由，其他用户 404；作者修改重提 → 新待审项 → 通过发布
    const rejected = await adminRequest('POST', `/moderation/${riskyItem.id}/decision`, {
      body: { decision: 'reject', reason: '内容包含违规代考信息' }
    })
    expect(rejected.status).toBe(200)
    expect(rejected.body.status).toBe('rejected')
    const authorViewRejected = await author.communityGet(schoolId, riskyPost.id)
    expect(authorViewRejected.post?.status).toBe('rejected')
    expect(authorViewRejected.post?.rejectionReason).toBe('内容包含违规代考信息')
    const applicantViewRejected = await applicant.communityGet(schoolId, riskyPost.id)
    expect(applicantViewRejected.ok).toBe(false)

    const resubmitted = await author.communityUpdate(schoolId, {
      id: riskyPost.id,
      title: `高数复习搭子 ${marker}`,
      body: '周五晚图书馆三楼一起复习高数，欢迎同学加入。',
      tags: ['高数', '复习'],
      contact: '微信 wx_integration'
    })
    expect(resubmitted.ok).toBe(true)
    expect(resubmitted.post?.status).toBe('pending_review')
    expect(resubmitted.post?.rejectionReason).toBeUndefined()

    const resubmittedItem = await pendingItemFor('post', riskyPost.id, schoolId)
    expect(resubmittedItem.id).not.toBe(riskyItem.id)
    const approved = await adminRequest('POST', `/moderation/${resubmittedItem.id}/decision`, {
      body: { decision: 'approve', reason: '内容符合规范' }
    })
    expect(approved.status).toBe(200)
    expect(approved.body.status).toBe('approved')

    // 3. 广场可见、发起人昵称/学院、联系方式默认仅报名后可见
    const listAfterApprove = await applicant.communityList(schoolId, { q: marker, type: 'study' })
    expect(listAfterApprove.ok).toBe(true)
    expect(listAfterApprove.items.map((item) => item.id)).toContain(riskyPost.id)
    const detailBeforeApply = await applicant.communityGet(schoolId, riskyPost.id)
    expect(detailBeforeApply.post).toMatchObject({
      status: 'published',
      myApplicationStatus: 'none'
    })
    expect(detailBeforeApply.post?.author).toMatchObject({
      nickname: '集成作者',
      college: '计算机学院'
    })
    expect(detailBeforeApply.post?.contact).toBeUndefined()

    // 4. 报名：不可重复申请；仅作者可决定；通过后可见联系方式；名额满不可再申请
    const apply1 = await applicant.communityApply(schoolId, riskyPost.id, '我想加入')
    expect(apply1.ok).toBe(true)
    expect(apply1.application?.status).toBe('pending')
    const duplicateApply = await applicant.communityApply(schoolId, riskyPost.id, '再申请一次')
    expect(duplicateApply.ok).toBe(false)
    expect(duplicateApply.error?.kind).toBe('CONFLICT')
    const apply2 = await applicant2.communityApply(schoolId, riskyPost.id, '我也来')
    expect(apply2.ok).toBe(true)

    const applicantApps = await applicant.communityApplications(schoolId, riskyPost.id, {})
    expect(applicantApps.ok).toBe(false)
    expect(applicantApps.error?.kind).toBe('FORBIDDEN')
    const appList = await author.communityApplications(schoolId, riskyPost.id, {})
    expect(appList.ok).toBe(true)
    expect(appList.items).toHaveLength(2)
    // 申请人自身 ID：通过我的申请列表匹配
    const myApplications = await applicant.communityMyApplications(schoolId, { limit: 20 })
    const myApplication = myApplications.items.find((item) => item.postId === riskyPost.id)
    expect(myApplication?.status).toBe('pending')
    const otherApplication = appList.items.find((item) => item.id !== myApplication?.id)
    expect(otherApplication).toBeTruthy()

    const decideOther = await applicant.communityDecideApplication(
      schoolId,
      otherApplication?.id as string,
      'accept'
    )
    expect(decideOther.ok).toBe(false)
    expect(decideOther.error?.kind).toBe('FORBIDDEN')

    const accepted = await author.communityDecideApplication(
      schoolId,
      myApplication?.id as string,
      'accept',
      '欢迎加入'
    )
    expect(accepted.ok).toBe(true)
    expect(accepted.application?.status).toBe('accepted')
    const decideAgain = await author.communityDecideApplication(
      schoolId,
      myApplication?.id as string,
      'reject'
    )
    expect(decideAgain.ok).toBe(false)
    expect(decideAgain.error?.kind).toBe('CONFLICT')

    const detailAfterAccept = await applicant.communityGet(schoolId, riskyPost.id)
    expect(detailAfterAccept.post?.contact).toBe('微信 wx_integration')
    expect(detailAfterAccept.post?.myApplicationStatus).toBe('accepted')
    const detailStillPending = await applicant2.communityGet(schoolId, riskyPost.id)
    expect(detailStillPending.post?.contact).toBeUndefined()

    // capacity=2：通过第二人后满员，第三人申请与超额通过均 409
    const acceptOther = await author.communityDecideApplication(
      schoolId,
      otherApplication?.id as string,
      'accept'
    )
    expect(acceptOther.ok).toBe(true)
    const applyFull = await applicant3.communityApply(schoolId, riskyPost.id, '还有名额吗')
    expect(applyFull.ok).toBe(false)
    expect(applyFull.error?.kind).toBe('CONFLICT')

    // 移除报名者：申请人收到通知，我的申请状态变 removed
    const removed = await author.communityRemoveApplicant(
      schoolId,
      riskyPost.id,
      otherApplication?.id as string
    )
    expect(removed.ok).toBe(true)
    const removedAgain = await author.communityRemoveApplicant(
      schoolId,
      riskyPost.id,
      otherApplication?.id as string
    )
    expect(removedAgain.ok).toBe(true)
    const applicant2Apps = await applicant2.communityMyApplications(schoolId, { limit: 20 })
    expect(applicant2Apps.items.find((item) => item.postId === riskyPost.id)?.status).toBe('removed')
    const applicant2Notes = await applicant2.notifyList({ limit: 50 })
    expect(applicant2Notes.items.some((item) => item.type === 'application_removed')).toBe(true)

    // 5. 联系方式可见性：公开后未报名者也可见，可随时改回仅报名后可见
    const toPublic = await author.communitySetContactPolicy(schoolId, riskyPost.id, 'public')
    expect(toPublic.post?.contactPolicy).toBe('public')
    const publicDetail = await applicant3.communityGet(schoolId, riskyPost.id)
    expect(publicDetail.post?.contact).toBe('微信 wx_integration')
    const backOnAccept = await author.communitySetContactPolicy(schoolId, riskyPost.id, 'on_accept')
    expect(backOnAccept.post?.contactPolicy).toBe('on_accept')
    const hiddenAgain = await applicant3.communityGet(schoolId, riskyPost.id)
    expect(hiddenAgain.post?.contact).toBeUndefined()

    // 6. 关闭帖子：列表标记已结束，不可再报名
    const closed = await author.communityClose(schoolId, riskyPost.id)
    expect(closed.post?.status).toBe('closed')
    const applyClosed = await applicant3.communityApply(schoolId, riskyPost.id, '来晚了')
    expect(applyClosed.error?.kind).toBe('CONFLICT')
    const closedList = await applicant3.communityList(schoolId, { q: marker })
    expect(closedList.items.find((item) => item.id === riskyPost.id)?.status).toBe('closed')

    // 7. 举报 → 审核队列（targetType=report）→ 下架 → 通知举报人/作者 → 作者申诉 → 恢复发布
    const secondPost = await author.communityCreate(schoolId, {
      type: 'help',
      title: `求助帖 ${marker}`,
      body: '请问图书馆考试周开放时间，谢谢。',
      startsAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
      location: '主校区图书馆',
      capacity: 1,
      contact: 'qq_integration',
      contactPolicy: 'on_accept'
    })
    expect(secondPost.ok).toBe(true)
    const secondItem = await pendingItemFor('post', secondPost.post!.id, schoolId)
    expect(
      (
        await adminRequest('POST', `/moderation/${secondItem.id}/decision`, {
          body: { decision: 'approve', reason: '符合规范' }
        })
      ).status
    ).toBe(200)

    const selfReport = await author.communityReport(schoolId, {
      targetType: 'post',
      targetId: secondPost.post!.id,
      reason: 'spam'
    })
    expect(selfReport.ok).toBe(false)
    expect(selfReport.error?.kind).toBe('BAD_REQUEST')

    const report = await applicant.communityReport(schoolId, {
      targetType: 'post',
      targetId: secondPost.post!.id,
      reason: 'fraud',
      detail: '疑似虚假信息'
    })
    expect(report.ok).toBe(true)
    expect(report.report?.status).toBe('open')
    const duplicateReport = await applicant.communityReport(schoolId, {
      targetType: 'post',
      targetId: secondPost.post!.id,
      reason: 'spam'
    })
    expect(duplicateReport.ok).toBe(false)
    expect(duplicateReport.error?.kind).toBe('CONFLICT')

    const reportItem = await pendingItemFor('report', report.report!.id, schoolId)
    expect(reportItem.matchedRules).toContain('report.reason:fraud')
    expect(reportItem.content.targetPreview).toContain(`求助帖 ${marker}`)
    const takedown = await adminRequest('POST', `/moderation/${reportItem.id}/decision`, {
      body: { decision: 'takedown', reason: '举报成立，内容下架' }
    })
    expect(takedown.status).toBe(200)
    expect(takedown.body.status).toBe('takedown')

    const removedPost = await author.communityGet(schoolId, secondPost.post!.id)
    expect(removedPost.post?.status).toBe('removed')
    const authorNotes = await author.notifyList({ limit: 50 })
    expect(authorNotes.items.some((item) => item.type === 'post_takedown')).toBe(true)
    const reporterNotes = await applicant.notifyList({ limit: 50 })
    expect(reporterNotes.items.some((item) => item.type === 'report_decided')).toBe(true)
    const myReports = await applicant.communityMyReports(schoolId, { limit: 20 })
    const resolvedReport = myReports.items.find((item) => item.id === report.report!.id)
    expect(resolvedReport?.status).toBe('accepted')
    expect(resolvedReport?.resolution).toContain('下架')

    // 8. 申诉：被下架帖子可申诉；重复申诉 409；管理台通过后恢复发布
    const appeal = await author.communityAppeal(
      schoolId,
      secondPost.post!.id,
      '帖子为正常求助，申请复核恢复'
    )
    expect(appeal.ok).toBe(true)
    expect(appeal.appeal?.status).toBe('pending')
    const duplicateAppeal = await author.communityAppeal(
      schoolId,
      secondPost.post!.id,
      '重复申诉理由'
    )
    expect(duplicateAppeal.ok).toBe(false)
    expect(duplicateAppeal.error?.kind).toBe('CONFLICT')

    const appeals = await adminRequest('GET', `/appeals?schoolId=${schoolId}&status=pending`)
    expect(appeals.status).toBe(200)
    expect((appeals.body.items as Array<Record<string, any>>).some((item) => item.id === appeal.appeal?.id)).toBe(true)
    const appealAccepted = await adminRequest(
      'POST',
      `/appeals/${appeal.appeal?.id}/decision`,
      { body: { decision: 'accept', note: '复核通过，恢复发布' } }
    )
    expect(appealAccepted.status).toBe(200)
    expect(appealAccepted.body.status).toBe('accepted')
    const restored = await applicant.communityGet(schoolId, secondPost.post!.id)
    expect(restored.post?.status).toBe('published')
    const authorNotesAfterAppeal = await author.notifyList({ limit: 50 })
    expect(authorNotesAfterAppeal.items.some((item) => item.type === 'appeal_decided')).toBe(true)

    // 9. 举报用户 → 封禁 → 被封禁账号不能再发帖
    const badStatus = await badUser.status()
    expect(badStatus.userId).toBeTruthy()
    const userReport = await applicant.communityReport(schoolId, {
      targetType: 'user',
      targetId: badStatus.userId as string,
      reason: 'abuse',
      detail: '多次发布骚扰内容'
    })
    expect(userReport.ok).toBe(true)
    const userReportItem = await pendingItemFor('report', userReport.report!.id, schoolId)
    const banned = await adminRequest('POST', `/moderation/${userReportItem.id}/decision`, {
      body: { decision: 'ban', reason: '确认违规，封禁账号' }
    })
    expect(banned.status).toBe(200)
    const bannedCreate = await badUser.communityCreate(schoolId, {
      type: 'study',
      title: '封禁后发帖',
      body: '这条帖子不应该创建成功',
      startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      location: '图书馆',
      capacity: 1,
      contact: 'wx_bad'
    })
    expect(bannedCreate.ok).toBe(false)
    expect(bannedCreate.error?.kind).toBe('FORBIDDEN')

    // 10. 审计日志：动作可查，含理由与命中规则，但不含正文全文与联系方式
    const audit = await adminRequest('GET', `/audit-logs?schoolId=${schoolId}&limit=100`)
    expect(audit.status).toBe(200)
    const actions = new Set((audit.body.items as Array<Record<string, any>>).map((item) => item.action))
    expect(actions.has('moderation.reject')).toBe(true)
    expect(actions.has('moderation.approve')).toBe(true)
    expect(actions.has('moderation.takedown')).toBe(true)
    expect(actions.has('moderation.ban')).toBe(true)
    expect(actions.has('appeal.accept')).toBe(true)
    const auditJson = JSON.stringify(audit.body.items)
    expect(auditJson).not.toContain('wx_integration')
    expect(auditJson).not.toContain('13800138000')
    expect(auditJson).not.toContain('请问图书馆考试周开放时间')

    // 11. 通知已读：单条已读 + 全部已读
    const unreadBefore = await applicant3.notifyList({ limit: 50 })
    const firstUnread = unreadBefore.items.find((item) => !item.read)
    if (firstUnread) {
      expect((await applicant3.notifyMarkRead(firstUnread.id)).ok).toBe(true)
    }
    const afterSingle = await applicant3.notifyList({ limit: 50 })
    expect(afterSingle.unread).toBeLessThanOrEqual(unreadBefore.unread)
    const markAll = await applicant3.notifyMarkAllRead()
    expect(markAll.ok).toBe(true)
    const afterAll = await applicant3.notifyList({ limit: 50 })
    expect(afterAll.unread).toBe(0)

    // 12. 发布频率限制（06-A8）：默认 24 小时最多 5 条
    const rateUser = makeClient('rate')
    expect((await rateUser.status()).signedIn).toBe(true)
    for (let index = 1; index <= 5; index += 1) {
      const created = await rateUser.communityCreate(schoolId, {
        type: 'activity',
        title: `限流测试 ${index} ${marker}`,
        body: `第 ${index} 条限流测试帖子`,
        startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        location: '主校区',
        capacity: 1,
        contact: 'wx_rate'
      })
      expect(created.ok).toBe(true)
    }
    const sixth = await rateUser.communityCreate(schoolId, {
      type: 'activity',
      title: `限流测试 6 ${marker}`,
      body: '第 6 条应被限流',
      startsAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      location: '主校区',
      capacity: 1,
      contact: 'wx_rate'
    })
    expect(sixth.ok).toBe(false)
    expect(sixth.error?.kind).toBe('RATE_LIMITED_API')
  }, 90_000)
})
