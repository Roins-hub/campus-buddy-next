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
import { Select } from '../components/Select'
import { NavIcon } from '../components/Icons'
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
  /** 离线演示模式（mock）：广场数据仅保存在本机，不与其它设备互通 */
  offlineDemo?: boolean
  onOpenServerSettings?: () => void
}

const SUB_TABS: Array<{ id: SubTab; label: string }> = [
  { id: 'plaza', label: '广场' },
  { id: 'mine', label: '我的发布' },
  { id: 'applications', label: '我的申请' },
  { id: 'reports', label: '我的举报' },
  { id: 'profile', label: '我的资料' }
]

const labelCls = 'mb-1.5 block text-[12px] font-semibold text-ink-2'
const feedCardCls =
  'ds-lift group flex h-full w-full flex-col rounded-[22px] bg-surface p-6 text-left shadow-ds-elevated'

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

function FeedSkeleton(): JSX.Element {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="flex flex-col rounded-[22px] bg-surface p-5 shadow-ds-elevated">
          <div className="ds-skeleton h-5 w-16 rounded-full" />
          <div className="ds-skeleton mt-3 h-5 w-3/4" />
          <div className="ds-skeleton mt-2.5 h-3 w-full" />
          <div className="ds-skeleton mt-1.5 h-3 w-4/5" />
          <div className="ds-skeleton mt-6 h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}

/** 搭子广场：列表/筛选、发布/修改、我的发布/申请/举报与展示资料。 */
export function CommunityPage({
  school,
  viewerId,
  openPostId,
  onOpenPostConsumed,
  onUnreadChange,
  offlineDemo = false,
  onOpenServerSettings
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
      actions={
        view.kind === 'list' ? (
          <button
            type="button"
            className={btnPrimary}
            onClick={() => setView({ kind: 'form' })}
          >
            发布搭子
          </button>
        ) : undefined
      }
    />
  )

  const offlineNotice = offlineDemo ? (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-warning-bg px-5 py-4 text-[13px] leading-relaxed text-warning">
      <span>
        离线演示模式：帖子、报名与通知仅保存在本机，不会与其他设备互通；多人共享广场需要配合控制面服务器。
      </span>
      <button
        type="button"
        className="shrink-0 rounded-full bg-surface px-4 py-2 text-[12.5px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink"
        onClick={() => onOpenServerSettings?.()}
      >
        配置服务器
      </button>
    </div>
  ) : null

  if (view.kind === 'form') {
    return (
      <div className="flex flex-col gap-5">
        {heading}
        {offlineNotice}
        <div className="mx-auto w-full max-w-[920px]">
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
      </div>
    )
  }

  if (view.kind === 'detail') {
    return (
      <div className="flex flex-col gap-5">
        {heading}
        {offlineNotice}
        {notice ? (
          <div className="mx-auto w-full max-w-[960px] rounded-[14px] border border-success-border bg-success-bg px-4 py-2.5 text-[13px] text-success">
            {notice}
          </div>
        ) : null}
        <div className="mx-auto w-full max-w-[960px]">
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
      </div>
    )
  }

  const statusBanner = (
    <>
      {offlineNotice}
      {notice ? (
        <div className="rounded-[14px] border border-success-border bg-success-bg px-4 py-2.5 text-[13px] text-success">
          {notice}
        </div>
      ) : null}
      {error ? <ErrorNotice error={error} /> : null}
    </>
  )

  return (
    <div className="flex flex-col gap-8">
      {heading}

      <div className="flex flex-col gap-6 min-[1180px]:grid min-[1180px]:grid-cols-[200px_minmax(0,1fr)] min-[1180px]:items-start min-[1180px]:gap-10">
        <aside className="flex min-w-0 flex-col gap-5 min-[1180px]:sticky min-[1180px]:top-0">
          <Card padding="sm" className="flex flex-row gap-1 overflow-x-auto min-[1180px]:flex-col">
            <p className="hidden px-3.5 pt-2 pb-1.5 text-[12px] text-muted min-[1180px]:block">
              搭子频道
            </p>
            {SUB_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`flex h-10 shrink-0 items-center justify-center gap-2 rounded-[14px] px-3.5 text-[13.5px] font-medium transition-colors min-[1180px]:w-full min-[1180px]:justify-between ${
                  subTab === item.id
                    ? 'bg-accent text-accent-ink shadow-ds-control'
                    : 'text-muted hover:bg-hover hover:text-ink'
                }`}
                onClick={() => selectSubTab(item.id)}
              >
                <span>{item.label}</span>
                {subTab === item.id ? (
                  <span aria-hidden className="hidden text-[12px] opacity-70 min-[1180px]:inline">
                    →
                  </span>
                ) : null}
              </button>
            ))}
          </Card>
          <div className="hidden px-2 min-[1180px]:block">
            <p className="text-[13px] font-medium text-ink-2">发布须知</p>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              同校发布，默认先审后发；不展示学号，联系方式默认仅报名通过后可见。
            </p>
          </div>
        </aside>

        <section className="flex min-w-0 flex-col gap-6">
          {statusBanner}

          {subTab === 'plaza' ? (
            <>
              <Card padding="sm">
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
                  <Select
                    ariaLabel="按类型筛选"
                    block
                    value={filters.type}
                    options={[
                      { value: '', label: '全部类型' },
                      ...COMMUNITY_TYPES.map((type) => ({
                        value: type,
                        label: COMMUNITY_TYPE_LABELS[type]
                      }))
                    ]}
                    onChange={(value) =>
                      setFilters({ ...filters, type: value as CommunityPostType | '' })
                    }
                  />
                  <Select
                    ariaLabel="按时间筛选"
                    block
                    value={filters.time}
                    options={[
                      { value: 'all', label: '全部时间' },
                      { value: 'today', label: '今天' },
                      { value: 'this_week', label: '本周' }
                    ]}
                    onChange={(value) =>
                      setFilters({ ...filters, time: value as CommunityTimeFilter })
                    }
                  />
                  <Select
                    ariaLabel="按校区筛选"
                    block
                    value={filters.campusId}
                    options={[
                      { value: '', label: '全部校区' },
                      ...school.campuses.map((campus) => ({
                        value: campus.id,
                        label: campus.name
                      }))
                    ]}
                    onChange={(value) => setFilters({ ...filters, campusId: value })}
                  />
                  <input
                    aria-label="关键词搜索"
                    className={inputCls}
                    maxLength={40}
                    placeholder="搜索标题 / 正文 / 标签"
                    value={filters.q}
                    onChange={(event) => setFilters({ ...filters, q: event.target.value })}
                  />
                </div>
              </Card>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-baseline gap-3">
                  <h3 className="text-[20px] font-semibold tracking-tight text-ink">广场搭子</h3>
                  <span className="text-[13px] text-muted">{plazaPosts.length} 条</span>
                </div>
                <button
                  type="button"
                  className={`${btnSecondary} h-9 px-4 text-[13px]`}
                  disabled={plazaLoading}
                  onClick={() => void loadPlaza()}
                >
                  {plazaLoading ? '刷新中…' : '刷新列表'}
                </button>
              </div>

              {plazaLoading && plazaPosts.length === 0 ? (
                <FeedSkeleton />
              ) : plazaPosts.length === 0 ? (
                <EmptyState
                  className="min-h-[320px]"
                  icon={<NavIcon name="community" className="h-5 w-5" />}
                  text="当前筛选条件下还没有已发布的搭子帖"
                  hint="点击「发布搭子」发起第一条吧"
                  action={
                    <button
                      type="button"
                      className={`${btnPrimary} h-8 px-3.5 text-[12px]`}
                      onClick={() => setView({ kind: 'form' })}
                    >
                      发布搭子
                    </button>
                  }
                />
              ) : (
                <>
                  <div className="ds-stagger grid gap-4 md:grid-cols-2">
                    {plazaPosts.map((post) => {
                      const capacity = Math.max(1, post.capacity)
                      const percent = Math.min(
                        100,
                        Math.round((post.acceptedCount / capacity) * 100)
                      )
                      return (
                        <button
                          key={post.id}
                          type="button"
                          className={feedCardCls}
                          onClick={() => setView({ kind: 'detail', postId: post.id })}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[post.type]}</Badge>
                              {post.status === 'closed' ? <Badge tone="amber">已结束</Badge> : null}
                              {post.myApplicationStatus !== 'none' ? (
                                <Badge
                                  tone={
                                    post.myApplicationStatus === 'accepted' ? 'emerald' : 'slate'
                                  }
                                >
                                  {APPLICATION_STATUS_LABELS[post.myApplicationStatus]}
                                </Badge>
                              ) : null}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums text-subtle-ink">
                              {formatDateTime(post.startsAt)}
                            </span>
                          </span>
                          <h3 className="mt-3 text-[15.5px] leading-6 font-semibold tracking-tight text-ink">
                            {post.title}
                          </h3>
                          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
                            {post.body}
                          </p>
                          {post.tags.length > 0 ? (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {post.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-panel px-2.5 py-1 text-[11px] text-muted"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <div className="mt-auto pt-4">
                            <div className="flex items-center justify-between gap-3 border-t border-hairline pt-3 text-[11.5px] text-muted">
                              <span className="min-w-0 truncate">
                                {post.author.nickname}
                                {post.author.college ? ` · ${post.author.college}` : ''} ·{' '}
                                {post.location}
                              </span>
                              <span className="shrink-0 tabular-nums">
                                已报名 {post.acceptedCount}/{post.capacity}
                              </span>
                            </div>
                            <div className="mt-2 h-1 overflow-hidden rounded-full bg-panel">
                              <span
                                className="block h-full rounded-full bg-accent"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {plazaCursor ? (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        className={`${btnSecondary} h-8 px-4 text-[12px]`}
                        disabled={plazaLoading}
                        onClick={() => void loadPlaza(plazaCursor)}
                      >
                        {plazaLoading ? '加载中…' : '加载更多'}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </>
          ) : null}

          {subTab === 'mine' ? (
            mineLoading && minePosts.length === 0 ? (
              <FeedSkeleton />
            ) : minePosts.length === 0 ? (
              <EmptyState
                icon={<NavIcon name="community" className="h-5 w-5" />}
                text="你还没有发布过帖子，去「广场」发布第一条搭子帖吧"
                hint="发布后可以在这里查看审核状态、报名人数与申诉进度。"
                action={
                  <button
                    type="button"
                    className={`${btnPrimary} h-8 px-3.5 text-[12px]`}
                    onClick={() => setView({ kind: 'form' })}
                  >
                    发布搭子
                  </button>
                }
              />
            ) : (
              <div className="ds-stagger grid gap-4 md:grid-cols-2">
                {minePosts.map((post) => (
                  <button
                    key={post.id}
                    type="button"
                    className={feedCardCls}
                    onClick={() => setView({ kind: 'detail', postId: post.id })}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-1.5">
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
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-subtle-ink">
                        {formatDateTime(post.createdAt)}
                      </span>
                    </span>
                    <h4 className="mt-3 text-[15px] leading-6 font-semibold tracking-tight text-ink">
                      {post.title}
                    </h4>
                    {post.status === 'rejected' && post.rejectionReason ? (
                      <p className="mt-1.5 rounded-[10px] border border-danger-border bg-danger-bg px-2.5 py-1.5 text-[11.5px] leading-relaxed text-danger">
                        驳回理由：{post.rejectionReason}
                      </p>
                    ) : null}
                    <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
                      {post.body}
                    </p>
                    <div className="mt-auto pt-4">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-hairline pt-3 text-[11.5px] text-muted">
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
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : null}

          {subTab === 'applications' ? (
            appsLoading && myApplications.length === 0 ? (
              <FeedSkeleton />
            ) : myApplications.length === 0 ? (
              <EmptyState
                icon={<NavIcon name="community" className="h-5 w-5" />}
                text="你还没有报名过搭子帖，去广场看看感兴趣的活动吧"
                hint="报名记录与发起人备注会集中显示在这里。"
                action={
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    onClick={() => selectSubTab('plaza')}
                  >
                    去广场看看
                  </button>
                }
              />
            ) : (
              <div className="ds-stagger grid gap-4 md:grid-cols-2">
                {myApplications.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={feedCardCls}
                    onClick={() => setView({ kind: 'detail', postId: item.postId })}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="emerald">{COMMUNITY_TYPE_LABELS[item.post.type]}</Badge>
                        <Badge tone={applicationStatusTone(item.status)}>
                          {APPLICATION_STATUS_LABELS[item.status]}
                        </Badge>
                        {item.post.status === 'closed' ? (
                          <Badge tone="amber">帖子已结束</Badge>
                        ) : null}
                        {item.post.status === 'removed' ? (
                          <Badge tone="rose">帖子已下架</Badge>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-subtle-ink">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </span>
                    <h4 className="mt-3 text-[15px] leading-6 font-semibold tracking-tight text-ink">
                      {item.post.title}
                    </h4>
                    <div className="mt-3 flex flex-col gap-2 rounded-[16px] bg-panel px-4 py-3">
                      <p className="text-[12px] leading-relaxed text-muted">
                        我的留言：{item.message ?? '-'}
                      </p>
                      {item.note ? (
                        <p className="text-[12px] leading-relaxed text-muted">
                          发起人备注：{item.note}
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-auto pt-4">
                      <div className="border-t border-hairline pt-3 text-[11.5px] text-muted">
                        活动时间：{formatDateTime(item.post.startsAt)} · {item.post.location}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : null}

          {subTab === 'reports' ? (
            reportsLoading && myReports.length === 0 ? (
              <div className="flex flex-col gap-3">
                {[0, 1].map((item) => (
                  <div key={item} className="rounded-[22px] bg-surface p-5 shadow-ds-elevated">
                    <div className="ds-skeleton h-5 w-40 rounded-full" />
                    <div className="ds-skeleton mt-3 h-3.5 w-2/3" />
                  </div>
                ))}
              </div>
            ) : myReports.length === 0 ? (
              <EmptyState
                icon={<NavIcon name="privacy" className="h-5 w-5" />}
                text="你还没有提交过举报。遇到违规内容可在帖子或作者资料中选择「举报」。"
                hint="提交后可在这里查看受理状态与处理结果。"
              />
            ) : (
              <div className="ds-stagger flex flex-col gap-3">
                {myReports.map((report) => (
                  <Card key={report.id} padding="sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="slate">举报{REPORT_TARGET_LABELS[report.targetType]}</Badge>
                        <Badge tone="amber">{REPORT_REASON_LABELS[report.reason]}</Badge>
                        <Badge
                          tone={
                            report.status === 'accepted'
                              ? 'emerald'
                              : report.status === 'rejected'
                                ? 'rose'
                                : 'slate'
                          }
                        >
                          {REPORT_STATUS_LABELS[report.status] ?? report.status}
                        </Badge>
                      </div>
                      <span className="text-[11px] tabular-nums text-subtle-ink">
                        {formatDateTime(report.createdAt)}
                      </span>
                    </div>
                    {report.resolution ? (
                      <p className="mt-3 rounded-[16px] bg-panel px-4 py-3 text-[13px] leading-relaxed text-ink-2">
                        处理结果：{report.resolution}
                      </p>
                    ) : (
                      <p className="mt-2.5 text-[12px] text-muted">处理结果会通过站内通知回执</p>
                    )}
                  </Card>
                ))}
              </div>
            )
          ) : null}

          {subTab === 'profile' ? (
            <Card padding="lg" className="mx-auto w-full max-w-[720px]">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-panel text-ink-2">
                  <NavIcon name="me" className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                    我的展示资料
                  </h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    发帖与报名时展示的昵称由系统自动生成（形如「同学-A1B2」），可自行修改；学院可留空。
                    任何场景都不会展示学号或邮箱。
                  </p>
                </div>
              </div>
              <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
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
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-hairline pt-4">
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={profileSaving}
                  onClick={() => void saveProfile()}
                >
                  {profileSaving ? '保存中…' : '保存资料'}
                </button>
                {profile ? (
                  <span className="text-[12px] text-muted">
                    当前展示：{profile.nickname}
                    {profile.college ? ` · ${profile.college}` : ' · 学院未填写'}
                  </span>
                ) : null}
              </div>
            </Card>
          ) : null}
        </section>
      </div>
    </div>
  )
}
