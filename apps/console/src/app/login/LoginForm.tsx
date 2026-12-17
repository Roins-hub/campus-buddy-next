'use client'

import { useState, type FormEvent, type JSX } from 'react'

export function LoginForm(): JSX.Element {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!token.trim()) {
      setError('请输入管理员令牌')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.trim() })
      })
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string }
      if (!response.ok || !body.ok) {
        setError(body.message ?? '登录失败，请检查管理员令牌与控制面配置')
        return
      }
      window.location.href = '/queue'
    } catch {
      setError('无法连接管理台服务，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} style={{ marginTop: 18 }}>
      {error ? <div className="error">{error}</div> : null}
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
          placeholder="CAMPUS_CP_ADMIN_TOKEN"
        />
      </div>
      <button
        type="submit"
        className="btn btn-primary"
        style={{ width: '100%', marginTop: 14 }}
        disabled={busy}
      >
        {busy ? '正在验证…' : '进入管理台'}
      </button>
    </form>
  )
}
