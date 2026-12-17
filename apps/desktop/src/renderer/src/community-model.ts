/** 搭子广场纯逻辑：文案、表单校验、报名按钮状态与时间解析（供页面与单测复用）。 */

import type {
  ApplicationStatus,
  CommunityPost,
  CommunityPostStatus,
  CommunityPostType,
  ContactPolicy,
  ReportReason,
  ReportTargetType
} from '../../shared/ipc-types'

export const COMMUNITY_TYPE_LABELS: Record<CommunityPostType, string> = {
  study: '学习',
  sport: '运动',
  team: '组队',
  activity: '活动',
  help: '求助'
}

export const COMMUNITY_TYPES: CommunityPostType[] = ['study', 'sport', 'team', 'activity', 'help']

export const CONTACT_POLICY_LABELS: Record<ContactPolicy, string> = {
  on_accept: '仅报名通过后可见',
  public: '公开（同校可见）'
}

export const POST_STATUS_LABELS: Record<CommunityPostStatus, string> = {
  pending_review: '审核中',
  published: '已发布',
  rejected: '未通过',
  removed: '已下架',
  closed: '已结束'
}

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending: '待处理',
  accepted: '已通过',
  rejected: '未通过',
  withdrawn: '已撤回',
  removed: '已移除'
}

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: '垃圾广告',
  abuse: '辱骂骚扰',
  fraud: '诈骗/虚假信息',
  privacy: '泄露隐私',
  inappropriate: '不当内容',
  other: '其他'
}

export const REPORT_TARGET_LABELS: Record<ReportTargetType, string> = {
  post: '帖子',
  user: '用户',
  application: '报名申请'
}

export const REPORT_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  accepted: '已受理',
  rejected: '已驳回',
  closed: '已关闭'
}

export interface CommunityPostFormValues {
  type: CommunityPostType
  title: string
  body: string
  tags: string
  startsAt: string
  location: string
  campusId: string
  capacity: string
  contact: string
  contactPolicy: ContactPolicy
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function toLocalInputValue(date: Date): string {
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function toIsoFromLocalInput(value: string): string | undefined {
  if (!value.trim()) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString()
}

export function isoToLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return toLocalInputValue(date)
}

export function defaultStartsAtInput(now: Date = new Date()): string {
  const next = new Date(now.getTime() + 24 * 60 * 60 * 1000)
  next.setMinutes(0, 0, 0)
  return toLocalInputValue(next)
}

export function parseTags(value: string): string[] {
  const result: string[] = []
  for (const raw of value.split(/[,，、\s]+/)) {
    const tag = raw.trim()
    if (tag && !result.includes(tag)) result.push(tag)
  }
  return result
}

export function validatePostForm(values: CommunityPostFormValues): Record<string, string> {
  const errors: Record<string, string> = {}
  const title = values.title.trim()
  if (title.length < 2 || title.length > 60) errors.title = '标题需为 2～60 个字符'
  const body = values.body.trim()
  if (body.length < 4 || body.length > 1000) errors.body = '说明需为 4～1000 个字符'
  const startsAt = toIsoFromLocalInput(values.startsAt)
  if (!startsAt) errors.startsAt = '请选择有效的活动时间'
  const location = values.location.trim()
  if (!location) errors.location = '请填写地点或校区'
  else if (location.length > 80) errors.location = '地点不能超过 80 个字符'
  const capacity = Number(values.capacity)
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
    errors.capacity = '人数上限需为 1～100 的整数'
  }
  const contact = values.contact.trim()
  if (contact.length < 2 || contact.length > 80) errors.contact = '联系方式需为 2～80 个字符'
  const tags = parseTags(values.tags)
  if (tags.length > 5) errors.tags = '标签最多 5 个'
  else if (tags.some((tag) => tag.length > 16)) errors.tags = '单个标签不能超过 16 个字符'
  return errors
}

export function remainingSlots(post: Pick<CommunityPost, 'capacity' | 'acceptedCount'>): number {
  return Math.max(0, post.capacity - post.acceptedCount)
}

export interface ApplyState {
  allowed: boolean
  label: string
}

/** 详情页报名按钮状态（06-A3～A6）：未登录、自己的帖子、审核中、已申请、已满、已结束等。 */
export function applyState(
  post: CommunityPost,
  viewerId: string | undefined
): ApplyState {
  if (!viewerId) return { allowed: false, label: '登录后可报名' }
  if (post.author.id === viewerId) return { allowed: false, label: '我的帖子' }
  if (post.status === 'pending_review') return { allowed: false, label: '审核中' }
  if (post.status === 'rejected') return { allowed: false, label: '未通过审核' }
  if (post.status === 'removed') return { allowed: false, label: '已下架' }
  if (post.status === 'closed') return { allowed: false, label: '已结束' }
  switch (post.myApplicationStatus) {
    case 'pending':
      return { allowed: false, label: '已申请，等待发起人处理' }
    case 'accepted':
      return { allowed: false, label: '已报名成功' }
    case 'rejected':
      return { allowed: false, label: '申请未通过' }
    case 'removed':
      return { allowed: false, label: '已被移出' }
    default:
      break
  }
  if (remainingSlots(post) <= 0) return { allowed: false, label: '已满' }
  return { allowed: true, label: '申请加入' }
}

/** 从通知 link（如 /community/posts/<uuid>）解析帖子 ID。 */
export function parseNotificationPostId(link?: string): string | undefined {
  if (!link) return undefined
  const match = /^\/community\/posts\/([0-9a-fA-F-]{36})$/.exec(link)
  return match?.[1]
}

export function notificationTone(type: string): 'emerald' | 'amber' | 'rose' | 'slate' {
  if (type === 'post_approved' || type === 'application_decided' || type === 'appeal_decided') {
    return 'emerald'
  }
  if (type === 'post_rejected' || type === 'post_takedown' || type === 'application_removed') {
    return 'rose'
  }
  if (type === 'application_created' || type === 'post_closed') return 'amber'
  return 'slate'
}
