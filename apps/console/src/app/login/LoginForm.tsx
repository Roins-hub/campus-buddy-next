'use client'

import { useState, type FormEvent, type JSX } from 'react'

type LoginMode = 'account' | 'token'

export function LoginForm(): JSX.Element {
  const [mode, setMode] = useState<LoginMode>('account')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    let body: Record<string, string>
    if (mode === 'account') {
      const trimmedUsername = username.trim()
      if (!trimmedUsername || !password) {
        setError('请输入管理员账号与密码')
        return
      }
      body = { username: trimmedUsername, password }
    } else {
      const trimmedToken = token.trim()
      if (!trimmedToken) {
        setError('请输入管理员令牌')
        return
      }
      body = { token: trimmedToken }
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const result = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string }
      if (!response.ok || !result.ok) {
        setError(result.message ?? '登录失败，请检查管理员账号或令牌与控制面配置')
        return
      }
      window.location.href = '/queue'
    } catch {
      setError('无法连接管理台服务，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const switchMode = (next: LoginMode): void => {
    setMode(next)
    setError(null)
  }

  return (
    <>
      <div className="tabs" style={{ marginTop: 18 }} aria-label="登录方式">
        <button
          type="button"
          className={`tab ${mode === 'account' ? 'active' : ''}`}
          onClick={() => switchMode('account')}
        >
          管理员账号
        </button>
        <button
          type="button"
          className={`tab ${mode === 'token' ? 'active' : ''}`}
          onClick={() => switchMode('token')}
        >
          破窗令牌
        </button>
      </div>
      <form onSubmit={(event) => void onSubmit(event)} style={{ marginTop: 14 }}>
        {error ? <div className="error">{error}</div> : null}
        {mode === 'account' ? (
          <>
            <div className="field">
              <label className="label" htmlFor="admin-username">
                管理员账号
              </label>
              <input
                id="admin-username"
                className="input"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="如 platform.admin"
              />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label className="label" htmlFor="admin-password">
                密码
              </label>
              <input
                id="admin-password"
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="至少 8 位"
              />
            </div>
          </>
        ) : (
          <div className="field">
            <label className="label" htmlFor="admin-token">
              管理员令牌
            </label>
            <input
              id="admin-token"
              className="input"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="CAMPUS_CP_ADMIN_TOKEN（仅 local/dev/test 启用）"
            />
          </div>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: '100%', marginTop: 14 }}
          disabled={busy}
        >
          {busy ? '正在验证…' : '进入管理台'}
        </button>
      </form>
      <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
        管理员账号由平台管理员在「管理员」页签创建（platform_admin / school_admin）；破窗令牌仅本地/测试环境启用，
        用于首次建号或应急。
      </p>
    </>
  )
}
