'use client'

import { apiFetch, withBasePath } from '@/lib/client'

import { useState, type FormEvent, type JSX } from 'react'

type LoginMode = 'account' | 'token' | 'forgot'

interface SessionResult {
  ok?: boolean
  message?: string
  details?: { mfaRequired?: boolean }
}

export function LoginForm(): JSX.Element {
  const [mode, setMode] = useState<LoginMode>('account')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [needMfa, setNeedMfa] = useState(false)
  const [token, setToken] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)
    if (mode === 'forgot') {
      const trimmedUsername = username.trim()
      if (!trimmedUsername || !resetCode.trim() || !newPassword) {
        setError('请输入管理员账号、邮箱验证码与新密码')
        return
      }
      if (newPassword.length < 8) {
        setError('新密码至少 8 位')
        return
      }
      setBusy(true)
      try {
        const response = await apiFetch('/api/session/password/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: trimmedUsername, code: resetCode.trim(), newPassword })
        })
        const result = (await response.json().catch(() => ({}))) as SessionResult
        if (!response.ok || !result.ok) {
          setError(result.message ?? '重置密码失败，请检查验证码是否正确或已过期')
          return
        }
        setNotice(result.message ?? '密码已重置，请使用新密码登录')
        setPassword('')
        setTotpCode('')
        setNeedMfa(false)
        setResetCode('')
        setNewPassword('')
        setMode('account')
      } catch {
        setError('无法连接管理台服务，请稍后重试')
      } finally {
        setBusy(false)
      }
      return
    }

    let body: Record<string, string>
    if (mode === 'account') {
      const trimmedUsername = username.trim()
      if (!trimmedUsername || !password) {
        setError('请输入管理员账号与密码')
        return
      }
      if (needMfa && !totpCode.trim()) {
        setError('请输入两步验证动态码')
        return
      }
      body = { username: trimmedUsername, password }
      if (totpCode.trim()) body.totpCode = totpCode.trim()
    } else {
      const trimmedToken = token.trim()
      if (!trimmedToken) {
        setError('请输入管理员令牌')
        return
      }
      body = { token: trimmedToken }
    }
    setBusy(true)
    try {
      const response = await apiFetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const result = (await response.json().catch(() => ({}))) as SessionResult
      if (!response.ok || !result.ok) {
        if (result.details?.mfaRequired || (result.message ?? '').includes('两步验证')) {
          setNeedMfa(true)
        }
        setError(result.message ?? '登录失败，请检查管理员账号或令牌与控制面配置')
        return
      }
      window.location.href = withBasePath('/queue')
    } catch {
      setError('无法连接管理台服务，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function sendResetCode(): Promise<void> {
    const trimmedUsername = username.trim()
    if (!trimmedUsername) {
      setError('请先输入管理员账号')
      return
    }
    setSendingCode(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch('/api/session/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUsername })
      })
      const result = (await response.json().catch(() => ({}))) as SessionResult
      if (!response.ok || !result.ok) {
        setError(result.message ?? '发送重置验证码失败')
        return
      }
      setNotice(result.message ?? '如果账号存在且已绑定邮箱，重置验证码已发送')
    } catch {
      setError('无法连接管理台服务，请稍后重试')
    } finally {
      setSendingCode(false)
    }
  }

  const switchMode = (next: LoginMode): void => {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  return (
    <>
      <div className="tabs" style={{ marginTop: 18 }} aria-label="登录方式">
        <button
          type="button"
          className={`tab ${mode === 'account' || mode === 'forgot' ? 'active' : ''}`}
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
        {notice ? (
          <div className="muted" role="status" style={{ marginBottom: 10 }}>
            {notice}
          </div>
        ) : null}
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
            {needMfa ? (
              <div className="field" style={{ marginTop: 10 }}>
                <label className="label" htmlFor="admin-totp">
                  两步验证动态码
                </label>
                <input
                  id="admin-totp"
                  className="input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={totpCode}
                  onChange={(event) => setTotpCode(event.target.value)}
                  placeholder="认证器中的 6 位数字"
                />
              </div>
            ) : null}
          </>
        ) : mode === 'token' ? (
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
        ) : (
          <>
            <div className="field">
              <label className="label" htmlFor="reset-username">
                管理员账号
              </label>
              <input
                id="reset-username"
                className="input"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="需要找回密码的管理员账号"
              />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label className="label" htmlFor="reset-code">
                邮箱验证码
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="reset-code"
                  className="input"
                  inputMode="numeric"
                  maxLength={8}
                  value={resetCode}
                  onChange={(event) => setResetCode(event.target.value)}
                  placeholder="6 位数字"
                />
                <button
                  type="button"
                  className="btn"
                  style={{ whiteSpace: 'nowrap' }}
                  disabled={sendingCode}
                  onClick={() => void sendResetCode()}
                >
                  {sendingCode ? '发送中…' : '发送验证码'}
                </button>
              </div>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label className="label" htmlFor="reset-password">
                新密码
              </label>
              <input
                id="reset-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="8～128 位"
              />
            </div>
          </>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: '100%', marginTop: 14 }}
          disabled={busy}
        >
          {busy
            ? '正在验证…'
            : mode === 'forgot'
              ? '重置密码'
              : mode === 'account' && needMfa
                ? '验证并进入管理台'
                : '进入管理台'}
        </button>
      </form>
      {mode === 'account' ? (
        <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
          <button
            type="button"
            className="tab"
            style={{ padding: 0, border: 'none', background: 'transparent' }}
            onClick={() => switchMode('forgot')}
          >
            忘记密码？通过绑定邮箱重置
          </button>
        </p>
      ) : mode === 'forgot' ? (
        <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
          <button
            type="button"
            className="tab"
            style={{ padding: 0, border: 'none', background: 'transparent' }}
            onClick={() => switchMode('account')}
          >
            返回账号密码登录
          </button>
        </p>
      ) : null}
      <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
        管理员账号由平台管理员在「管理员」页签创建（platform_admin / school_admin）；破窗令牌仅本地/测试环境启用，
        用于首次建号或应急。已启用两步验证的账号登录时需填写认证器动态码。
      </p>
    </>
  )
}
