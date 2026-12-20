'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, problemText, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type { AdminRole, AdminUser, AdminUserListResponse, PageMeta } from '@/lib/types'
import { useAdminSchools } from '@/components/useAdminSchools'

const ROLE_LABELS: Record<AdminRole, string> = {
  platform_admin: '平台管理员',
  school_admin: '学校管理员'
}

export function AdminUsersPanel(): JSX.Element {
  const { schools } = useAdminSchools()
  const [users, setUsers] = useState<AdminUser[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AdminRole>('platform_admin')
  const [schoolId, setSchoolId] = useState('')
  const [displayName, setDisplayName] = useState('')

  const loadUsers = useCallback(async (cursor?: string): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      params.set('limit', '20')
      if (cursor) params.set('cursor', cursor)
      const response = await apiFetch(`/api/admin/admin-users?${params.toString()}`, {
        cache: 'no-store'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '加载管理员账号失败'))
        return
      }
      const body = (await response.json()) as AdminUserListResponse
      setUsers(body.items)
      setPage(body.page ?? {})
    } catch {
      setError('加载管理员账号失败，请检查控制面是否可用')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  const createUser = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    const trimmedUsername = username.trim().toLowerCase()
    if (!trimmedUsername) {
      setError('请填写用户名')
      return
    }
    if (password.length < 8) {
      setError('密码长度至少 8 位')
      return
    }
    if (role === 'school_admin' && !schoolId) {
      setError('学校管理员必须选择绑定学校')
      return
    }
    const payload: Record<string, unknown> = {
      username: trimmedUsername,
      password,
      role
    }
    if (displayName.trim()) payload.displayName = displayName.trim()
    if (role === 'school_admin') payload.schoolId = schoolId
    setBusy(true)
    try {
      const response = await apiFetch('/api/admin/admin-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '新建管理员账号失败'))
        return
      }
      const saved = (await response.json()) as AdminUser
      setNotice(`已创建管理员账号「${saved.username}」（${ROLE_LABELS[saved.role]}）`)
      setUsername('')
      setPassword('')
      setDisplayName('')
      setSchoolId('')
      await loadUsers()
    } catch {
      setError('新建管理员账号失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const patchUser = async (user: AdminUser, body: Record<string, unknown>, successText: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/admin-users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '更新管理员账号失败'))
        return
      }
      setNotice(successText)
      await loadUsers()
    } catch {
      setError('更新管理员账号失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const toggleStatus = (user: AdminUser): void => {
    if (user.status === 'active') {
      if (!window.confirm(`确认停用管理员「${user.username}」？其现有登录会话将立即失效。`)) return
      void patchUser(user, { status: 'disabled' }, `已停用管理员「${user.username}」`)
    } else {
      void patchUser(user, { status: 'active' }, `已启用管理员「${user.username}」`)
    }
  }

  const resetPassword = (user: AdminUser): void => {
    const input = window.prompt(`为「${user.username}」设置新密码（至少 8 位）`, '')
    if (input === null) return
    if (input.length < 8) {
      setError('密码长度至少 8 位')
      return
    }
    void patchUser(user, { password: input }, `已重置「${user.username}」的密码并撤销其会话`)
  }

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="error">{error}</div> : null}

      <section className="panel">
        <strong>新建管理员账号</strong>
        <p className="muted" style={{ marginTop: 6 }}>
          platform_admin 拥有全部权限；school_admin 必须绑定一所学校，只能管理本校学校信息、校历、知识库、审核策略、
          审核队列/举报/申诉与本校审计，不能访问发布管理、管理员账号与双人复核。密码使用 PBKDF2-HMAC-SHA256 加盐存储。
        </p>
        <div className="filters" style={{ marginTop: 10 }}>
          <div className="field">
            <label className="label" htmlFor="admin-user-username">
              用户名（3～32 位小写字母/数字/._-）
            </label>
            <input
              id="admin-user-username"
              className="input"
              autoComplete="off"
              placeholder="如 school.admin"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="admin-user-password">
              初始密码（至少 8 位）
            </label>
            <input
              id="admin-user-password"
              className="input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="admin-user-role">
              角色
            </label>
            <select
              id="admin-user-role"
              className="select"
              value={role}
              onChange={(event) => setRole(event.target.value as AdminRole)}
            >
              <option value="platform_admin">平台管理员（platform_admin）</option>
              <option value="school_admin">学校管理员（school_admin）</option>
            </select>
          </div>
          {role === 'school_admin' ? (
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label className="label" htmlFor="admin-user-school">
                绑定学校
              </label>
              <select
                id="admin-user-school"
                className="select"
                value={schoolId}
                onChange={(event) => setSchoolId(event.target.value)}
              >
                <option value="">请选择学校</option>
                {schools.map((school) => (
                  <option key={school.id} value={school.id}>
                    {school.name}（{school.slug}）
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="field">
            <label className="label" htmlFor="admin-user-display">
              显示名（可空）
            </label>
            <input
              id="admin-user-display"
              className="input"
              maxLength={64}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void createUser()}
            >
              {busy ? '创建中…' : '新建管理员'}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        {users.length === 0 ? (
          <div className="empty">{loading ? '正在加载管理员账号…' : '暂无管理员账号'}</div>
        ) : (
          users.map((user) => (
            <article key={user.id} className="item">
              <div className="item-head">
                <div>
                  <div className="item-title">
                    {user.username}
                    {user.displayName ? <span className="muted">（{user.displayName}）</span> : null}
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className={user.role === 'platform_admin' ? 'badge badge-mid' : 'badge'}>
                      {ROLE_LABELS[user.role] ?? user.role}
                    </span>
                    <span
                      className={user.status === 'active' ? 'badge badge-low' : 'badge badge-risk'}
                    >
                      {user.status === 'active' ? '启用' : '已停用'}
                    </span>
                    {user.schoolId ? (
                      <span className="badge">学校 {user.schoolId.slice(0, 8)}…</span>
                    ) : (
                      <span className="badge">平台级</span>
                    )}
                    <span className="muted">
                      创建于 {formatTime(user.createdAt)}
                      {user.lastLoginAt ? `｜最近登录 ${formatTime(user.lastLoginAt)}` : '｜尚未登录'}
                    </span>
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    ID：{user.id}
                    {user.schoolId ? `｜学校：${user.schoolId}` : ''}
                  </div>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => resetPassword(user)}
                  >
                    重置密码
                  </button>
                  <button
                    type="button"
                    className={user.status === 'active' ? 'btn btn-warn' : 'btn btn-primary'}
                    disabled={busy}
                    onClick={() => toggleStatus(user)}
                  >
                    {user.status === 'active' ? '停用' : '启用'}
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
        <div className="pagination">
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadUsers()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadUsers(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
