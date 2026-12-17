import { useState, type JSX } from 'react'

import type {
  AppInfo,
  AuthStatus,
  ConnectorStatus,
  SchoolItem,
  UpdateCheckResult,
  WireError
} from '../../../shared/ipc-types'
import { Badge, btnDanger, btnPrimary, btnSecondary, capabilityLabels, Card, inputCls, PageHeading } from '../ui'
import { BindingCard } from './BindingCard'

interface AccountPageProps {
  school: SchoolItem
  auth: AuthStatus
  connector: ConnectorStatus | null
  info: AppInfo | null
  bindBusy: boolean
  onBind: (switchAccount?: boolean) => void
  onLogoutBind: () => void
  onAuthChanged: () => Promise<void>
  onLogoutAccount: () => Promise<void>
  onOpenSchoolSwitch: () => void
  onOpenPrivacy: () => void
}

export function AccountPage({
  school,
  auth,
  connector,
  info,
  bindBusy,
  onBind,
  onLogoutBind,
  onAuthChanged,
  onLogoutAccount,
  onOpenSchoolSwitch,
  onOpenPrivacy
}: AccountPageProps): JSX.Element {
  const api = window.campusBuddy
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [error, setError] = useState<WireError | null>(null)
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'beta'>('stable')
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null)
  const [updateHint, setUpdateHint] = useState<string | null>(null)

  const checkUpdate = async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateHint(null)
    setUpdateResult(null)
    try {
      const result = await api.update.check({ channel: updateChannel })
      setUpdateResult(result)
      if (!result.available) {
        setUpdateHint('当前已是最新版本，或当前版本未配置更新签名公钥。')
      }
    } catch {
      setUpdateHint('检查更新失败，请稍后重试。')
    } finally {
      setUpdateBusy(false)
    }
  }

  const sendCode = async (): Promise<void> => {
    setError(null)
    setHint(null)
    if (!email.trim()) {
      setHint('请先输入邮箱')
      return
    }
    setSending(true)
    try {
      const result = await api.auth.emailCode({ email: email.trim(), purpose: 'bind_email' })
      if (result.ok) setHint('验证码已发送（演示环境固定为 123456）')
      else setError(result.error ?? null)
    } catch {
      setHint('发送验证码失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  const verify = async (): Promise<void> => {
    setError(null)
    if (!email.trim() || !/^\d{4,8}$/.test(code.trim())) {
      setHint('请输入邮箱与 6 位验证码')
      return
    }
    setVerifying(true)
    try {
      const result = await api.auth.emailVerify({
        email: email.trim(),
        code: code.trim(),
        purpose: 'bind_email'
      })
      if (result.ok) {
        setHint(`邮箱绑定成功：${result.emailMasked ?? ''}`)
        setCode('')
        await onAuthChanged()
      } else {
        setError(result.error ?? { kind: 'BAD_REQUEST', message: '绑定失败', retryable: false })
      }
    } catch {
      setHint('绑定失败，请稍后重试')
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading title="我的" description="账号、邮箱绑定、校园绑定状态与隐私说明。" />

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">账号与邮箱</h3>
          <Badge tone="emerald">设备账号</Badge>
        </div>
        <div className="grid gap-1 text-sm text-slate-300">
          <p>
            账号标识：
            <span className="font-mono text-xs text-slate-200">
              {auth.userId ? `${auth.userId.slice(0, 8)}…` : '—'}
            </span>
          </p>
          <p>
            绑定邮箱：{auth.emailMasked ? <Badge tone="emerald">{auth.emailMasked}</Badge> : <span className="text-slate-500">未绑定（可用于跨设备登录与找回）</span>}
          </p>
        </div>
        {!auth.emailMasked ? (
          <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-slate-900/40 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <input
                className={inputCls}
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  inputMode="numeric"
                  maxLength={8}
                  placeholder="6 位验证码"
                  value={code}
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
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className={btnPrimary}
                disabled={verifying}
                onClick={() => void verify()}
              >
                {verifying ? '绑定中…' : '绑定邮箱'}
              </button>
              <span className="text-xs text-slate-500">演示环境验证码固定为 123456</span>
            </div>
          </div>
        ) : null}
        {hint ? <p className="text-xs text-slate-400">{hint}</p> : null}
        {error ? (
          <p role="alert" className="text-sm text-rose-300">
            {error.message}
          </p>
        ) : null}
        <div>
          <button
            type="button"
            className={btnDanger}
            onClick={() => void onLogoutAccount()}
          >
            退出登录
          </button>
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">学校与校园绑定</h3>
          <button type="button" className={btnSecondary} onClick={onOpenSchoolSwitch}>
            切换学校
          </button>
        </div>
        <div className="grid gap-1 text-sm text-slate-300">
          <p>
            {school.name}（{school.shortName}）
            {school.city ? ` · ${school.city}` : ''}
          </p>
          <p className="text-xs text-slate-500">
            校区：{school.campuses.map((campus) => campus.name).join(' / ') || '未配置'} · 能力：
            {capabilityLabels(school.capabilities).join('、') || '无'}
          </p>
        </div>
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      </Card>

      <Card className="flex flex-col gap-2 text-sm leading-relaxed text-slate-400">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">隐私与只读声明</h3>
          <button type="button" className={btnSecondary} onClick={onOpenPrivacy}>
            前往隐私中心
          </button>
        </div>
        <p>· 校园账号密码只在本机 127.0.0.1 的一次性绑定页输入，并保存进操作系统钥匙串；Cookie 只存在内存。</p>
        <p>· 云端只保存随机绑定标识与掩码账号（如 20****34），不保存密码、Cookie 或完整学号。</p>
        <p>· 教务数据默认只保存在本机与短期缓存，服务端不落库；手工导入课表按学校分文件存储。</p>
        <p>· 校园系统仅支持只读查询，不代提交选课、评教、请假或缴费等写操作；需要办理时请前往学校官方入口。</p>
        <p>· 在隐私中心可管理用途同意、一键导出数据或删除账号；删除账号会立即清除本机凭据与缓存，云端匿名化并于 30 天后硬删残留。</p>
      </Card>

      <Card className="flex flex-col gap-3 text-sm text-slate-400">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">检查更新</h3>
          <div className="flex items-center gap-2">
            <select
              aria-label="更新渠道"
              className={`${inputCls} w-28`}
              value={updateChannel}
              onChange={(event) => setUpdateChannel(event.target.value as 'stable' | 'beta')}
            >
              <option value="stable">stable</option>
              <option value="beta">beta</option>
            </select>
            <button
              type="button"
              className={btnSecondary}
              disabled={updateBusy}
              onClick={() => void checkUpdate()}
            >
              {updateBusy ? '检查中…' : '检查更新'}
            </button>
          </div>
        </div>
        {updateResult?.available ? (
          <p className="text-xs leading-relaxed text-emerald-200">
            发现{updateResult.direction === 'rollback' ? '回滚版本' : '新版本'} v
            {updateResult.version}（{updateResult.channel}，sha256 {updateResult.sha256?.slice(0, 12)}…）
            {updateResult.releaseNotes ? `：${updateResult.releaseNotes}` : ''}
          </p>
        ) : null}
        {updateHint ? <p className="text-xs text-slate-500">{updateHint}</p> : null}
        <p className="text-xs text-slate-500">
          更新清单需通过 Ed25519 签名校验后才会提示；未配置签名公钥的环境默认不提示更新。
        </p>
      </Card>

      <Card className="flex flex-col gap-1 text-xs text-slate-500">
        <h3 className="mb-1 text-sm font-semibold text-slate-100">关于</h3>
        <p>
          校园搭子桌面端{info ? ` v${info.version}` : ''}
          {info ? ` · ${info.platform}/${info.arch}` : ''}
          {window.campusBuddy?.versions?.electron
            ? ` · Electron ${window.campusBuddy.versions.electron}`
            : ''}
        </p>
        <p>默认 mock 模式使用本地示例数据离线演示；real 模式连接控制面与本机连接器，真实学校接入需书面授权与 profile 配置。</p>
      </Card>
    </div>
  )
}
