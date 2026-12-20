'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, problemText, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type {
  AdminApproval,
  AdminApprovalListResponse,
  ApprovalAction,
  ApprovalStatus,
  PageMeta,
  SchoolStatus
} from '@/lib/types'

const ACTION_LABELS: Record<ApprovalAction, string> = {
  'school.status.change': '学校状态变更',
  'release.desktop.rollback': '桌面发布回滚'
}

const STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: '待复核',
  rejected: '已驳回',
  executed: '已通过并执行'
}

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'pending', label: '待复核' },
  { value: 'executed', label: '已通过并执行' },
  { value: 'rejected', label: '已驳回' },
  { value: '', label: '全部' }
]

const SCHOOL_STATUS_OPTIONS: Array<{ value: SchoolStatus; label: string }> = [
  { value: 'suspended', label: '停用（suspended）' },
  { value: 'active', label: '启用（active）' },
  { value: 'pilot', label: '试点（pilot）' },
  { value: 'draft', label: '草稿（draft）' }
]

function statusBadgeClass(status: ApprovalStatus): string {
  if (status === 'pending') return 'badge badge-mid'
  if (status === 'executed') return 'badge badge-low'
  return 'badge badge-risk'
}

export function ApprovalsPanel({ actorId }: { actorId?: string }): JSX.Element {
  const [filters, setFilters] = useState({ status: 'pending', action: '' })
  const [approvals, setApprovals] = useState<AdminApproval[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [action, setAction] = useState<ApprovalAction>('school.status.change')
  const [targetId, setTargetId] = useState('')
  const [targetStatus, setTargetStatus] = useState<SchoolStatus>('suspended')
  const [reason, setReason] = useState('')

  const loadApprovals = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('limit', '20')
        if (filters.status) params.set('status', filters.status)
        if (filters.action) params.set('action', filters.action)
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(`/api/admin/approvals?${params.toString()}`, {
          cache: 'no-store'
        })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problemText(problem, '加载复核申请失败'))
          return
        }
        const body = (await response.json()) as AdminApprovalListResponse
        setApprovals(body.items)
        setPage(body.page ?? {})
      } catch {
        setError('加载复核申请失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [filters]
  )

  useEffect(() => {
    void loadApprovals()
  }, [loadApprovals])

  const submitRequest = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    const trimmedTarget = targetId.trim()
    const trimmedReason = reason.trim()
    if (!trimmedTarget) {
      setError('请填写目标 ID（学校 ID 或桌面发布记录 ID）')
      return
    }
    if (!trimmedReason) {
      setError('请填写申请原因')
      return
    }
    const payload: Record<string, unknown> = {
      action,
      targetId: trimmedTarget,
      reason: trimmedReason
    }
    if (action === 'school.status.change') payload.targetStatus = targetStatus
    setBusy(true)
    try {
      const response = await apiFetch('/api/admin/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '提交复核申请失败'))
        return
      }
      setNotice(`已提交复核申请：${ACTION_LABELS[action]}（等待另一名平台管理员复核）`)
      setTargetId('')
      setReason('')
      await loadApprovals()
    } catch {
      setError('提交复核申请失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const decide = async (approval: AdminApproval, decision: 'approve' | 'reject'): Promise<void> => {
    let note: string | undefined
    if (decision === 'approve') {
      if (!window.confirm(`确认通过并立即执行「${ACTION_LABELS[approval.action]}」？`)) return
    } else {
      const input = window.prompt('驳回说明（可选，写入审计）', '')
      if (input === null) return
      note = input.trim() || undefined
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(
        `/api/admin/approvals/${approval.id}/${decision === 'approve' ? 'approve' : 'reject'}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(note ? { note } : {})
        }
      )
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, decision === 'approve' ? '通过复核失败' : '驳回复核失败'))
        return
      }
      setNotice(
        decision === 'approve'
          ? `已通过并执行：${ACTION_LABELS[approval.action]}`
          : `已驳回：${ACTION_LABELS[approval.action]}`
      )
      await loadApprovals()
    } catch {
      setError('复核处置失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="error">{error}</div> : null}

      <section className="panel">
        <strong>提交高风险操作复核申请</strong>
        <p className="muted" style={{ marginTop: 6 }}>
          学校状态变更与桌面发布回滚需双人复核：由一名平台管理员提交申请，另一名平台管理员通过后立即执行；
          申请人不得复核自己提交的申请。
        </p>
        <div className="filters" style={{ marginTop: 10 }}>
          <div className="field">
            <label className="label" htmlFor="approval-action">
              动作
            </label>
            <select
              id="approval-action"
              className="select"
              value={action}
              onChange={(event) => setAction(event.target.value as ApprovalAction)}
            >
              <option value="school.status.change">学校状态变更</option>
              <option value="release.desktop.rollback">桌面发布回滚</option>
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 320px' }}>
            <label className="label" htmlFor="approval-target">
              目标 ID（{action === 'school.status.change' ? '学校 ID' : '桌面发布记录 ID'}）
            </label>
            <input
              id="approval-target"
              className="input"
              placeholder="目标 UUID"
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
            />
          </div>
          {action === 'school.status.change' ? (
            <div className="field">
              <label className="label" htmlFor="approval-target-status">
                目标状态
              </label>
              <select
                id="approval-target-status"
                className="select"
                value={targetStatus}
                onChange={(event) => setTargetStatus(event.target.value as SchoolStatus)}
              >
                {SCHOOL_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="field" style={{ flex: '1 1 280px' }}>
            <label className="label" htmlFor="approval-reason">
              申请原因
            </label>
            <input
              id="approval-reason"
              className="input"
              maxLength={300}
              placeholder="如：多次违规内容，申请停用学校"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void submitRequest()}
            >
              {busy ? '提交中…' : '提交申请'}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="filters">
          <div className="field">
            <label className="label" htmlFor="approval-filter-status">
              状态
            </label>
            <select
              id="approval-filter-status"
              className="select"
              value={filters.status}
              onChange={(event) => setFilters({ ...filters, status: event.target.value })}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="approval-filter-action">
              动作
            </label>
            <select
              id="approval-filter-action"
              className="select"
              value={filters.action}
              onChange={(event) => setFilters({ ...filters, action: event.target.value })}
            >
              <option value="">全部</option>
              <option value="school.status.change">学校状态变更</option>
              <option value="release.desktop.rollback">桌面发布回滚</option>
            </select>
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn"
              disabled={loading}
              onClick={() => void loadApprovals()}
            >
              {loading ? '加载中…' : '查询'}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        {approvals.length === 0 ? (
          <div className="empty">
            {loading ? '正在加载复核申请…' : '当前筛选条件下没有复核申请'}
          </div>
        ) : (
          approvals.map((approval) => {
            const ownRequest = actorId !== undefined && approval.requestedBy === actorId
            return (
              <article key={approval.id} className="item">
                <div className="item-head">
                  <div>
                    <div className="item-title">
                      {ACTION_LABELS[approval.action] ?? approval.action}{' '}
                      <span className="muted">目标 {approval.targetId}</span>
                    </div>
                    <div className="row" style={{ marginTop: 6 }}>
                      <span className={statusBadgeClass(approval.status)}>
                        {STATUS_LABELS[approval.status] ?? approval.status}
                      </span>
                      {approval.targetStatus ? (
                        <span className="badge">目标状态：{approval.targetStatus}</span>
                      ) : null}
                      {approval.schoolId ? (
                        <span className="badge">学校 {approval.schoolId.slice(0, 8)}…</span>
                      ) : (
                        <span className="badge">平台级</span>
                      )}
                      <span className="muted">申请人 {approval.requestedBy.slice(0, 8)}…</span>
                      <span className="muted">{formatTime(approval.requestedAt)}</span>
                    </div>
                    <p className="item-preview">申请原因：{approval.reason}</p>
                    {approval.status !== 'pending' ? (
                      <div className="muted">
                        {approval.status === 'executed' ? '通过并执行' : '驳回'}人：
                        {approval.decidedBy ?? '-'}
                        {approval.decidedAt ? `（${formatTime(approval.decidedAt)}）` : ''}
                        {approval.executedAt ? `｜执行于 ${formatTime(approval.executedAt)}` : ''}
                        {approval.decidedNote ? `｜说明：${approval.decidedNote}` : ''}
                      </div>
                    ) : null}
                  </div>
                  {approval.status === 'pending' ? (
                    ownRequest ? (
                      <div className="muted">等待其他平台管理员复核（申请人不得自审）</div>
                    ) : (
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busy}
                          onClick={() => void decide(approval, 'approve')}
                        >
                          通过并执行
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={busy}
                          onClick={() => void decide(approval, 'reject')}
                        >
                          驳回
                        </button>
                      </div>
                    )
                  ) : null}
                </div>
              </article>
            )
          })
        )}
        <div className="pagination">
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadApprovals()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadApprovals(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
