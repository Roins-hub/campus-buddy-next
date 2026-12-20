'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, readProblem, redirectIfUnauthorized, toIso, apiFetch } from '@/lib/client'
import type { AuditLog, AuditLogListResponse, PageMeta } from '@/lib/types'

const ACTOR_TYPE_LABELS: Record<string, string> = {
  user: '用户',
  admin: '管理员',
  system: '系统'
}

const COMMON_ACTIONS = [
  'admin.login',
  'admin.user.create',
  'admin.user.update',
  'admin.approval.request',
  'admin.approval.approve',
  'admin.approval.reject',
  'school.create',
  'school.update',
  'school.calendar.update',
  'school.moderation_policy.update',
  'knowledge.doc.upload',
  'knowledge.doc.delete',
  'release.desktop.publish',
  'release.desktop.update',
  'release.desktop.rollback',
  'moderation.approve',
  'moderation.reject',
  'moderation.takedown',
  'moderation.ban',
  'report.decided',
  'appeal.decided',
  'privacy.export',
  'privacy.delete',
  'privacy.purge'
]

interface AuditFilters {
  schoolId: string
  actorType: string
  actorId: string
  action: string
  q: string
  from: string
  to: string
}

function buildQuery(filters: AuditFilters, cursor?: string, limit?: string): string {
  const params = new URLSearchParams()
  if (limit) params.set('limit', limit)
  if (filters.schoolId.trim()) params.set('schoolId', filters.schoolId.trim())
  if (filters.actorType) params.set('actorType', filters.actorType)
  if (filters.actorId.trim()) params.set('actorId', filters.actorId.trim())
  if (filters.action.trim()) params.set('action', filters.action.trim())
  if (filters.q.trim()) params.set('q', filters.q.trim())
  const from = toIso(filters.from)
  if (from) params.set('from', from)
  const to = toIso(filters.to)
  if (to) params.set('to', to)
  if (cursor) params.set('cursor', cursor)
  return params.toString()
}

function filenameFromDisposition(disposition: string | null): string {
  if (!disposition) return 'audit-logs.csv'
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition)
  return match && match[1] ? decodeURIComponent(match[1].replace(/"$/, '')) : 'audit-logs.csv'
}

export function AuditPanel(): JSX.Element {
  const [filters, setFilters] = useState<AuditFilters>({
    schoolId: '',
    actorType: '',
    actorId: '',
    action: '',
    q: '',
    from: '',
    to: ''
  })
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadLogs = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const query = buildQuery(filters, cursor, '20')
        const response = await apiFetch(`/api/admin/audit-logs?${query}`, { cache: 'no-store' })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载审计日志失败')
          return
        }
        const body = (await response.json()) as AuditLogListResponse
        setLogs(body.items)
        setPage(body.page ?? {})
      } catch {
        setError('加载审计日志失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [filters]
  )

  useEffect(() => {
    void loadLogs()
  }, [loadLogs])

  const exportCsv = async (): Promise<void> => {
    setExporting(true)
    setError(null)
    setNotice(null)
    try {
      const query = buildQuery(filters, undefined, '1000')
      const response = await apiFetch(`/api/admin/audit-logs/export?${query}`, {
        cache: 'no-store'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '导出审计日志失败')
        return
      }
      const blob = await response.blob()
      const filename = filenameFromDisposition(response.headers.get('content-disposition'))
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      setNotice(`已导出审计日志 CSV：${filename}`)
    } catch {
      setError('导出审计日志失败，请稍后重试')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="error">{error}</div> : null}

      <section className="panel">
        <div className="filters">
          <div className="field">
            <label className="label" htmlFor="audit-school">
              学校 ID（可选）
            </label>
            <input
              id="audit-school"
              className="input"
              placeholder="学校 UUID"
              value={filters.schoolId}
              onChange={(event) => setFilters({ ...filters, schoolId: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-actor-type">
              操作人类型
            </label>
            <select
              id="audit-actor-type"
              className="select"
              value={filters.actorType}
              onChange={(event) => setFilters({ ...filters, actorType: event.target.value })}
            >
              <option value="">全部</option>
              <option value="user">用户</option>
              <option value="admin">管理员</option>
              <option value="system">系统</option>
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-actor-id">
              操作人 ID
            </label>
            <input
              id="audit-actor-id"
              className="input"
              placeholder="admin / 用户 UUID / privacy_purge"
              value={filters.actorId}
              onChange={(event) => setFilters({ ...filters, actorId: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-action">
              动作
            </label>
            <input
              id="audit-action"
              className="input"
              list="audit-actions"
              placeholder="如 school.update"
              value={filters.action}
              onChange={(event) => setFilters({ ...filters, action: event.target.value })}
            />
            <datalist id="audit-actions">
              {COMMON_ACTIONS.map((action) => (
                <option key={action} value={action} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-q">
              关键词（操作人 / 动作 / 对象 / 详情）
            </label>
            <input
              id="audit-q"
              className="input"
              maxLength={80}
              placeholder="如 school.update / 审批编号 / 关键词"
              value={filters.q}
              onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-from">
              时间起
            </label>
            <input
              id="audit-from"
              className="input"
              type="datetime-local"
              value={filters.from}
              onChange={(event) => setFilters({ ...filters, from: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="audit-to">
              时间止
            </label>
            <input
              id="audit-to"
              className="input"
              type="datetime-local"
              value={filters.to}
              onChange={(event) => setFilters({ ...filters, to: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={loading}
                onClick={() => void loadLogs()}
              >
                {loading ? '加载中…' : '查询'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={exporting}
                onClick={() => void exportCsv()}
              >
                {exporting ? '导出中…' : '导出 CSV'}
              </button>
            </div>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
          关键词 q 对操作人 ID、动作、对象与详情 JSON 做不区分大小写的模糊匹配。CSV 导出沿用当前筛选条件
          （最多 1000 条；控制面单次上限 5000 条），UTF-8 BOM，包含 id/时间/学校/操作人/动作/对象/详情摘要，
          不含正文全文、联系方式与凭据；学校管理员仅可检索本校审计。
        </p>
      </section>

      <section className="panel">
        {logs.length === 0 ? (
          <div className="empty">
            {loading ? '正在加载审计日志…' : '当前筛选条件下没有审计日志'}
          </div>
        ) : (
          logs.map((log) => (
            <article key={log.id} className="item">
              <div className="item-head">
                <div>
                  <div className="item-title">
                    {log.action}{' '}
                    <span className="muted">{log.target ? `→ ${log.target}` : ''}</span>
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className="badge">
                      {ACTOR_TYPE_LABELS[log.actorType] ?? log.actorType}：{log.actorId}
                    </span>
                    {log.schoolId ? (
                      <span className="badge">学校 {log.schoolId}</span>
                    ) : (
                      <span className="badge">平台级</span>
                    )}
                    <span className="muted">{formatTime(log.createdAt)}</span>
                  </div>
                </div>
                <span className="muted">{log.id.slice(0, 8)}…</span>
              </div>
              {log.detail && Object.keys(log.detail).length > 0 ? (
                <div className="item-body">
                  <pre className="snapshot">{JSON.stringify(log.detail, null, 2)}</pre>
                </div>
              ) : null}
            </article>
          ))
        )}

        <div className="pagination">
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadLogs()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadLogs(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
