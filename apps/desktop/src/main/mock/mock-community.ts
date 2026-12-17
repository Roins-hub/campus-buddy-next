/** 桌面端 mock 社区后端（离线演示与单测）：内存存储 + 模拟机审。

 * mock 环境没有真实管理员，因此模拟“机审 + 自动人工复核”：
 * - 命中违规词的帖子自动置为 rejected（可修改重提或申诉，申诉保持待处理）；
 * - 其余帖子自动置为 published。真实控制面一律先审后发（pending_review）。
 */

import { randomUUID } from 'node:crypto'

import { describeError } from '../../shared/errors'
import type {
  AppealResult,
  Application,
  ApplicationListResult,
  ApplicationResult,
  ApplicationStatus,
  ApplicationWithApplicant,
  CommunityAppeal,
  CommunityListQuery,
  CommunityListResult,
  CommunityMineQuery,
  CommunityPost,
  CommunityPostInput,
  CommunityPostResult,
  CommunityPostStatus,
  CommunityPostUpdateInput,
  CommunityReportItem,
  ContactPolicy,
  MarkAllReadResult,
  MyApplicationListResult,
  NotificationItem,
  NotificationListResult,
  OkErrorResult,
  PublicUserResult,
  ReportListResult,
  ReportReason,
  ReportResult,
  ReportTargetType,
  UserProfileResult,
  WireError
} from '../../shared/ipc-types'

const RISKY_WORDS = ['代考', '替考', '刷单', '赌博', '色情']

interface PostRecord {
  id: string
  schoolId: string
  authorId: string
  type: CommunityPost['type']
  title: string
  body: string
  tags: string[]
  startsAt: string
  location: string
  campusId?: string
  capacity: number
  contact: string
  contactPolicy: ContactPolicy
  status: CommunityPostStatus
  rejectionReason?: string
  createdAt: string
  updatedAt: string
}

function fail<T extends { ok: boolean }>(base: T, kind: string, message?: string): T {
  const wire: WireError = {
    kind,
    message: message ?? describeError({ kind }),
    retryable: false
  }
  return { ...base, ok: false, error: wire }
}

function nowIso(): string {
  return new Date().toISOString()
}

export class MockCommunityBackend {
  private nickname?: string
  private college?: string
  private readonly posts: PostRecord[] = []
  private readonly applications: Application[] = []
  private readonly reports: CommunityReportItem[] = []
  private readonly appeals: CommunityAppeal[] = []
  private readonly notifications: NotificationItem[] = []

  constructor(private readonly userIdProvider: () => string) {}

  /** 账号删除后清空内存数据（mock 演示环境）。 */
  reset(): void {
    this.nickname = undefined
    this.college = undefined
    this.posts.length = 0
    this.applications.length = 0
    this.reports.length = 0
    this.appeals.length = 0
    this.notifications.length = 0
  }

  private profile(): { nickname: string; college?: string } {
    if (!this.nickname) {
      const raw = this.userIdProvider().replace(/-/g, '').slice(0, 4).toUpperCase() || 'DEMO'
      this.nickname = `同学-${raw}`
    }
    return { nickname: this.nickname, college: this.college }
  }

  private autoReview(input: {
    title: string
    body: string
    tags?: string[]
    contact: string
  }): { status: CommunityPostStatus; rejectionReason?: string } {
    const haystack = `${input.title} ${input.body} ${(input.tags ?? []).join(' ')} ${input.contact}`
    const hit = RISKY_WORDS.find((word) => haystack.includes(word))
    if (hit) {
      return {
        status: 'rejected',
        rejectionReason: `内容包含违规词「${hit}」（演示环境机审拦截）`
      }
    }
    return { status: 'published' }
  }

  private notify(
    type: string,
    title: string,
    body: string,
    link?: string
  ): void {
    this.notifications.unshift({
      id: randomUUID(),
      type,
      title,
      body,
      read: false,
      ...(link ? { link } : {}),
      createdAt: nowIso()
    })
  }

  private toPost(record: PostRecord, viewerId: string): CommunityPost {
    const profile = this.profile()
    const app = this.applications.find(
      (item) => item.postId === record.id && item.applicantId === viewerId
    )
    const accepted = this.applications.filter(
      (item) => item.postId === record.id && item.status === 'accepted'
    ).length
    const total = this.applications.filter((item) => item.postId === record.id).length
    const appeal = [...this.appeals].reverse().find((item) => item.postId === record.id)
    const publishedOrClosed = record.status === 'published' || record.status === 'closed'
    const contactVisible =
      viewerId === record.authorId ||
      (record.contactPolicy === 'public' && publishedOrClosed) ||
      (app?.status === 'accepted' && publishedOrClosed)
    return {
      id: record.id,
      schoolId: record.schoolId,
      author: {
        id: record.authorId,
        nickname: profile.nickname,
        ...(profile.college ? { college: profile.college } : {})
      },
      type: record.type,
      title: record.title,
      body: record.body,
      tags: [...record.tags],
      startsAt: record.startsAt,
      location: record.location,
      ...(record.campusId ? { campusId: record.campusId } : {}),
      capacity: record.capacity,
      acceptedCount: accepted,
      applicationCount: total,
      contactPolicy: record.contactPolicy,
      ...(contactVisible ? { contact: record.contact } : {}),
      status: record.status,
      ...(viewerId === record.authorId && record.status === 'rejected' && record.rejectionReason
        ? { rejectionReason: record.rejectionReason }
        : {}),
      ...(viewerId === record.authorId && appeal ? { appealStatus: appeal.status } : {}),
      myApplicationStatus: app ? (app.status === 'withdrawn' ? 'none' : app.status) : 'none',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    }
  }

  async communityList(schoolId: string, query: CommunityListQuery): Promise<CommunityListResult> {
    const viewerId = this.userIdProvider()
    const needle = query.q?.trim().toLowerCase() ?? ''
    const items = this.posts
      .filter((record) => record.schoolId === schoolId)
      .filter((record) => record.status === 'published' || record.status === 'closed')
      .filter((record) => !query.type || record.type === query.type)
      .filter((record) => !query.campusId || record.campusId === query.campusId)
      .filter(
        (record) =>
          !needle ||
          `${record.title} ${record.body} ${record.tags.join(' ')}`.toLowerCase().includes(needle)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, query.limit ?? 20)
      .map((record) => this.toPost(record, viewerId))
    return { ok: true, items }
  }

  async communityMine(schoolId: string, query: CommunityMineQuery): Promise<CommunityListResult> {
    const viewerId = this.userIdProvider()
    const items = this.posts
      .filter((record) => record.schoolId === schoolId && record.authorId === viewerId)
      .filter((record) => !query.status || record.status === query.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, query.limit ?? 20)
      .map((record) => this.toPost(record, viewerId))
    return { ok: true, items }
  }

  async communityGet(schoolId: string, id: string): Promise<CommunityPostResult> {
    const viewerId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === id && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as CommunityPostResult, 'NOT_FOUND', '帖子不存在')
    if (
      record.authorId !== viewerId &&
      record.status !== 'published' &&
      record.status !== 'closed'
    ) {
      return fail({ ok: false } as CommunityPostResult, 'NOT_FOUND', '帖子不存在')
    }
    return { ok: true, post: this.toPost(record, viewerId) }
  }

  async communityCreate(schoolId: string, input: CommunityPostInput): Promise<CommunityPostResult> {
    const userId = this.userIdProvider()
    const now = nowIso()
    const review = this.autoReview(input)
    const record: PostRecord = {
      id: randomUUID(),
      schoolId,
      authorId: userId,
      type: input.type,
      title: input.title.trim(),
      body: input.body.trim(),
      tags: input.tags ?? [],
      startsAt: input.startsAt,
      location: input.location.trim(),
      ...(input.campusId ? { campusId: input.campusId } : {}),
      capacity: input.capacity,
      contact: input.contact.trim(),
      contactPolicy: input.contactPolicy ?? 'on_accept',
      status: review.status,
      ...(review.rejectionReason ? { rejectionReason: review.rejectionReason } : {}),
      createdAt: now,
      updatedAt: now
    }
    this.posts.push(record)
    if (review.status === 'rejected') {
      this.notify('post_rejected', '帖子未通过审核', record.rejectionReason ?? '', `/community/posts/${record.id}`)
    } else {
      this.notify('post_approved', '帖子审核通过', `《${record.title}》已发布到搭子广场`, `/community/posts/${record.id}`)
    }
    return { ok: true, post: this.toPost(record, userId) }
  }

  async communityUpdate(
    schoolId: string,
    input: CommunityPostUpdateInput
  ): Promise<CommunityPostResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === input.id && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as CommunityPostResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as CommunityPostResult, 'FORBIDDEN', '仅帖子作者可修改')
    }
    if (record.status !== 'pending_review' && record.status !== 'rejected') {
      return fail({ ok: false } as CommunityPostResult, 'CONFLICT', '仅待审核或已驳回的帖子可修改并重新提交')
    }
    if (input.type !== undefined) record.type = input.type
    if (input.title !== undefined) record.title = input.title.trim()
    if (input.body !== undefined) record.body = input.body.trim()
    if (input.tags !== undefined) record.tags = input.tags
    if (input.startsAt !== undefined) record.startsAt = input.startsAt
    if (input.location !== undefined) record.location = input.location.trim()
    if (input.campusId !== undefined) {
      record.campusId = input.campusId.trim() || undefined
    }
    if (input.capacity !== undefined) record.capacity = input.capacity
    if (input.contact !== undefined) record.contact = input.contact.trim()
    if (input.contactPolicy !== undefined) record.contactPolicy = input.contactPolicy
    const review = this.autoReview(record)
    record.status = review.status
    record.rejectionReason = review.rejectionReason
    record.updatedAt = nowIso()
    if (review.status === 'rejected') {
      this.notify('post_rejected', '帖子未通过审核', record.rejectionReason ?? '', `/community/posts/${record.id}`)
    } else {
      this.notify('post_approved', '帖子审核通过', `《${record.title}》已发布到搭子广场`, `/community/posts/${record.id}`)
    }
    return { ok: true, post: this.toPost(record, userId) }
  }

  async communitySetContactPolicy(
    schoolId: string,
    id: string,
    contactPolicy: ContactPolicy
  ): Promise<CommunityPostResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === id && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as CommunityPostResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as CommunityPostResult, 'FORBIDDEN', '仅帖子作者可修改')
    }
    if (record.status === 'removed') {
      return fail({ ok: false } as CommunityPostResult, 'CONFLICT', '已下架帖子不可修改联系方式可见性')
    }
    record.contactPolicy = contactPolicy
    record.updatedAt = nowIso()
    return { ok: true, post: this.toPost(record, userId) }
  }

  async communityClose(schoolId: string, id: string): Promise<CommunityPostResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === id && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as CommunityPostResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as CommunityPostResult, 'FORBIDDEN', '仅帖子作者可关闭')
    }
    if (record.status !== 'published') {
      return fail({ ok: false } as CommunityPostResult, 'CONFLICT', '仅已发布的帖子可关闭')
    }
    record.status = 'closed'
    record.updatedAt = nowIso()
    return { ok: true, post: this.toPost(record, userId) }
  }

  async communityAppeal(schoolId: string, id: string, reason: string): Promise<AppealResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === id && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as AppealResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as AppealResult, 'FORBIDDEN', '仅帖子作者可申诉')
    }
    if (record.status !== 'rejected' && record.status !== 'removed') {
      return fail({ ok: false } as AppealResult, 'CONFLICT', '仅被驳回或下架的帖子可申诉')
    }
    const existing = this.appeals.find(
      (item) => item.postId === record.id && (item.status === 'pending' || item.status === 'accepted')
    )
    if (existing) {
      return fail({ ok: false } as AppealResult, 'CONFLICT', '该帖子已提交申诉或申诉已通过')
    }
    const appeal: CommunityAppeal = {
      id: randomUUID(),
      postId: record.id,
      status: 'pending',
      reason,
      postTitle: record.title,
      postStatus: record.status,
      createdAt: nowIso()
    }
    this.appeals.push(appeal)
    return { ok: true, appeal }
  }

  async communityApplications(
    schoolId: string,
    postId: string,
    query: { status?: ApplicationStatus; cursor?: string; limit?: number }
  ): Promise<ApplicationListResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === postId && item.schoolId === schoolId)
    if (!record) return fail({ ok: false, items: [] } as ApplicationListResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false, items: [] } as ApplicationListResult, 'FORBIDDEN', '仅帖子作者可查看报名列表')
    }
    const profile = this.profile()
    const items: ApplicationWithApplicant[] = this.applications
      .filter((item) => item.postId === postId)
      .filter((item) => !query.status || item.status === query.status)
      .map((item) => ({
        ...item,
        applicantNickname: profile.nickname,
        ...(profile.college ? { applicantCollege: profile.college } : {})
      }))
    return { ok: true, items }
  }

  async communityApply(
    schoolId: string,
    postId: string,
    message: string
  ): Promise<ApplicationResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === postId && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as ApplicationResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId === userId) {
      return fail({ ok: false } as ApplicationResult, 'BAD_REQUEST', '不能申请自己的帖子')
    }
    if (record.status === 'closed') {
      return fail({ ok: false } as ApplicationResult, 'CONFLICT', '帖子已结束，不可再报名')
    }
    if (record.status !== 'published') {
      return fail({ ok: false } as ApplicationResult, 'NOT_FOUND', '帖子不存在')
    }
    if (this.applications.some((item) => item.postId === postId && item.applicantId === userId)) {
      return fail({ ok: false } as ApplicationResult, 'CONFLICT', '已申请过该帖子，不可重复申请')
    }
    const accepted = this.applications.filter(
      (item) => item.postId === postId && item.status === 'accepted'
    ).length
    if (accepted >= record.capacity) {
      return fail({ ok: false } as ApplicationResult, 'CONFLICT', '名额已满，无法再报名')
    }
    const application: Application = {
      id: randomUUID(),
      postId,
      applicantId: userId,
      message,
      status: 'pending',
      createdAt: nowIso()
    }
    this.applications.push(application)
    return { ok: true, application }
  }

  async communityDecideApplication(
    _schoolId: string,
    applicationId: string,
    decision: 'accept' | 'reject',
    note?: string
  ): Promise<ApplicationResult> {
    const userId = this.userIdProvider()
    const application = this.applications.find((item) => item.id === applicationId)
    if (!application) return fail({ ok: false } as ApplicationResult, 'NOT_FOUND', '报名申请不存在')
    const record = this.posts.find((item) => item.id === application.postId)
    if (!record) return fail({ ok: false } as ApplicationResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as ApplicationResult, 'FORBIDDEN', '仅帖子作者可处理报名申请')
    }
    if (application.status !== 'pending') {
      return fail({ ok: false } as ApplicationResult, 'CONFLICT', '该报名申请已处理')
    }
    if (record.status !== 'published') {
      return fail({ ok: false } as ApplicationResult, 'CONFLICT', '帖子已关闭或不可处理报名')
    }
    if (decision === 'accept') {
      const accepted = this.applications.filter(
        (item) => item.postId === record.id && item.status === 'accepted'
      ).length
      if (accepted >= record.capacity) {
        return fail({ ok: false } as ApplicationResult, 'CONFLICT', '名额已满，无法再通过申请')
      }
      application.status = 'accepted'
    } else {
      application.status = 'rejected'
    }
    application.note = note?.trim() || undefined
    application.decidedAt = nowIso()
    return { ok: true, application }
  }

  async communityRemoveApplicant(
    schoolId: string,
    postId: string,
    applicationId: string
  ): Promise<OkErrorResult> {
    const userId = this.userIdProvider()
    const record = this.posts.find((item) => item.id === postId && item.schoolId === schoolId)
    if (!record) return fail({ ok: false } as OkErrorResult, 'NOT_FOUND', '帖子不存在')
    if (record.authorId !== userId) {
      return fail({ ok: false } as OkErrorResult, 'FORBIDDEN', '仅帖子作者可移除报名者')
    }
    const application = this.applications.find(
      (item) => item.id === applicationId && item.postId === postId
    )
    if (!application) return fail({ ok: false } as OkErrorResult, 'NOT_FOUND', '报名申请不存在')
    if (application.status === 'removed') return { ok: true }
    if (application.status !== 'pending' && application.status !== 'accepted') {
      return fail({ ok: false } as OkErrorResult, 'CONFLICT', '该申请已结束，无法移除')
    }
    application.status = 'removed'
    application.decidedAt = nowIso()
    return { ok: true }
  }

  async communityMyApplications(
    schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<MyApplicationListResult> {
    const userId = this.userIdProvider()
    const items = this.applications
      .filter((item) => item.applicantId === userId)
      .map((item) => {
        const record = this.posts.find(
          (post) => post.id === item.postId && post.schoolId === schoolId
        )
        return record ? { ...item, post: this.toPost(record, userId) } : undefined
      })
      .filter((item): item is NonNullable<typeof item> => item !== undefined)
      .slice(0, query.limit ?? 20)
    return { ok: true, items }
  }

  async communityReport(
    _schoolId: string,
    input: {
      targetType: ReportTargetType
      targetId: string
      reason: ReportReason
      detail?: string
    }
  ): Promise<ReportResult> {
    const userId = this.userIdProvider()
    if (input.targetType === 'user' && input.targetId === userId) {
      return fail({ ok: false } as ReportResult, 'BAD_REQUEST', '不能举报自己')
    }
    const target =
      input.targetType === 'post'
        ? this.posts.find((item) => item.id === input.targetId)
        : input.targetType === 'application'
          ? this.applications.find((item) => item.id === input.targetId)
          : undefined
    if (input.targetType === 'post' && target && 'authorId' in target && target.authorId === userId) {
      return fail({ ok: false } as ReportResult, 'BAD_REQUEST', '不能举报自己的帖子')
    }
    if (input.targetType === 'application' && target && 'applicantId' in target && target.applicantId === userId) {
      return fail({ ok: false } as ReportResult, 'BAD_REQUEST', '不能举报自己的报名申请')
    }
    if (!target) {
      return fail({ ok: false } as ReportResult, 'NOT_FOUND', '举报目标不存在')
    }
    const duplicate = this.reports.find(
      (item) =>
        item.targetType === input.targetType &&
        item.targetId === input.targetId &&
        (item.status === 'open' || item.status === 'accepted')
    )
    if (duplicate) {
      return fail({ ok: false } as ReportResult, 'CONFLICT', '你已举报过该目标，请等待处理结果')
    }
    const report: CommunityReportItem = {
      id: randomUUID(),
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      status: 'open',
      createdAt: nowIso()
    }
    this.reports.push(report)
    return { ok: true, report }
  }

  async communityMyReports(
    _schoolId: string,
    query: { cursor?: string; limit?: number }
  ): Promise<ReportListResult> {
    return { ok: true, items: this.reports.slice(0, query.limit ?? 20) }
  }

  async communityGetProfile(): Promise<UserProfileResult> {
    const profile = this.profile()
    return {
      ok: true,
      profile: {
        userId: this.userIdProvider(),
        nickname: profile.nickname,
        ...(profile.college ? { college: profile.college } : {})
      }
    }
  }

  async communityUpdateProfile(input: {
    nickname?: string
    college?: string
  }): Promise<UserProfileResult> {
    if (input.nickname !== undefined) {
      const trimmed = input.nickname.trim()
      if (trimmed.length < 2 || trimmed.length > 16) {
        return fail({ ok: false } as UserProfileResult, 'VALIDATION_FAILED', '昵称长度为 2～16 个字符')
      }
      this.nickname = trimmed
    }
    if (input.college !== undefined) {
      const trimmed = input.college.trim()
      this.college = trimmed || undefined
    }
    return await this.communityGetProfile()
  }

  async communityGetUser(_schoolId: string, userId: string): Promise<PublicUserResult> {
    if (userId !== this.userIdProvider()) {
      return fail({ ok: false } as PublicUserResult, 'NOT_FOUND', '用户不存在')
    }
    const profile = this.profile()
    return {
      ok: true,
      user: {
        id: userId,
        nickname: profile.nickname,
        ...(profile.college ? { college: profile.college } : {})
      }
    }
  }

  async notifyList(query: {
    unreadOnly?: boolean
    cursor?: string
    limit?: number
  }): Promise<NotificationListResult> {
    const all = this.notifications
    const filtered = query.unreadOnly ? all.filter((item) => !item.read) : all
    const items = filtered.slice(0, query.limit ?? 50)
    const unread = all.filter((item) => !item.read).length
    return { ok: true, items, unread }
  }

  async notifyMarkRead(id: string): Promise<OkErrorResult> {
    const item = this.notifications.find((notification) => notification.id === id)
    if (!item) return fail({ ok: false } as OkErrorResult, 'NOT_FOUND', '通知不存在')
    item.read = true
    return { ok: true }
  }

  async notifyMarkAllRead(): Promise<MarkAllReadResult> {
    let updated = 0
    for (const item of this.notifications) {
      if (!item.read) {
        item.read = true
        updated += 1
      }
    }
    return { ok: true, updated }
  }
}
