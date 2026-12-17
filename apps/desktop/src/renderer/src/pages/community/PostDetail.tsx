import { useCallback, useEffect, useState, type JSX } from 'react'

import type {
  ApplicationWithApplicant,
  CommunityPost,
  ContactPolicy,
  PublicUserProfile,
  ReportReason,
  ReportTargetType,
  SchoolItem,
  WireError
} from '../../../../shared/ipc-types'
import {
  APPLICATION_STATUS_LABELS,
  CONTACT_POLICY_LABELS,
  COMMUNITY_TYPE_LABELS,
  POST_STATUS_LABELS,
  REPORT_REASON_LABELS,
  REPORT_TARGET_LABELS,
  applyState,
  formatDateTime,
  remainingSlots
} from '../../community-model'
import {
  Badge,
  btnDanger,
  btnPrimary,
  btnSecondary,
  Card,
  EmptyState,
  ErrorNotice,
  inputCls
} from '../../ui'

interface PostDetailProps {
  postId: string
  school: SchoolItem
  viewerId?: string
  onBack: () => void
  onEdit: (post: CommunityPost) => void
  onChanged: () => void
}

function postStatusTone(status: CommunityPost['status']): 'slate' | 'emerald' | 'amber' | 'rose' {
  if (status === 'published') return 'emerald'
  if (status === 'pending_review' || status === 'closed') return 'amber'
  if (status === 'rejected' || status === 'removed') return 'rose'
  return 'slate'
}

function applicationTone(
  status: ApplicationWithApplicant['status']
): 'slate' | 'emerald' | 'amber' | 'rose' {
  if (status === 'accepted') return 'emerald'
  if (status === 'pending') return 'amber'
  if (status === 'rejected' || status === 'removed') return 'rose'
  return 'slate'
}

const labelCls = 'mb-1 block text-xs text-slate-400'

/** 帖子详情：发起人展示（昵称/学院）、联系方式可见性、报名/决定/移除/关闭/申诉/举报。 */
export function PostDetail({
  postId,
  school,
  viewerId,
  onBack,
  onEdit,
  onChanged
}: PostDetailProps): JSX.Element {
  const api = window.campusBuddy
  const [post, setPost] = useState<CommunityPost | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<WireError | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [applications, setApplications] = useState<ApplicationWithApplicant[]>([])
  const [decisionNote, setDecisionNote] = useState('')
  const [policyDraft, setPolicyDraft] = useState<ContactPolicy>('on_accept')
  const [applyOpen, setApplyOpen] = useState(false)
  const [applyMessage, setApplyMessage] = useState('')
  const [appealOpen, setAppealOpen] = useState(false)
  const [appealReason, setAppealReason] = useState('')
  const [reportTarget, setReportTarget] = useState<{
    type: ReportTargetType
    id: string
    label: string
  } | null>(null)
  const [reportReason, setReportReason] = useState<ReportReason>('spam')
  const [reportDetail, setReportDetail] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [authorProfile, setAuthorProfile] = useState<PublicUserProfile | null>(null)

  const loadAll = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const response = await api.community.get({ id: postId })
      if (!response.ok || !response.post) {
        setPost(null)
        setError(response.error ?? { kind: 'NOT_FOUND', message: '帖子不存在', retryable: false })
        return
      }
      setPost(response.post)
      setPolicyDraft(response.post.contactPolicy)
      if (response.post.author.id === viewerId) {
        const list = await api.community.applications({ postId: response.post.id, limit: 50 })
        setApplications(list.ok ? list.items : [])
      } else {
        setApplications([])
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '加载帖子失败，请稍后重试', retryable: true })
    } finally {
      setLoading(false)
    }
  }, [api, postId, viewerId])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const runAction = async <T extends { ok: boolean; error?: WireError }>(
    action: () => Promise<T>,
    onOk: (result: T) => Promise<void> | void
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await action()
      if (!result.ok) {
        setError(result.error ?? { kind: 'INTERNAL', message: '操作失败，请稍后重试', retryable: true })
        return
      }
      await onOk(result)
    } catch {
      setError({ kind: 'INTERNAL', message: '操作失败，请稍后重试', retryable: true })
    } finally {
      setBusy(false)
    }
  }

  if (loading && !post) {
    return (
      <div>
        <button type="button" className={`${btnSecondary} mb-4`} onClick={onBack}>
          返回
        </button>
        <Card>正在加载帖子…</Card>
      </div>
    )
  }

  if (!post) {
    return (
      <div>
        <button type="button" className={`${btnSecondary} mb-4`} onClick={onBack}>
          返回
        </button>
        <ErrorNotice error={error ?? { kind: 'NOT_FOUND', message: '帖子不存在', retryable: false }} />
      </div>
    )
  }

  const isAuthor = Boolean(viewerId) && post.author.id === viewerId
  const apply = applyState(post, viewerId)
  const campusName = school.campuses.find((campus) => campus.id === post.campusId)?.name
  const appealEditable =
    post.status === 'rejected' || post.status === 'removed'
      ? post.appealStatus !== 'pending' && post.appealStatus !== 'accepted'
      : false

  const toggleContactPolicy = (): Promise<void> =>
    runAction(
      () => api.community.setContactPolicy({ id: post.id, contactPolicy: policyDraft }),
      async (result) => {
        if (result.post) setPost(result.post)
        setNotice('联系方式可见性已更新')
        onChanged()
      }
    )

  const closePost = (): Promise<void> =>
    runAction(
      () => api.community.close({ id: post.id }),
      async (result) => {
        if (result.post) setPost(result.post)
        setNotice('帖子已关闭，列表将标记为「已结束」，不再接受报名')
        onChanged()
      }
    )

  const submitAppeal = async (): Promise<void> => {
    const reason = appealReason.trim()
    if (reason.length < 4) {
      setError({ kind: 'VALIDATION_FAILED', message: '申诉理由至少 4 个字符', retryable: false })
      return
    }
    await runAction(
      () => api.community.appeal({ id: post.id, reason }),
      async () => {
        setAppealOpen(false)
        setAppealReason('')
        setNotice('申诉已提交，等待管理员复核，结果会通过站内通知告知')
        await loadAll()
        onChanged()
      }
    )
  }

  const submitApply = async (): Promise<void> => {
    const message = applyMessage.trim()
    if (!message) {
      setError({ kind: 'VALIDATION_FAILED', message: '请填写申请留言', retryable: false })
      return
    }
    await runAction(
      () => api.community.apply({ postId: post.id, message }),
      async () => {
        setApplyOpen(false)
        setApplyMessage('')
        setNotice('报名申请已提交，等待发起人处理，结果会通过站内通知告知')
        await loadAll()
        onChanged()
      }
    )
  }

  const decideApplication = (
    applicationId: string,
    decision: 'accept' | 'reject'
  ): Promise<void> =>
    runAction(
      () =>
        api.community.decideApplication({
          applicationId,
          decision,
          note: decisionNote.trim() || undefined
        }),
      async () => {
        setDecisionNote('')
        setNotice(decision === 'accept' ? '已通过该报名申请' : '已拒绝该报名申请')
        await loadAll()
        onChanged()
      }
    )

  const removeApplicant = (applicationId: string): Promise<void> =>
    runAction(
      () => api.community.removeApplicant({ postId: post.id, applicationId }),
      async () => {
        setNotice('已移除该报名者并发送通知')
        await loadAll()
        onChanged()
      }
    )

  const submitReport = async (): Promise<void> => {
    if (!reportTarget) return
    await runAction(
      () =>
        api.community.report({
          targetType: reportTarget.type,
          targetId: reportTarget.id,
          reason: reportReason,
          detail: reportDetail.trim() || undefined
        }),
      async () => {
        setReportTarget(null)
        setReportDetail('')
        setReportReason('spam')
        setNotice('举报已提交，处理结果会通过站内通知回执')
      }
    )
  }

  const openAuthorProfile = async (): Promise<void> => {
    setError(null)
    try {
      const response = await api.community.getUser({ userId: post.author.id })
      if (response.ok && response.user) {
        setAuthorProfile(response.user)
        setProfileOpen(true)
      } else {
        setError(response.error ?? { kind: 'NOT_FOUND', message: '无法加载作者资料', retryable: false })
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '无法加载作者资料', retryable: true })
    }
  }

  const infoRow = (label: string, value: string): JSX.Element => (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-200">{value}</dd>
    </div>
  )

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <button type="button" className={btnSecondary} onClick={onBack}>
          返回列表
        </button>
        <span className="text-xs text-slate-500">帖子 ID：{post.id.slice(0, 8)}…</span>
      </div>

      {notice ? (
        <div className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="mb-4">
          <ErrorNotice error={error} />
        </div>
      ) : null}

      {isAuthor && post.status === 'pending_review' ? (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          帖子正在审核中，审核通过前仅你本人可见；通过后会出现在广场列表。
        </div>
      ) : null}
      {isAuthor && post.status === 'rejected' ? (
        <div className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          未通过审核：{post.rejectionReason ?? '内容不符合规范'}
          <span className="ml-2 text-xs text-rose-300/80">可修改后重新提交审核，或提交申诉。</span>
        </div>
      ) : null}
      {isAuthor && post.status === 'removed' ? (
        <div className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          该帖子已被下架{post.appealStatus ? '；申诉状态：' + post.appealStatus : ''}。
          如对处置有异议可提交申诉。
        </div>
      ) : null}
      {isAuthor && post.appealStatus && post.status !== 'removed' ? (
        <div className="mb-4 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-slate-300">
          最近一次申诉状态：{post.appealStatus === 'pending' ? '待处理' : post.appealStatus === 'accepted' ? '已通过' : '未通过'}
        </div>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[post.type]}</Badge>
          <Badge tone={postStatusTone(post.status)}>{POST_STATUS_LABELS[post.status]}</Badge>
          {post.myApplicationStatus !== 'none' ? (
            <Badge tone={post.myApplicationStatus === 'accepted' ? 'emerald' : 'slate'}>
              我的报名：{APPLICATION_STATUS_LABELS[post.myApplicationStatus]}
            </Badge>
          ) : null}
          {post.tags.map((tag) => (
            <span
              key={tag}
              className="rounded bg-white/5 px-2 py-0.5 text-xs text-slate-400"
            >
              #{tag}
            </span>
          ))}
        </div>
        <h3 className="mt-3 text-xl font-semibold text-slate-50">{post.title}</h3>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-300">{post.body}</p>

        <dl className="mt-4 grid gap-3 rounded-xl border border-white/10 bg-slate-950/40 p-4 sm:grid-cols-2">
          {infoRow('活动时间', formatDateTime(post.startsAt))}
          {infoRow('地点', `${post.location}${campusName ? `（${campusName}）` : ''}`)}
          {infoRow(
            '人数',
            `已报名 ${post.acceptedCount} / ${post.capacity}，剩余 ${remainingSlots(post)} 个名额`
          )}
          {infoRow('联系方式可见性', CONTACT_POLICY_LABELS[post.contactPolicy])}
          <div>
            <dt className="text-xs text-slate-500">发起人</dt>
            <dd className="mt-0.5 flex items-center gap-2 text-sm text-slate-200">
              <span>
                {post.author.nickname}
                {post.author.college ? ` · ${post.author.college}` : ' · 学院未填写'}
              </span>
              <button
                type="button"
                className="text-xs text-emerald-300 hover:text-emerald-200"
                onClick={() => void openAuthorProfile()}
              >
                查看资料
              </button>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">联系方式</dt>
            <dd className="mt-0.5 text-sm text-slate-200">
              {post.contact ? (
                <span className="rounded bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-200">
                  {post.contact}
                </span>
              ) : (
                <span className="text-slate-400">
                  {post.contactPolicy === 'public'
                    ? '发起人选择公开，待审核通过或报名通过后可见'
                    : '仅发起人与报名通过者可见'}
                </span>
              )}
            </dd>
          </div>
        </dl>

        {profileOpen && authorProfile ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-slate-950/50 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-100">{authorProfile.nickname}</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  学院：{authorProfile.college ?? '未填写'}（不展示学号与邮箱）
                </p>
              </div>
              <div className="flex items-center gap-2">
                {authorProfile.id !== viewerId ? (
                  <button
                    type="button"
                    className={btnDanger}
                    onClick={() => {
                      setReportTarget({
                        type: 'user',
                        id: authorProfile.id,
                        label: `${authorProfile.nickname} 的主页`
                      })
                      setProfileOpen(false)
                    }}
                  >
                    举报该用户
                  </button>
                ) : null}
                <button type="button" className={btnSecondary} onClick={() => setProfileOpen(false)}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {isAuthor ? (
            <>
              {post.status === 'pending_review' || post.status === 'rejected' ? (
                <button type="button" className={btnPrimary} onClick={() => onEdit(post)}>
                  编辑重提
                </button>
              ) : null}
              {post.status === 'published' ? (
                <button
                  type="button"
                  className={btnDanger}
                  disabled={busy}
                  onClick={() => void closePost()}
                >
                  关闭帖子
                </button>
              ) : null}
              {post.status !== 'removed' ? (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="联系方式可见性"
                    className="rounded-lg border border-white/10 bg-slate-900/70 px-2 py-2 text-xs text-slate-100"
                    value={policyDraft}
                    onChange={(event) => setPolicyDraft(event.target.value as ContactPolicy)}
                  >
                    <option value="on_accept">{CONTACT_POLICY_LABELS.on_accept}</option>
                    <option value="public">{CONTACT_POLICY_LABELS.public}</option>
                  </select>
                  <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy || policyDraft === post.contactPolicy}
                    onClick={() => void toggleContactPolicy()}
                  >
                    保存可见性
                  </button>
                </div>
              ) : null}
              {appealEditable ? (
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => setAppealOpen((previous) => !previous)}
                >
                  {appealOpen ? '收起申诉' : '提交申诉'}
                </button>
              ) : null}
            </>
          ) : (
            <>
              <button
                type="button"
                className={btnPrimary}
                disabled={!apply.allowed || busy}
                onClick={() => setApplyOpen((previous) => !previous)}
              >
                {apply.label}
              </button>
              <button
                type="button"
                className={btnDanger}
                disabled={busy}
                onClick={() => {
                  setReportTarget({ type: 'post', id: post.id, label: `帖子《${post.title}》` })
                  setReportReason('spam')
                  setReportDetail('')
                }}
              >
                举报帖子
              </button>
            </>
          )}
        </div>

        {applyOpen && apply.allowed ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-slate-950/50 p-4">
            <label className={labelCls} htmlFor="apply-message">
              申请留言（必填，最多 200 字）
            </label>
            <textarea
              id="apply-message"
              className={`${inputCls} min-h-20`}
              maxLength={200}
              placeholder="简单介绍自己，说明为什么想加入"
              value={applyMessage}
              onChange={(event) => setApplyMessage(event.target.value)}
            />
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={busy}
                onClick={() => void submitApply()}
              >
                提交申请
              </button>
              <button type="button" className={btnSecondary} onClick={() => setApplyOpen(false)}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {appealOpen && appealEditable ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-slate-950/50 p-4">
            <label className={labelCls} htmlFor="appeal-reason">
              申诉理由（至少 4 字，最多 300 字）
            </label>
            <textarea
              id="appeal-reason"
              className={`${inputCls} min-h-20`}
              maxLength={300}
              placeholder="说明你认为处置有误的原因，管理员会复核"
              value={appealReason}
              onChange={(event) => setAppealReason(event.target.value)}
            />
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={busy}
                onClick={() => void submitAppeal()}
              >
                提交申诉
              </button>
              <button type="button" className={btnSecondary} onClick={() => setAppealOpen(false)}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {reportTarget ? (
          <div className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/5 p-4">
            <p className="text-sm font-medium text-rose-200">
              举报{REPORT_TARGET_LABELS[reportTarget.type]}：{reportTarget.label}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="report-reason">
                  举报原因 *
                </label>
                <select
                  id="report-reason"
                  className={inputCls}
                  value={reportReason}
                  onChange={(event) => setReportReason(event.target.value as ReportReason)}
                >
                  {(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((reason) => (
                    <option key={reason} value={reason}>
                      {REPORT_REASON_LABELS[reason]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="report-detail">
                  补充说明（可选，最多 300 字）
                </label>
                <textarea
                  id="report-detail"
                  className={`${inputCls} min-h-16`}
                  maxLength={300}
                  value={reportDetail}
                  onChange={(event) => setReportDetail(event.target.value)}
                />
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className={btnDanger}
                disabled={busy}
                onClick={() => void submitReport()}
              >
                提交举报
              </button>
              <button type="button" className={btnSecondary} onClick={() => setReportTarget(null)}>
                取消
              </button>
            </div>
          </div>
        ) : null}
      </Card>

      {isAuthor ? (
        <Card>
          <h4 className="text-base font-semibold text-slate-100">
            报名列表（共 {applications.length} 人）
          </h4>
          <p className="mt-1 text-xs text-slate-400">
            仅发起人可见。通过后申请人可查看你填写的联系方式；可移除报名者（会收到站内通知）。
          </p>
          {applications.some((item) => item.status === 'pending') ? (
            <div className="mt-3">
              <label className={labelCls} htmlFor="decision-note">
                处理备注（可选，会展示给申请人）
              </label>
              <input
                id="decision-note"
                className={inputCls}
                maxLength={200}
                placeholder="例如：欢迎加入 / 人数已满"
                value={decisionNote}
                onChange={(event) => setDecisionNote(event.target.value)}
              />
            </div>
          ) : null}
          <div className="mt-4 flex flex-col gap-2">
            {applications.length === 0 ? (
              <EmptyState text="还没有人报名，可把帖子分享给同学或等待广场曝光" />
            ) : (
              applications.map((application) => (
                <div
                  key={application.id}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-100">
                        {application.applicantNickname}
                      </span>
                      {application.applicantCollege ? (
                        <span className="text-xs text-slate-400">
                          {application.applicantCollege}
                        </span>
                      ) : null}
                      <Badge tone={applicationTone(application.status)}>
                        {APPLICATION_STATUS_LABELS[application.status]}
                      </Badge>
                    </div>
                    <span className="text-xs text-slate-500">
                      {formatDateTime(application.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-300">{application.message ?? ''}</p>
                  {application.note ? (
                    <p className="mt-1 text-xs text-slate-400">备注：{application.note}</p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {application.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          className={btnPrimary}
                          disabled={busy}
                          onClick={() => void decideApplication(application.id, 'accept')}
                        >
                          同意
                        </button>
                        <button
                          type="button"
                          className={btnDanger}
                          disabled={busy}
                          onClick={() => void decideApplication(application.id, 'reject')}
                        >
                          拒绝
                        </button>
                      </>
                    ) : null}
                    {application.status === 'pending' || application.status === 'accepted' ? (
                      <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy}
                        onClick={() => void removeApplicant(application.id)}
                      >
                        移除报名者
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      ) : null}
    </div>
  )
}
