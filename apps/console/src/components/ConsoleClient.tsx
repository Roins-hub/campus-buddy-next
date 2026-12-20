'use client'

import { apiFetch, withBasePath } from '@/lib/client'

import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'

import type {
  AdminPrincipal,
  Appeal,
  AppealListResponse,
  ModerationBatchResponse,
  ModerationDecisionKind,
  ModerationItem,
  ModerationQueueResponse,
  PageMeta,
  Problem
} from '@/lib/types'
import { AdminUsersPanel } from '@/components/AdminUsersPanel'
import { ApprovalsPanel } from '@/components/ApprovalsPanel'
import { AuditPanel } from '@/components/AuditPanel'
import { CalendarPanel } from '@/components/CalendarPanel'
import { KnowledgePanel } from '@/components/KnowledgePanel'
import { PolicyPanel } from '@/components/PolicyPanel'
import { ReleasePanel } from '@/components/ReleasePanel'
import { SchoolsPanel } from '@/components/SchoolsPanel'

type Tab =
  | 'queue'
  | 'reports'
  | 'appeals'
  | 'schools'
  | 'audit'
  | 'calendar'
  | 'knowledge'
  | 'policy'
  | 'releases'
  | 'approvals'
  | 'admin-users'

const STANDALONE_TABS: Tab[] = [
  'schools',
  'audit',
  'calendar',
  'knowledge',
  'policy',
  'releases',
  'approvals',
  'admin-users'
]

const DECISION_LABELS: Record<ModerationDecisionKind, string> = {
  approve: '通过/受理',
  reject: '驳回',
  takedown: '下架',
  ban: '封禁'
}

const STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  approved: '已通过',
  rejected: '已驳回',
  takedown: '已下架'
}

const POST_TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'study', label: '学习' },
  { value: 'sport', label: '运动' },
  { value: 'team', label: '组队' },
  { value: 'activity', label: '活动' },
  { value: 'help', label: '求助' }
]

function formatTime(value?: string): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

function toIso(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString()
}

function riskClass(score: number): string {
  if (score >= 0.7) return 'badge badge-risk'
  if (score >= 0.4) return 'badge badge-mid'
  return 'badge badge-low'
}

async function readProblem(response: Response): Promise<Problem> {
  try {
    return (await response.json()) as Problem
  } catch {
    return { message: `请求失败（HTTP ${response.status}）` }
  }
}

function redirectIfUnauthorized(response: Response): boolean {
  if (response.status === 401) {
    window.location.href = withBasePath('/login')
    return true
  }
  return false
}

export function ConsoleClient(): JSX.Element {
  const [tab, setTab] = useState<Tab>('queue')
  const [queueFilters, setQueueFilters] = useState({
    schoolId: '',
    targetType: '',
    type: '',
    status: 'pending',
    minRisk: '',
    from: '',
    to: ''
  })
  const [items, setItems] = useState<ModerationItem[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [reason, setReason] = useState('内容符合社区规范')
  const [note, setNote] = useState('')
  const [batchDecision, setBatchDecision] = useState<ModerationDecisionKind>('approve')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [appealFilters, setAppealFilters] = useState({ schoolId: '', status: 'pending' })
  const [appeals, setAppeals] = useState<Appeal[]>([])
  const [appealPage, setAppealPage] = useState<PageMeta>({})
  const [principal, setPrincipal] = useState<AdminPrincipal | null>(null)

  const pendingItems = useMemo(() => items.filter((item) => item.status === 'pending'), [items])
  const selectedAll = pendingItems.length > 0 && selectedIds.size === pendingItems.length

  const loadQueue = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('status', queueFilters.status)
        params.set('limit', '20')
        if (queueFilters.schoolId.trim()) params.set('schoolId', queueFilters.schoolId.trim())
        const targetType = tab === 'reports' ? 'report' : queueFilters.targetType
        if (targetType) params.set('targetType', targetType)
        if (tab === 'queue' && queueFilters.type) params.set('type', queueFilters.type)
        if (queueFilters.minRisk.trim()) params.set('minRisk', queueFilters.minRisk.trim())
        const from = toIso(queueFilters.from)
        if (from) params.set('from', from)
        const to = toIso(queueFilters.to)
        if (to) params.set('to', to)
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(`/api/admin/moderation/queue?${params.toString()}`, {
          cache: 'no-store'
        })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载审核队列失败')
          return
        }
        const body = (await response.json()) as ModerationQueueResponse
        setItems(body.items)
        setPage(body.page ?? {})
        setSelectedIds(new Set())
      } catch {
        setError('加载审核队列失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [queueFilters, tab]
  )

  const loadAppeals = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('status', appealFilters.status)
        params.set('limit', '20')
        if (appealFilters.schoolId.trim()) params.set('schoolId', appealFilters.schoolId.trim())
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(`/api/admin/appeals?${params.toString()}`, {
          cache: 'no-store'
        })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载申诉队列失败')
          return
        }
        const body = (await response.json()) as AppealListResponse
        setAppeals(body.items)
        setAppealPage(body.page ?? {})
      } catch {
        setError('加载申诉队列失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [appealFilters]
  )

  useEffect(() => {
    if (tab !== 'queue' && tab !== 'reports') return
    void loadQueue()
  }, [tab, loadQueue])

  useEffect(() => {
    if (tab !== 'appeals') return
    void loadAppeals()
  }, [tab, loadAppeals])

  useEffect(() => {
    let cancelled = false
    const loadPrincipal = async (): Promise<void> => {
      try {
        const response = await apiFetch('/api/admin/auth/me', { cache: 'no-store' })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) return
        const body = (await response.json()) as AdminPrincipal
        if (!cancelled) setPrincipal(body)
      } catch {
        // 身份读取失败时保持最小权限视图（仅显示通用页签）
      }
    }
    void loadPrincipal()
    return () => {
      cancelled = true
    }
  }, [])

  const isPlatformAdmin = principal?.role === 'platform_admin'

  const toggleSelect = (id: string): void => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const decideItem = async (
    item: ModerationItem,
    decision: ModerationDecisionKind
  ): Promise<void> => {
    const trimmedReason = reason.trim()
    if (!trimmedReason) {
      setError('请填写处置理由（驳回/下架/封禁必须给出可展示理由）')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/moderation/${item.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          reason: trimmedReason,
          note: note.trim() || undefined
        })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '处置失败')
        return
      }
      setNotice(`已${DECISION_LABELS[decision]}：${item.preview || item.targetId}`)
      await loadQueue()
    } catch {
      setError('处置失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const batchDecide = async (): Promise<void> => {
    if (selectedIds.size === 0) {
      setError('请先勾选需要批量处置的审核项')
      return
    }
    const trimmedReason = reason.trim()
    if (!trimmedReason) {
      setError('请填写处置理由')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch('/api/admin/moderation/batch-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [...selectedIds],
          decision: batchDecision,
          reason: trimmedReason,
          note: note.trim() || undefined
        })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '批量处置失败')
        return
      }
      const body = (await response.json()) as ModerationBatchResponse
      setNotice(`批量处置完成：成功 ${body.items.length} 项，失败 ${body.errors.length} 项`)
      if (body.errors.length > 0) {
        setError(
          body.errors
            .map((item) => `${item.id.slice(0, 8)}… ${item.kind}：${item.message}`)
            .join('；')
        )
      }
      await loadQueue()
    } catch {
      setError('批量处置失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const decideAppeal = async (appeal: Appeal, decision: 'accept' | 'reject'): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/appeals/${appeal.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: note.trim() || undefined })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '申诉处置失败')
        return
      }
      setNotice(
        decision === 'accept'
          ? `已通过《${appeal.postTitle}》的申诉并恢复发布`
          : `已驳回《${appeal.postTitle}》的申诉`
      )
      await loadAppeals()
    } catch {
      setError('申诉处置失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const logout = async (): Promise<void> => {
    try {
      await apiFetch('/api/session', { method: 'DELETE' })
    } finally {
      window.location.href = withBasePath('/login')
    }
  }

  const renderContent = (item: ModerationItem): JSX.Element | null => {
    const content = item.content
    if (!content) return null
    if (item.targetType === 'report') {
      return (
        <div className="item-body">
          <div className="row">
            <span className="badge">被举报对象：{String(content.targetType ?? '-')}</span>
            <span className="badge">{String(content.targetPreview ?? '-')}</span>
            <span className="badge">原因：{String(content.reason ?? '-')}</span>
          </div>
          {content.detail ? <div className="muted">补充说明：{String(content.detail)}</div> : null}
          <pre className="snapshot">{JSON.stringify(content, null, 2)}</pre>
        </div>
      )
    }
    return (
      <div className="item-body">
        <div className="row">
          <span className="badge">类型：{String(content.type ?? '-')}</span>
          <span className="badge">人数上限：{String(content.capacity ?? '-')}</span>
          <span className="badge">
            时间：{formatTime(typeof content.startsAt === 'string' ? content.startsAt : undefined)}
          </span>
          <span className="badge">地点：{String(content.location ?? '-')}</span>
          <span className="badge">
            可联系范围：{String(content.contactPolicy ?? '-')}
          </span>
          {content.reviewMode ? (
            <span className="badge">
              审核模式：
              {content.reviewMode === 'post' ? '先发后审（已发布，待复核）' : '先审后发'}
            </span>
          ) : null}
        </div>
        <div>
          <strong>标题：</strong>
          {String(content.title ?? '-')}
        </div>
        <div className="snapshot">{String(content.body ?? '')}</div>
        <div className="muted">
          作者：{String(content.authorNickname ?? '-')}
          {content.authorCollege ? `（${String(content.authorCollege)}）` : ''}｜复核用联系方式：
          {String(content.contact ?? '-')}
        </div>
        <details>
          <summary className="muted" style={{ cursor: 'pointer' }}>
            完整复核快照
          </summary>
          <pre className="snapshot">{JSON.stringify(content, null, 2)}</pre>
        </details>
      </div>
    )
  }

  return (
    <>
      <header className="topbar">
        <div>
          <p className="brand-kicker">Campus Buddy Console</p>
          <h1 className="brand-title">校园搭子管理台</h1>
        </div>
        <div className="row">
          <span className="muted">
            {principal
              ? `${principal.displayName ?? principal.username ?? principal.actorId}（${
                  principal.role === 'platform_admin' ? '平台管理员' : '学校管理员'
                }${principal.authKind === 'token' ? ' · 破窗令牌' : ''}）`
              : '正在读取管理员身份…'}
          </span>
          <button type="button" className="btn" onClick={() => void logout()}>
            退出登录
          </button>
        </div>
      </header>
      <main className="container">
        <nav className="tabs" aria-label="工作台分区">
          <button
            type="button"
            className={`tab ${tab === 'queue' ? 'active' : ''}`}
            onClick={() => setTab('queue')}
          >
            审核队列
          </button>
          <button
            type="button"
            className={`tab ${tab === 'reports' ? 'active' : ''}`}
            onClick={() => setTab('reports')}
          >
            举报处置
          </button>
          <button
            type="button"
            className={`tab ${tab === 'appeals' ? 'active' : ''}`}
            onClick={() => setTab('appeals')}
          >
            申诉处置
          </button>
          <button
            type="button"
            className={`tab ${tab === 'schools' ? 'active' : ''}`}
            onClick={() => setTab('schools')}
          >
            学校管理
          </button>
          <button
            type="button"
            className={`tab ${tab === 'audit' ? 'active' : ''}`}
            onClick={() => setTab('audit')}
          >
            审计日志
          </button>
          <button
            type="button"
            className={`tab ${tab === 'calendar' ? 'active' : ''}`}
            onClick={() => setTab('calendar')}
          >
            校历
          </button>
          <button
            type="button"
            className={`tab ${tab === 'knowledge' ? 'active' : ''}`}
            onClick={() => setTab('knowledge')}
          >
            知识库
          </button>
          <button
            type="button"
            className={`tab ${tab === 'policy' ? 'active' : ''}`}
            onClick={() => setTab('policy')}
          >
            审核策略
          </button>
          {isPlatformAdmin ? (
            <button
              type="button"
              className={`tab ${tab === 'releases' ? 'active' : ''}`}
              onClick={() => setTab('releases')}
            >
              发布管理
            </button>
          ) : null}
          {isPlatformAdmin ? (
            <button
              type="button"
              className={`tab ${tab === 'approvals' ? 'active' : ''}`}
              onClick={() => setTab('approvals')}
            >
              双人复核
            </button>
          ) : null}
          {isPlatformAdmin ? (
            <button
              type="button"
              className={`tab ${tab === 'admin-users' ? 'active' : ''}`}
              onClick={() => setTab('admin-users')}
            >
              管理员
            </button>
          ) : null}
        </nav>

        {STANDALONE_TABS.includes(tab) ? null : (
          <>
            {notice ? <div className="notice">{notice}</div> : null}
            {error ? <div className="error">{error}</div> : null}
          </>
        )}

        {tab === 'schools' ? (
          <SchoolsPanel principal={principal} />
        ) : tab === 'audit' ? (
          <AuditPanel />
        ) : tab === 'calendar' ? (
          <CalendarPanel />
        ) : tab === 'knowledge' ? (
          <KnowledgePanel />
        ) : tab === 'policy' ? (
          <PolicyPanel />
        ) : tab === 'releases' ? (
          <ReleasePanel />
        ) : tab === 'approvals' ? (
          <ApprovalsPanel actorId={principal?.actorId} />
        ) : tab === 'admin-users' ? (
          <AdminUsersPanel />
        ) : tab !== 'appeals' ? (
          <>
            <section className="panel">
              <div className="filters">
                <div className="field">
                  <label className="label" htmlFor="queue-school">
                    学校 ID（可选）
                  </label>
                  <input
                    id="queue-school"
                    className="input"
                    placeholder="学校 UUID"
                    value={queueFilters.schoolId}
                    onChange={(event) =>
                      setQueueFilters({ ...queueFilters, schoolId: event.target.value })
                    }
                  />
                </div>
                {tab === 'queue' ? (
                  <div className="field">
                    <label className="label" htmlFor="queue-target">
                      目标类型
                    </label>
                    <select
                      id="queue-target"
                      className="select"
                      value={queueFilters.targetType}
                      onChange={(event) =>
                        setQueueFilters({ ...queueFilters, targetType: event.target.value })
                      }
                    >
                      <option value="">全部</option>
                      <option value="post">帖子</option>
                      <option value="report">举报</option>
                    </select>
                  </div>
                ) : null}
                {tab === 'queue' ? (
                  <div className="field">
                    <label className="label" htmlFor="queue-type">
                      帖子类型
                    </label>
                    <select
                      id="queue-type"
                      className="select"
                      value={queueFilters.type}
                      onChange={(event) =>
                        setQueueFilters({ ...queueFilters, type: event.target.value })
                      }
                    >
                      {POST_TYPE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="field">
                  <label className="label" htmlFor="queue-status">
                    状态
                  </label>
                  <select
                    id="queue-status"
                    className="select"
                    value={queueFilters.status}
                    onChange={(event) =>
                      setQueueFilters({ ...queueFilters, status: event.target.value })
                    }
                  >
                    <option value="pending">待处理</option>
                    <option value="approved">已通过 / 已受理</option>
                    <option value="rejected">已驳回</option>
                    <option value="takedown">已下架</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="queue-risk">
                    最低风险分
                  </label>
                  <input
                    id="queue-risk"
                    className="input"
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    placeholder="0 ~ 1"
                    value={queueFilters.minRisk}
                    onChange={(event) =>
                      setQueueFilters({ ...queueFilters, minRisk: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="queue-from">
                    创建时间起
                  </label>
                  <input
                    id="queue-from"
                    className="input"
                    type="datetime-local"
                    value={queueFilters.from}
                    onChange={(event) =>
                      setQueueFilters({ ...queueFilters, from: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="queue-to">
                    创建时间止
                  </label>
                  <input
                    id="queue-to"
                    className="input"
                    type="datetime-local"
                    value={queueFilters.to}
                    onChange={(event) =>
                      setQueueFilters({ ...queueFilters, to: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label">&nbsp;</label>
                  <button
                    type="button"
                    className="btn"
                    disabled={loading}
                    onClick={() => void loadQueue()}
                  >
                    {loading ? '加载中…' : '查询'}
                  </button>
                </div>
              </div>
            </section>

            <section className="panel">
              <div className="row" style={{ marginBottom: 10, alignItems: 'flex-end' }}>
                <div className="field" style={{ flex: '1 1 280px' }}>
                  <label className="label" htmlFor="decision-reason">
                    处置理由（驳回 / 下架 / 封禁必须给出可展示理由；通过也需填写摘要）
                  </label>
                  <input
                    id="decision-reason"
                    className="input"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
                <div className="field" style={{ flex: '1 1 220px' }}>
                  <label className="label" htmlFor="decision-note">
                    备注（可选，写入审计或作为举报回执补充）
                  </label>
                  <input
                    id="decision-note"
                    className="input"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              </div>

              <div className="row between" style={{ marginBottom: 12 }}>
                <div className="row">
                  <label className="row muted" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={selectedAll}
                      onChange={(event) => {
                        setSelectedIds(
                          event.target.checked
                            ? new Set(pendingItems.map((item) => item.id))
                            : new Set()
                        )
                      }}
                    />
                    全选待处理
                  </label>
                  <select
                    className="select"
                    style={{ width: 140 }}
                    aria-label="批量处置动作"
                    value={batchDecision}
                    onChange={(event) =>
                      setBatchDecision(event.target.value as ModerationDecisionKind)
                    }
                  >
                    <option value="approve">
                      {tab === 'reports' ? '受理' : '通过'}
                    </option>
                    <option value="reject">驳回</option>
                    <option value="takedown">下架</option>
                    <option value="ban">封禁</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || selectedIds.size === 0}
                    onClick={() => void batchDecide()}
                  >
                    批量处置（{selectedIds.size}）
                  </button>
                </div>
                <span className="muted">本页 {items.length} 条</span>
              </div>

              {items.length === 0 ? (
                <div className="empty">
                  {loading ? '正在加载审核队列…' : '当前筛选条件下没有审核项'}
                </div>
              ) : (
                items.map((item) => (
                  <article key={item.id} className="item">
                    <div className="item-head">
                      <div className="row" style={{ alignItems: 'flex-start' }}>
                        {item.status === 'pending' ? (
                          <input
                            type="checkbox"
                            aria-label="选择审核项"
                            checked={selectedIds.has(item.id)}
                            onChange={() => toggleSelect(item.id)}
                          />
                        ) : null}
                        <div>
                          <div className="item-title">
                            {item.targetType === 'report' ? '举报' : '帖子'} ·{' '}
                            {item.preview || item.id}
                          </div>
                          <div className="row" style={{ marginTop: 6 }}>
                            <span className={riskClass(item.riskScore)}>
                              风险 {item.riskScore.toFixed(2)}
                            </span>
                            <span className="badge">
                              {STATUS_LABELS[item.status] ?? item.status}
                            </span>
                            <span className="badge">学校 {item.schoolId.slice(0, 8)}…</span>
                            <span className="muted">{formatTime(item.createdAt)}</span>
                          </div>
                          {item.matchedRules.length > 0 ? (
                            <div className="chips" style={{ marginTop: 6 }}>
                              {item.matchedRules.map((rule) => (
                                <span key={rule} className="chip">
                                  {rule}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      {item.status === 'pending' ? (
                        <div className="row">
                          {tab === 'reports' ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'approve')}
                              >
                                受理
                              </button>
                              <button
                                type="button"
                                className="btn"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'reject')}
                              >
                                驳回
                              </button>
                              <button
                                type="button"
                                className="btn btn-warn"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'takedown')}
                              >
                                下架
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'ban')}
                              >
                                封禁
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'approve')}
                              >
                                通过
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'reject')}
                              >
                                驳回
                              </button>
                              <button
                                type="button"
                                className="btn btn-warn"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'takedown')}
                              >
                                下架
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                disabled={busy}
                                onClick={() => void decideItem(item, 'ban')}
                              >
                                封禁
                              </button>
                            </>
                          )}
                        </div>
                      ) : (
                        <div className="muted">
                          {item.decision
                            ? `${DECISION_LABELS[item.decision] ?? item.decision}`
                            : ''}
                          {item.decisionReason ? `：${item.decisionReason}` : ''}
                          {item.decidedAt ? `（${formatTime(item.decidedAt)}）` : ''}
                        </div>
                      )}
                    </div>
                    {renderContent(item)}
                  </article>
                ))
              )}

              <div className="pagination">
                <button
                  type="button"
                  className="btn"
                  disabled={loading}
                  onClick={() => void loadQueue()}
                >
                  刷新 / 第一页
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={loading || !page.hasMore || !page.nextCursor}
                  onClick={() => void loadQueue(page.nextCursor)}
                >
                  下一页
                </button>
              </div>
            </section>
          </>
        ) : (
          <>
            <section className="panel">
              <div className="filters">
                <div className="field">
                  <label className="label" htmlFor="appeal-school">
                    学校 ID（可选）
                  </label>
                  <input
                    id="appeal-school"
                    className="input"
                    placeholder="学校 UUID"
                    value={appealFilters.schoolId}
                    onChange={(event) =>
                      setAppealFilters({ ...appealFilters, schoolId: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="appeal-status">
                    申诉状态
                  </label>
                  <select
                    id="appeal-status"
                    className="select"
                    value={appealFilters.status}
                    onChange={(event) =>
                      setAppealFilters({ ...appealFilters, status: event.target.value })
                    }
                  >
                    <option value="pending">待处理</option>
                    <option value="accepted">已通过</option>
                    <option value="rejected">已驳回</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="appeal-note">
                    处理备注（可选）
                  </label>
                  <input
                    id="appeal-note"
                    className="input"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">&nbsp;</label>
                  <button
                    type="button"
                    className="btn"
                    disabled={loading}
                    onClick={() => void loadAppeals()}
                  >
                    {loading ? '加载中…' : '查询'}
                  </button>
                </div>
              </div>
            </section>
            <section className="panel">
              {appeals.length === 0 ? (
                <div className="empty">
                  {loading ? '正在加载申诉…' : '当前筛选条件下没有申诉'}
                </div>
              ) : (
                appeals.map((appeal) => (
                  <article key={appeal.id} className="item">
                    <div className="item-head">
                      <div>
                        <div className="item-title">《{appeal.postTitle}》</div>
                        <div className="row" style={{ marginTop: 6 }}>
                          <span className="badge">{appeal.status === 'pending' ? '待处理' : appeal.status === 'accepted' ? '已通过' : '已驳回'}</span>
                          <span className="badge">帖子状态：{appeal.postStatus}</span>
                          <span className="badge">学校 {appeal.schoolId.slice(0, 8)}…</span>
                          <span className="muted">{formatTime(appeal.createdAt)}</span>
                        </div>
                        <p className="item-preview">申诉理由：{appeal.reason}</p>
                        {appeal.note ? <p className="item-preview">处理备注：{appeal.note}</p> : null}
                      </div>
                      {appeal.status === 'pending' ? (
                        <div className="row">
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={busy}
                            onClick={() => void decideAppeal(appeal, 'accept')}
                          >
                            通过申诉并恢复发布
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger"
                            disabled={busy}
                            onClick={() => void decideAppeal(appeal, 'reject')}
                          >
                            驳回申诉
                          </button>
                        </div>
                      ) : (
                        <div className="muted">
                          {appeal.decidedAt ? `处理于 ${formatTime(appeal.decidedAt)}` : ''}
                        </div>
                      )}
                    </div>
                  </article>
                ))
              )}
              <div className="pagination">
                <button
                  type="button"
                  className="btn"
                  disabled={loading}
                  onClick={() => void loadAppeals()}
                >
                  刷新 / 第一页
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={loading || !appealPage.hasMore || !appealPage.nextCursor}
                  onClick={() => void loadAppeals(appealPage.nextCursor)}
                >
                  下一页
                </button>
              </div>
            </section>
          </>
        )}
      </main>
    </>
  )
}
