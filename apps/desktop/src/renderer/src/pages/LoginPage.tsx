import { useState, type JSX } from 'react'

import { describeError } from '../../../shared/errors'
import type { AuthStatus, WireError } from '../../../shared/ipc-types'
import campusIcon from '../assets/campus-icon.svg'
import { btnPrimary, btnSecondary, inputCls } from '../ui'

interface LoginPageProps {
  onLoggedIn: (status: AuthStatus) => void
}

/** 邮箱验证码登录（演示环境验证码固定 123456）。首次启动的设备账号由主进程静默注册，不需要本页。 */
export function LoginPage({ onLoggedIn }: LoginPageProps): JSX.Element {
  const api = window.campusBuddy
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [error, setError] = useState<WireError | null>(null)

  const sendCode = async (): Promise<void> => {
    setError(null)
    setHint(null)
    if (!email.trim()) {
      setHint('请先输入邮箱')
      return
    }
    setSending(true)
    try {
      const result = await api.auth.emailCode({ email: email.trim(), purpose: 'login' })
      if (result.ok) {
        setHint('验证码已发送（当前为演示环境，验证码固定为 123456）')
      } else {
        setError(result.error ?? null)
      }
    } catch {
      setHint('发送验证码失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  const submit = async (): Promise<void> => {
    setError(null)
    if (!email.trim() || !/^\d{4,8}$/.test(code.trim())) {
      setHint('请输入邮箱与 6 位验证码')
      return
    }
    setSubmitting(true)
    try {
      const result = await api.auth.login({
        provider: 'email',
        payload: { email: email.trim(), code: code.trim() }
      })
      if (result.ok) {
        const status = await api.auth.status()
        onLoggedIn(status)
      } else {
        setError(result.error ?? { kind: 'AUTH_FAILED', message: '登录失败', retryable: false })
      }
    } catch {
      setHint('登录失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-app px-6 text-ink">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src={campusIcon} alt="" className="h-14 w-14 rounded-2xl shadow-ds-elevated" />
          <div>
            <p className="text-[10px] font-semibold tracking-[0.24em] text-muted uppercase">
              CAMPUS BUDDY
            </p>
            <h1 className="mt-1 text-[22px] leading-8 font-semibold tracking-tight">
              登录校园搭子
            </h1>
          </div>
        </div>
        <div className="ds-dialog-in rounded-3xl border border-hairline bg-surface p-7 shadow-ds-pop">
          <p className="text-[13px] leading-relaxed text-muted">
            默认使用本机设备账号（无需邮箱）。退出登录后可用邮箱验证码重新登录；当前为演示环境，验证码固定为
            123456。
          </p>

          <div className="mt-6 flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2">
              邮箱
              <input
                className={inputCls}
                type="email"
                value={email}
                placeholder="you@example.com"
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2">
              验证码
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  inputMode="numeric"
                  maxLength={8}
                  value={code}
                  placeholder="6 位数字"
                  onChange={(event) => setCode(event.target.value)}
                />
                <button
                  type="button"
                  className={`${btnSecondary} shrink-0`}
                  disabled={sending}
                  onClick={() => void sendCode()}
                >
                  {sending ? '发送中…' : '获取验证码'}
                </button>
              </div>
            </label>

            {hint ? <p className="text-[12px] text-muted">{hint}</p> : null}
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {describeError(error)}
              </p>
            ) : null}

            <button
              type="button"
              className={`${btnPrimary} mt-1 w-full`}
              disabled={submitting}
              onClick={() => void submit()}
            >
              {submitting ? '登录中…' : '登录'}
            </button>
          </div>
        </div>
        <p className="mt-4 text-center text-[11px] text-subtle-ink">
          校园账号密码只在本机绑定页输入，不会上传云端
        </p>
      </div>
    </main>
  )
}
