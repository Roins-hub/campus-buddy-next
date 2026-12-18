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

  const brand = (
    <div className="flex items-center gap-3">
      <img
        src={campusIcon}
        alt=""
        className="h-10 w-10 rounded-[12px] border border-hairline bg-surface p-0.5 shadow-ds-elevated"
      />
      <div>
        <p className="text-[10px] font-semibold tracking-[0.2em] text-muted uppercase">
          CAMPUS BUDDY
        </p>
        <p className="text-[15px] leading-5 font-semibold tracking-tight">校园搭子</p>
      </div>
    </div>
  )

  return (
    <main className="grid min-h-screen gap-3 bg-shell p-3 text-ink min-[900px]:grid-cols-[1.04fr_0.96fr]">
      <section className="ds-hero hidden flex-col justify-between rounded-[26px] p-9 min-[900px]:flex xl:p-11">
        <div className="flex items-center gap-3">
          <img
            src={campusIcon}
            alt=""
            className="h-10 w-10 rounded-[12px] border border-accent-ink/15 bg-accent-ink/10 p-0.5"
          />
          <div>
            <p className="text-[10px] font-semibold tracking-[0.2em] text-accent-ink/60 uppercase">
              CAMPUS BUDDY
            </p>
            <p className="text-[15px] leading-5 font-semibold tracking-tight text-accent-ink">
              校园搭子
            </p>
          </div>
        </div>

        <div className="max-w-[420px]">
          <p className="text-[10.5px] font-semibold tracking-[0.18em] text-accent-ink/60 uppercase">
            DESKTOP WORKSPACE
          </p>
          <h1 className="mt-3 text-[38px] leading-[46px] font-semibold tracking-[-0.04em] xl:text-[44px] xl:leading-[52px]">
            回到你的
            <br />
            校园工作台。
          </h1>
          <p className="mt-4 max-w-[360px] text-[13.5px] leading-relaxed text-accent-ink/70">
            课表、成绩、考试与校内制度检索，收进一个安静的本机工作台。只读查询，凭据只保存在本机。
          </p>
        </div>

        <div className="grid grid-cols-3 gap-4 border-t border-accent-ink/15 pt-5">
          {[
            { title: '只读查询', detail: '不代提交任何申请' },
            { title: '本机存储', detail: '凭据与 API Key 不上云' },
            { title: '桌面优先', detail: '助手、课表与校园广场' }
          ].map((item) => (
            <div key={item.title}>
              <p className="text-[13px] font-semibold text-accent-ink">{item.title}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-accent-ink/60">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="flex items-center justify-center rounded-[26px] border border-hairline bg-app px-6 py-10 shadow-ds-elevated sm:px-10">
        <div className="w-full max-w-[380px]">
          <div className="min-[900px]:hidden">{brand}</div>
          <div className="mt-8 min-[900px]:mt-0">
            <p className="text-[10.5px] font-semibold tracking-[0.18em] text-muted uppercase">
              LOGIN
            </p>
            <h2 className="mt-2 text-[28px] leading-[34px] font-semibold tracking-[-0.035em]">
              登录校园搭子
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              默认使用本机设备账号（无需邮箱）。退出登录后可用邮箱验证码重新登录；当前为演示环境，验证码固定为
              123456。
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-4 rounded-[22px] border border-hairline bg-surface p-6 shadow-ds-elevated">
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

            {hint ? <p className="text-[12px] leading-relaxed text-muted">{hint}</p> : null}
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {describeError(error)}
              </p>
            ) : null}

            <button
              type="button"
              className={`${btnPrimary} mt-0.5 h-10 w-full`}
              disabled={submitting}
              onClick={() => void submit()}
            >
              {submitting ? '登录中…' : '登录'}
            </button>
          </div>

          <p className="mt-4 text-center text-[11.5px] leading-relaxed text-subtle-ink">
            校园账号密码只在本机绑定页输入，不会上传云端
          </p>
        </div>
      </section>
    </main>
  )
}
