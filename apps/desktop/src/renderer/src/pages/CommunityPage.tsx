import { useCallback, useEffect, useState, type JSX } from 'react'

import type {
  CommunityListQuery,
  CommunityPost,
  CommunityPostType,
  CommunityReportItem,
  CommunityTimeFilter,
  MyApplication,
  SchoolItem,
  UserProfile,
  WireError
} from '../../../shared/ipc-types'
import {
  APPLICATION_STATUS_LABELS,
  COMMUNITY_TYPES,
  COMMUNITY_TYPE_LABELS,
  POST_STATUS_LABELS,
  REPORT_REASON_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_TARGET_LABELS,
  formatDateTime
} from '../community-model'
import {
  Badge,
  btnPrimary,
  btnSecondary,
  Card,
  EmptyState,
  ErrorNotice,
  inputCls,
  PageHeading
} from '../ui'
import { PostDetail } from './community/PostDetail'
import { PostForm } from './community/PostForm'

type SubTab = 'plaza' | 'mine' | 'applications' | 'reports' | 'profile'
type ViewState =
  | { kind: 'list' }
  | { kind: 'detail'; postId: string }
  | { kind: 'form'; editing?: CommunityPost | null }

interface CommunityPageProps {
  school: SchoolItem
  viewerId?: string
  openPostId?: string | null
  onOpenPostConsumed?: () => void
  onUnreadChange?: () => void
}

const SUB_TABS: Array<{ id: SubTab; label: string }> = [
  { id: 'plaza', label: '广场' },
  { id: 'mine', label: '我的发布' },
  { id: 'applications', label: '我的申请' },
  { id: 'reports', label: '我的举报' },
  { id: 'profile', label: '我的资料' }
]

const labelCls = 'mb-1 block text-xs text-slate-400'

function postStatusTone(status: CommunityPost['status']): 'slate' | 'emerald' | 'amber' | 'rose' {
  if (status === 'published') return 'emerald'
  if (status === 'pending_review' || status === 'closed') return 'amber'
  if (status === 'rejected' || status === 'removed') return 'rose'
  return 'slate'
}

function applicationStatusTone(status: string): 'slate' | 'emerald' | 'amber' | 'rose' {
  if (status === 'accepted') return 'emerald'
  if (status === 'pending') return 'amber'
  if (status === 'rejected' || status === 'removed') return 'rose'
  return 'slate'
}

/** 搭子广场：列表/筛选、发布/修改、我的发布/申请/举报与展示资料。 */
export function CommunityPage({
  school,
  viewerId,
  openPostId,
  onOpenPostConsumed,
  onUnreadChange
}: CommunityPageProps): JSX.Element {
  const api = window.campusBuddy
  const [subTab, setSubTab] = useState<SubTab>('plaza')
  const [view, setView] = useState<ViewState>({ kind: 'list' })
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<WireError | null>(null)

  const [filters, setFilters] = useState<{
    type: CommunityPostType | ''
    time: CommunityTimeFilter
    campusId: string
    q: string
  }>({ type: '', time: 'all', campusId: '', q: '' })
  const [plazaPosts, setPlazaPosts] = useState<CommunityPost[]>([])
  const [plazaCursor, setPlazaCursor] = useState<string | undefined>(undefined)
  const [plazaLoading, setPlazaLoading] = useState(false)
  const loadPlaza = useCallback(
    async (cursor?: string): Promise<void> => {
      setPlazaLoading(true)
      setError(null)
      try {
        const query: CommunityListQuery = { time: filters.time, limit: 20 }
        if (filters.type) query.type = filters.type
        if (filters.campusId) query.campusId = filters.campusId
        if (filters.q.trim()) query.q = filters.q.trim()
        if (cursor) query.cursor = cursor
        const response = await api.community.list(query)
        if (!response.ok) {
          setError(response.error ?? { kind: 'INTERNAL', message: '加载广场失败', retryable: true })
          return
        }
        setPlazaPosts((previous) => (cursor ? [...previous, ...response.items] : response.items))
        setPlazaCursor(response.nextCursor)
      } catch {
        setError({ kind: 'INTERNAL', message: '加载广场失败，请稍后重试', retryable: true })
      } finally {
        setPlazaLoading(false)
      }
    },
    [api, filters]
  )

  const [minePosts, setMinePosts] = useState<CommunityPost[]>([])
  const [mineLoading, setMineLoading] = useState(false)
  const loadMine = useCallback(async (): Promise<void> => {
    setMineLoading(true)
    setError(null)
    try {
      const response = await api.community.mine({ limit: 50 })
      if (response.ok) setMinePosts(response.items)
      else setError(response.error ?? { kind: 'INTERNAL', message: '加载我的发布失败', retryable: true })
    } catch {
      setError({ kind: 'INTERNAL', message: '加载我的发布失败', retryable: true })
    } finally {
      setMineLoading(false)
    }
  }, [api])

  const [myApplications, setMyApplications] = useState<MyApplication[]>([])
  const [appsLoading, setAppsLoading] = useState(false)
  const loadMyApplications = useCallback(async (): Promise<void> => {
    setAppsLoading(true)
    setError(null)
    try {
      const response = await api.community.myApplications({ limit: 50 })
      if (response.ok) setMyApplications(response.items)
      else setError(response.error ?? { kind: 'INTERNAL', message: '加载我的申请失败', retryable: true })
    } catch {
      setError({ kind: 'INTERNAL', message: '加载我的申请失败', retryable: true })
    } finally {
      setAppsLoading(false)
    }
  }, [api])

  const [myReports, setMyReports] = useState<CommunityReportItem[]>([])
  const [reportsLoading, setReportsLoading] = useState(false)
  const loadMyReports = useCallback(async (): Promise<void> => {
    setReportsLoading(true)
    setError(null)
    try {
      const response = await api.community.myReports({ limit: 50 })
      if (response.ok) setMyReports(response.items)
      else setError(response.error ?? { kind: 'INTERNAL', message: '加载我的举报失败', retryable: true })
    } catch {
      setError({ kind: 'INTERNAL', message: '加载我的举报失败', retryable: true })
    } finally {
      setReportsLoading(false)
    }
  }, [api])

  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [profileForm, setProfileForm] = useState({ nickname: '', college: '' })
  const [profileSaving, setProfileSaving] = useState(false)
  const loadProfile = useCallback(async (): Promise<void> => {
    try {
      const response = await api.community.getProfile()
      if (response.ok && response.profile) {
        setProfile(response.profile)
        setProfileForm({
          nickname: response.profile.nickname,
          college: response.profile.college ?? ''
        })
      }
    } catch {
      // 展示资料加载失败不阻塞广场浏览
    }
  }, [api])

  useEffect(() => {
    void loadProfile()
  }, [loadProfile])

  useEffect(() => {
    if (!openPostId) return
    setSubTab('plaza')
    setView({ kind: 'detail', postId: openPostId })
    onOpenPostConsumed?.()
  }, [openPostId, onOpenPostConsumed])

  useEffect(() => {
    if (view.kind !== 'list') return
    if (subTab === 'plaza') void loadPlaza()
    else if (subTab === 'mine') void loadMine()
    else if (subTab === 'applications') void loadMyApplications()
    else if (subTab === 'reports') void loadMyReports()
  }, [subTab, view.kind, loadPlaza, loadMine, loadMyApplications, loadMyReports])

  const selectSubTab = (next: SubTab): void => {
    setSubTab(next)
    setView({ kind: 'list' })
    setError(null)
    setNotice(null)
  }

  const saveProfile = async (): Promise<void> => {
    const nickname = profileForm.nickname.trim()
    const college = profileForm.college.trim()
    if (nickname.length < 2 || nickname.length > 16) {
      setError({ kind: 'VALIDATION_FAILED', message: '昵称需为 2～16 个字符', retryable: false })
      return
    }
    setProfileSaving(true)
    setError(null)
    setNotice(null)
    try {
      const response = await api.community.updateProfile({ nickname, college })
      if (!response.ok || !response.profile) {
        setError(response.error ?? { kind: 'INTERNAL', message: '保存资料失败', retryable: true })
        return
      }
      setProfile(response.profile)
      setProfileForm({
        nickname: response.profile.nickname,
        college: response.profile.college ?? ''
      })
      setNotice('展示资料已保存，之后发布的帖子会展示新的昵称与学院')
    } catch {
      setError({ kind: 'INTERNAL', message: '保存资料失败，请稍后重试', retryable: true })
    } finally {
      setProfileSaving(false)
    }
  }

  const heading = (
    <PageHeading
      title="搭子广场"
      description={`当前学校：${school.name}。同校发布，默认先审后发（开启先发后审时经机审打码后立即发布并进入人工复核）；不展示学号，联系方式默认仅报名通过后可见。`}
    />
  )

  if (view.kind === 'form') {
    return (
      <div>
        {heading}
        <PostForm
          school={school}
          editing={view.editing ?? null}
          onCancel={() =>
            setView(
              view.editing ? { kind: 'detail', postId: view.editing.id } : { kind: 'list' }
            )
          }
          onSaved={(post) => {
            setError(null)
            setNotice(
              post.status === 'published'
                ? '帖子已发布（学校已开启先发后审，将进入人工复核队列）'
                : '帖子已提交审核，审核通过后将在广场展示'
            )
            setView({ kind: 'detail', postId: post.id })
            onUnreadChange?.()
          }}
        />
      </div>
    )
  }

  if (view.kind === 'detail') {
    return (
      <div>
        {heading}
        {notice ? (
          <div className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            {notice}
          </div>
        ) : null}
        <PostDetail
          key={view.postId}
          postId={view.postId}
          school={school}
          viewerId={viewerId}
          onBack={() => setView({ kind: 'list' })}
          onEdit={(post) => setView({ kind: 'form', editing: post })}
          onChanged={() => onUnreadChange?.()}
        />
      </div>
    )
  }

  const statusBanner = (
    <>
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
    </>
  )

  return (
    <div>
      {heading}
      <div className="mb-5 flex flex-wrap gap-2">
        {SUB_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rounded-lg px-3 py-1.5 text-xs transition ${
              subTab === item.id
                ? 'bg-emerald-500/15 font-medium text-emerald-200'
                : 'border border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
            }`}
            onClick={() => selectSubTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {statusBanner}

      {subTab === 'plaza' ? (
        <>
          <Card className="mb-4">
            <div className="grid gap-3 md:grid-cols-5">
              <select
                aria-label="按类型筛选"
                className={inputCls}
                value={filters.type}
                onChange={(event) =>
                  setFilters({ ...filters, type: event.target.value as CommunityPostType | '' })
                }
              >
                <option value="">全部类型</option>
                {COMMUNITY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {COMMUNITY_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
              <select
                aria-label="按时间筛选"
                className={inputCls}
                value={filters.time}
                onChange={(event) =>
                  setFilters({ ...filters, time: event.target.value as CommunityTimeFilter })
                }
              >
                <option value="all">全部时间</option>
                <option value="today">今天</option>
                <option value="this_week">本周</option>
              </select>
              <select
                aria-label="按校区筛选"
                className={inputCls}
                value={filters.campusId}
                onChange={(event) => setFilters({ ...filters, campusId: event.target.value })}
              >
                <option value="">全部校区</option>
                {school.campuses.map((campus) => (
                  <option key={campus.id} value={campus.id}>
                    {campus.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="关键词搜索"
                className={inputCls}
                maxLength={40}
                placeholder="搜索标题 / 正文 / 标签"
                value={filters.q}
                onChange={(event) => setFilters({ ...filters, q: event.target.value })}
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={plazaLoading}
                  onClick={() => void loadPlaza()}
                >
                  {plazaLoading ? '刷新中…' : '刷新'}
                </button>
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={() => setView({ kind: 'form' })}
                >
                  发布搭子
                </button>
              </div>
            </div>
          </Card>

          {plazaLoading && plazaPosts.length === 0 ? (
            <Card>正在加载广场…</Card>
          ) : plazaPosts.length === 0 ? (
            <EmptyState text="当前筛选条件下还没有已发布的搭子帖，点击「发布搭子」发起第一条吧" />
          ) : (
            <div className="flex flex-col gap-3">
              {plazaPosts.map((post) => (
                <button
                  key={post.id}
                  type="button"
                  className="w-full rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition hover:border-emerald-400/40 hover:bg-white/[0.06]"
                  onClick={() => setView({ kind: 'detail', postId: post.id })}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[post.type]}</Badge>
                      {post.status === 'closed' ? <Badge tone="amber">已结束</Badge> : null}
                      {post.myApplicationStatus !== 'none' ? (
                        <Badge tone={post.myApplicationStatus === 'accepted' ? 'emerald' : 'slate'}>
                          {APPLICATION_STATUS_LABELS[post.myApplicationStatus]}
                        </Badge>
                      ) : null}
                    </div>
                    <span className="text-xs text-slate-500">{formatDateTime(post.startsAt)}</span>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-slate-100">{post.title}</h3>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-400">{post.body}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>
                      {post.author.nickname}
                      {post.author.college ? ` · ${post.author.college}` : ''}
                    </span>
                    <span>·</span>
                    <span>{post.location}</span>
                    <span>·</span>
                    <span>
                      已报名 {post.acceptedCount}/{post.capacity}
                    </span>
                    {post.tags.map((tag) => (
                      <span key={tag} className="rounded bg-white/5 px-1.5 py-0.5 text-slate-400">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
              {plazaCursor ? (
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={plazaLoading}
                  onClick={() => void loadPlaza(plazaCursor)}
                >
                  {plazaLoading ? '加载中…' : '加载更多'}
                </button>
              ) : null}
            </div>
          )}
        </>
      ) : null}

      {subTab === 'mine' ? (
        mineLoading && minePosts.length === 0 ? (
          <Card>正在加载我的发布…</Card>
        ) : minePosts.length === 0 ? (
          <EmptyState text="你还没有发布过帖子，去「广场」发布第一条搭子帖吧" />
        ) : (
          <div className="flex flex-col gap-3">
            {minePosts.map((post) => (
              <button
                key={post.id}
                type="button"
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition hover:border-emerald-400/40 hover:bg-white/[0.06]"
                onClick={() => setView({ kind: 'detail', postId: post.id })}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[post.type]}</Badge>
                    <Badge tone={postStatusTone(post.status)}>
                      {POST_STATUS_LABELS[post.status]}
                    </Badge>
                    {post.appealStatus ? (
                      <Badge tone={post.appealStatus === 'accepted' ? 'emerald' : 'amber'}>
                        申诉：
                        {post.appealStatus === 'pending'
                          ? '待处理'
                          : post.appealStatus === 'accepted'
                            ? '已通过'
                            : '未通过'}
                      </Badge>
                    ) : null}
                  </div>
                  <span className="text-xs text-slate-500">{formatDateTime(post.createdAt)}</span>
                </div>
                <h4 className="mt-2 text-sm font-semibold text-slate-100">{post.title}</h4>
                {post.status === 'rejected' && post.rejectionReason ? (
                  <p className="mt-1 text-xs text-rose-300">驳回理由：{post.rejectionReason}</p>
                ) : null}
                <p className="mt-1 line-clamp-2 text-xs text-slate-400">{post.body}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>活动时间：{formatDateTime(post.startsAt)}</span>
                  <span>·</span>
                  <span>{post.location}</span>
                  <span>·</span>
                  <span>
                    已报名 {post.acceptedCount}/{post.capacity}
                  </span>
                  <span>·</span>
                  <span>申请 {post.applicationCount} 条</span>
                </div>
              </button>
            ))}
          </div>
        )
      ) : null}

      {subTab === 'applications' ? (
        appsLoading && myApplications.length === 0 ? (
          <Card>正在加载我的申请…</Card>
        ) : myApplications.length === 0 ? (
          <EmptyState text="你还没有报名过搭子帖，去广场看看感兴趣的活动吧" />
        ) : (
          <div className="flex flex-col gap-3">
            {myApplications.map((item) => (
              <button
                key={item.id}
                type="button"
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition hover:border-emerald-400/40 hover:bg-white/[0.06]"
                onClick={() => setView({ kind: 'detail', postId: item.postId })}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[item.post.type]}</Badge>
                    <Badge tone={applicationStatusTone(item.status)}>
                      {APPLICATION_STATUS_LABELS[item.status]}
                    </Badge>
                    {item.post.status === 'closed' ? <Badge tone="amber">帖子已结束</Badge> : null}
                    {item.post.status === 'removed' ? <Badge tone="rose">帖子已下架</Badge> : null}
                  </div>
                  <span className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</span>
                </div>
                <h4 className="mt-2 text-sm font-semibold text-slate-100">{item.post.title}</h4>
                <p className="mt-1 text-xs text-slate-400">我的留言：{item.message ?? '-'}</p>
                {item.note ? <p className="mt-1 text-xs text-slate-400">发起人备注：{item.note}</p> : null}
                <p className="mt-1 text-xs text-slate-500">
                  活动时间：{formatDateTime(item.post.startsAt)} · {item.post.location}
                </p>
              </button>
            ))}
          </div>
        )
      ) : null}

      {subTab === 'reports' ? (
        reportsLoading && myReports.length === 0 ? (
          <Card>正在加载我的举报…</Card>
        ) : myReports.length === 0 ? (
          <EmptyState text="你还没有提交过举报。遇到违规内容可在帖子或作者资料中选择「举报」。" />
        ) : (
          <div className="flex flex-col gap-3">
            {myReports.map((report) => (
              <Card key={report.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="slate">举报{REPORT_TARGET_LABELS[report.targetType]}</Badge>
                    <Badge tone="amber">{REPORT_REASON_LABELS[report.reason]}</Badge>
                    <Badge tone={report.status === 'accepted' ? 'emerald' : report.status === 'rejected' ? 'rose' : 'slate'}>
                      {REPORT_STATUS_LABELS[report.status] ?? report.status}
                    </Badge>
                  </div>
                  <span className="text-xs text-slate-500">{formatDateTime(report.createdAt)}</span>
                </div>
                {report.resolution ? (
                  <p className="mt-2 text-sm text-slate-300">处理结果：{report.resolution}</p>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">处理结果会通过站内通知回执</p>
                )}
              </Card>
            ))}
          </div>
        )
      ) : null}

      {subTab === 'profile' ? (
        <Card>
          <h3 className="text-base font-semibold text-slate-100">我的展示资料</h3>
          <p className="mt-1 text-xs text-slate-400">
            发帖与报名时展示的昵称由系统自动生成（形如「同学-A1B2」），可自行修改；学院可留空。
            任何场景都不会展示学号或邮箱。
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="profile-nickname">
                匿名昵称（2～16 字）
              </label>
              <input
                id="profile-nickname"
                className={inputCls}
                maxLength={16}
                value={profileForm.nickname}
                onChange={(event) =>
                  setProfileForm({ ...profileForm, nickname: event.target.value })
                }
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="profile-college">
                学院（可选，留空即不展示）
              </label>
              <input
                id="profile-college"
                className={inputCls}
                maxLength={40}
                placeholder="例如：计算机学院"
                value={profileForm.college}
                onChange={(event) =>
                  setProfileForm({ ...profileForm, college: event.target.value })
                }
              />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              className={btnPrimary}
              disabled={profileSaving}
              onClick={() => void saveProfile()}
            >
              {profileSaving ? '保存中…' : '保存资料'}
            </button>
            {profile ? (
              <span className="text-xs text-slate-500">
                当前展示：{profile.nickname}
                {profile.college ? ` · ${profile.college}` : ' · 学院未填写'}
              </span>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  )
}
