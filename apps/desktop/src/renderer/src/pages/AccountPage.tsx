import { useEffect, useState, type JSX } from 'react'

import type {
  AppInfo,
  AuthStatus,
  ConnectorStatus,
  ModelSettings,
  RuntimeConfigInfo,
  RuntimeMode,
  RuntimeTestResult,
  SchoolItem,
  UpdateCheckResult,
  WireError
} from '../../../shared/ipc-types'
import {
  Badge,
  btnDanger,
  btnPrimary,
  btnSecondary,
  capabilityLabels,
  Card,
  ErrorNotice,
  inputCls,
  PageHeading
} from '../ui'
import { Select } from '../components/Select'
import { BindingCard } from './BindingCard'

type AccountSection = 'email' | 'school' | 'runtime' | 'model' | 'notify' | 'update' | 'privacy'

const ACCOUNT_SECTIONS: Array<{ id: AccountSection; label: string; targetId: string }> = [
  { id: 'email', label: '账号与邮箱', targetId: 'account-email' },
  { id: 'school', label: '学校与绑定', targetId: 'account-school' },
  { id: 'runtime', label: '服务与连接', targetId: 'account-runtime' },
  { id: 'model', label: '助手模型', targetId: 'account-model' },
  { id: 'notify', label: '桌面通知', targetId: 'account-notify' },
  { id: 'update', label: '检查更新', targetId: 'account-update' },
  { id: 'privacy', label: '隐私与关于', targetId: 'account-privacy' }
]

const MODEL_PRESETS: Array<{ label: string; baseUrl: string; model: string }> = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  {
    label: '通义千问兼容',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus'
  },
  { label: 'Ollama 本地', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
  { label: 'LM Studio 本地', baseUrl: 'http://127.0.0.1:1234/v1', model: 'local-model' }
]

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
  const [notifyEnabled, setNotifyEnabled] = useState(true)
  const [notifyHint, setNotifyHint] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [downloaded, setDownloaded] = useState<{
    filePath: string
    sizeBytes: number
    version: string
  } | null>(null)
  const [installing, setInstalling] = useState(false)
  const [installNotice, setInstallNotice] = useState<string | null>(null)
  const [updateError, setUpdateError] = useState<WireError | null>(null)
  // BYOK 自定义模型设置
  const [modelEnabled, setModelEnabled] = useState(false)
  const [modelBaseUrl, setModelBaseUrl] = useState('')
  const [modelName, setModelName] = useState('')
  const [modelApiKey, setModelApiKey] = useState('')
  const [modelKeySet, setModelKeySet] = useState(false)
  const [modelKeyMasked, setModelKeyMasked] = useState<string | undefined>(undefined)
  const [modelSaving, setModelSaving] = useState(false)
  const [modelTesting, setModelTesting] = useState(false)
  const [modelHint, setModelHint] = useState<string | null>(null)
  const [modelError, setModelError] = useState<WireError | null>(null)
  const [modelTestMessage, setModelTestMessage] = useState<string | null>(null)
  const [modelTestModels, setModelTestModels] = useState<string[]>([])
  // 运行模式与服务器配置（离线演示 / 真实控制面）
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeConfigInfo | null>(null)
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('mock')
  const [runtimeUrl, setRuntimeUrl] = useState('http://127.0.0.1:8000')
  const [runtimeTesting, setRuntimeTesting] = useState(false)
  const [runtimeSaving, setRuntimeSaving] = useState(false)
  const [runtimeHint, setRuntimeHint] = useState<string | null>(null)
  const [runtimeError, setRuntimeError] = useState<WireError | null>(null)
  const [runtimeTestResult, setRuntimeTestResult] = useState<RuntimeTestResult | null>(null)
  const [activeSection, setActiveSection] = useState<AccountSection>('email')

  const jumpToSection = (section: AccountSection, targetId: string): void => {
    setActiveSection(section)
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  useEffect(() => {
    let active = true
    void api.settings
      .get({ key: 'desktopNotifyEnabled' })
      .then((result) => {
        if (active && typeof result.value === 'boolean') setNotifyEnabled(result.value)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api])

  useEffect(() => {
    let active = true
    void api.model
      .get()
      .then((result) => {
        if (!active || !result.ok || !result.config) return
        const config = result.config
        setModelEnabled(config.enabled)
        setModelBaseUrl(config.baseUrl)
        setModelName(config.model)
        setModelKeySet(config.apiKeySet)
        setModelKeyMasked(config.apiKeyMasked)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api])

  useEffect(() => {
    let active = true
    void api.runtime
      .get()
      .then((result) => {
        if (!active || !result.ok || !result.info) return
        setRuntimeInfo(result.info)
        setRuntimeMode(result.info.mode)
        setRuntimeUrl(result.info.controlPlaneUrl)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [api])

  const testRuntimeServer = async (): Promise<void> => {
    setRuntimeTesting(true)
    setRuntimeError(null)
    setRuntimeHint(null)
    setRuntimeTestResult(null)
    try {
      const result = await api.runtime.test({ controlPlaneUrl: runtimeUrl.trim() })
      setRuntimeTestResult(result)
      if (!result.ok) {
        setRuntimeError(
          result.error ?? {
            kind: 'UPSTREAM_DOWN',
            message: '无法连接服务器，请检查地址、端口与网络',
            retryable: true
          }
        )
      }
    } catch {
      setRuntimeError({
        kind: 'UPSTREAM_DOWN',
        message: '连接测试失败，请检查服务器地址与网络',
        retryable: true
      })
    } finally {
      setRuntimeTesting(false)
    }
  }

  const saveRuntime = async (relaunch: boolean): Promise<void> => {
    setRuntimeSaving(true)
    setRuntimeError(null)
    setRuntimeHint(null)
    setRuntimeTestResult(null)
    try {
      const result = await api.runtime.set({
        mode: runtimeMode,
        controlPlaneUrl: runtimeUrl.trim()
      })
      if (!result.ok || !result.info) {
        setRuntimeError(
          result.error ?? {
            kind: 'BAD_REQUEST',
            message: '保存服务配置失败，请检查服务器地址',
            retryable: false
          }
        )
        return
      }
      setRuntimeInfo(result.info)
      setRuntimeMode(result.info.mode)
      setRuntimeUrl(result.info.controlPlaneUrl)
      if (relaunch) {
        setRuntimeHint('已保存，正在重启应用使配置生效…')
        await api.runtime.relaunch()
      } else {
        setRuntimeHint('已保存，重启应用后生效。')
      }
    } catch {
      setRuntimeError({ kind: 'INTERNAL', message: '保存服务配置失败，请稍后重试', retryable: true })
    } finally {
      setRuntimeSaving(false)
    }
  }

  const applyModelConfig = (config: ModelSettings): void => {
    setModelEnabled(config.enabled)
    setModelBaseUrl(config.baseUrl)
    setModelName(config.model)
    setModelKeySet(config.apiKeySet)
    setModelKeyMasked(config.apiKeyMasked)
    setModelApiKey('')
  }

  const saveModelSettings = async (clearApiKey = false): Promise<void> => {
    setModelSaving(true)
    setModelError(null)
    setModelHint(null)
    setModelTestMessage(null)
    setModelTestModels([])
    try {
      const result = await api.model.set({
        enabled: modelEnabled,
        baseUrl: modelBaseUrl,
        model: modelName,
        ...(modelApiKey.trim() ? { apiKey: modelApiKey } : {}),
        ...(clearApiKey ? { clearApiKey: true } : {})
      })
      if (result.ok && result.config) {
        applyModelConfig(result.config)
        setModelHint(
          modelEnabled
            ? '已保存：真实模式下助手将使用自定义模型（仍需本机控制面与助手运行时可用）。'
            : '已保存：当前使用默认模型网关。'
        )
      } else {
        setModelError(
          result.error ?? { kind: 'BAD_REQUEST', message: '保存模型设置失败', retryable: false }
        )
      }
    } catch {
      setModelError({ kind: 'INTERNAL', message: '保存模型设置失败，请稍后重试', retryable: true })
    } finally {
      setModelSaving(false)
    }
  }

  const testModelConnection = async (): Promise<void> => {
    setModelTesting(true)
    setModelError(null)
    setModelHint(null)
    setModelTestMessage(null)
    setModelTestModels([])
    try {
      const result = await api.model.test({
        baseUrl: modelBaseUrl,
        model: modelName,
        ...(modelApiKey.trim() ? { apiKey: modelApiKey } : {})
      })
      if (result.ok) {
        setModelTestMessage(result.message ?? '连接成功')
        setModelTestModels(result.models ?? [])
      } else {
        setModelError(
          result.error ?? {
            kind: 'MODEL_UNAVAILABLE',
            message: '连接测试失败，请检查 Base URL、模型名称与网络',
            retryable: true
          }
        )
      }
    } catch {
      setModelError({
        kind: 'MODEL_UNAVAILABLE',
        message: '连接测试失败，请检查 Base URL、模型名称与网络',
        retryable: true
      })
    } finally {
      setModelTesting(false)
    }
  }

  const toggleNotify = async (next: boolean): Promise<void> => {
    setNotifyEnabled(next)
    setNotifyHint(null)
    try {
      const result = await api.settings.set({ key: 'desktopNotifyEnabled', value: next })
      if (!result.ok) {
        setNotifyEnabled(!next)
        setNotifyHint('保存桌面通知开关失败，请稍后重试。')
      }
    } catch {
      setNotifyEnabled(!next)
      setNotifyHint('保存桌面通知开关失败，请稍后重试。')
    }
  }

  const checkUpdate = async (): Promise<void> => {
    setUpdateBusy(true)
    setUpdateHint(null)
    setUpdateResult(null)
    setDownloaded(null)
    setInstallNotice(null)
    setUpdateError(null)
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

  const downloadUpdate = async (): Promise<void> => {
    if (!updateResult?.available || !updateResult.downloadUrl || !updateResult.sha256 || !updateResult.version) {
      return
    }
    setDownloading(true)
    setUpdateError(null)
    setInstallNotice(null)
    try {
      const result = await api.update.download({
        downloadUrl: updateResult.downloadUrl,
        sha256: updateResult.sha256,
        version: updateResult.version
      })
      if (!result.ok || !result.filePath) {
        setUpdateError(
          result.error ?? {
            kind: 'INTERNAL',
            message: '下载更新失败，请稍后重试',
            retryable: true
          }
        )
        return
      }
      setDownloaded({
        filePath: result.filePath,
        sizeBytes: result.sizeBytes ?? 0,
        version: updateResult.version
      })
    } catch {
      setUpdateError({ kind: 'INTERNAL', message: '下载更新失败，请稍后重试', retryable: true })
    } finally {
      setDownloading(false)
    }
  }

  const installUpdate = async (): Promise<void> => {
    if (!downloaded) return
    setInstalling(true)
    setUpdateError(null)
    try {
      const result = await api.update.install({ filePath: downloaded.filePath })
      if (!result.ok) {
        setUpdateError(
          result.error ?? { kind: 'INTERNAL', message: '启动安装程序失败，请稍后重试', retryable: false }
        )
        return
      }
      setInstallNotice('安装程序已启动，请按向导完成安装；安装完成后重新打开校园搭子即可。')
    } catch {
      setUpdateError({ kind: 'INTERNAL', message: '启动安装程序失败，请稍后重试', retryable: false })
    } finally {
      setInstalling(false)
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
      if (result.ok) {
        setHint(
          runtimeInfo?.mode === 'real'
            ? '验证码已发送，请查收邮箱'
            : '验证码已发送（演示环境固定为 123456）'
        )
      }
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

  const accountLabel = auth.emailMasked ?? '设备账号'

  return (
    <div className="flex flex-col gap-8">
      <PageHeading
        title="我的"
        description="账号、邮箱绑定、校园绑定状态、助手模型与隐私说明。"
      />

      <div className="grid gap-8 min-[1100px]:grid-cols-[210px_minmax(0,1fr)] min-[1100px]:items-start min-[1100px]:gap-10">
        <aside className="flex min-w-0 flex-col gap-5 min-[1100px]:sticky min-[1100px]:top-0">
          <div className="ds-hero rounded-[24px] p-5">
            <div className="flex items-center gap-3.5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] bg-accent-ink/10 text-[18px] font-semibold text-accent-ink">
                {auth.emailMasked ? auth.emailMasked.slice(0, 1).toUpperCase() : '校'}
              </span>
              <div className="min-w-0">
                <p className="text-[12px] text-accent-ink/60">当前账号</p>
                <p className="mt-1 truncate text-[14px] font-semibold text-accent-ink">
                  {accountLabel}
                </p>
              </div>
            </div>
            <div className="mt-5 flex flex-col gap-2 text-[12.5px] text-accent-ink/70">
              <p className="truncate">{school.name}</p>
              <p className="flex items-center gap-2">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connector?.bound ? 'bg-accent-ink' : 'bg-accent-ink/40'
                  }`}
                />
                {connector?.bound ? '校园账号已绑定' : '校园账号未绑定'}
              </p>
            </div>
          </div>

          <Card
            padding="sm"
            className="flex flex-row gap-1 overflow-x-auto min-[1100px]:flex-col"
          >
            <p className="hidden px-3.5 pt-2 pb-1.5 text-[12px] text-muted min-[1100px]:block">
              设置导航
            </p>
            {ACCOUNT_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`flex h-10 shrink-0 items-center justify-center gap-2 rounded-[14px] px-3.5 text-[13.5px] font-medium transition-colors min-[1100px]:w-full min-[1100px]:justify-between ${
                  activeSection === item.id
                    ? 'bg-accent text-accent-ink shadow-ds-control'
                    : 'text-muted hover:bg-hover hover:text-ink'
                }`}
                onClick={() => jumpToSection(item.id, item.targetId)}
              >
                <span>{item.label}</span>
                {activeSection === item.id ? (
                  <span aria-hidden className="hidden text-[12px] opacity-70 min-[1100px]:inline">
                    →
                  </span>
                ) : null}
              </button>
            ))}
          </Card>
        </aside>

        <div className="flex min-w-0 flex-col gap-6">
          <Card id="account-email" className="flex scroll-mt-4 flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">账号与邮箱</h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  设备账号默认可用；绑定邮箱后支持跨设备登录与找回。
                </p>
              </div>
              <Badge tone="emerald">设备账号</Badge>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-[18px] bg-panel p-4">
                <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                  账号标识
                </p>
                <p className="mt-1 truncate font-mono text-[13px] text-ink">
                  {auth.userId ? `${auth.userId.slice(0, 8)}…` : '—'}
                </p>
              </div>
              <div className="rounded-[18px] bg-panel p-4">
                <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                  绑定邮箱
                </p>
                <div className="mt-1.5">
                  {auth.emailMasked ? (
                    <Badge tone="emerald">{auth.emailMasked}</Badge>
                  ) : (
                    <span className="text-[12.5px] text-muted">
                      未绑定（可用于跨设备登录与找回）
                    </span>
                  )}
                </div>
              </div>
            </div>
            {!auth.emailMasked ? (
              runtimeInfo?.mode === 'real' ? (
                <div className="rounded-[20px] bg-panel p-5 text-[12.5px] leading-relaxed text-muted">
                  当前连接的真实服务器暂未接入邮件通道，邮箱绑定暂不可用；本机设备账号可正常使用。
                </div>
              ) : (
                <div className="flex flex-col gap-4 rounded-[20px] bg-panel p-5">
                  <p className="text-[12px] font-semibold text-ink-2">绑定邮箱</p>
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
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      className={btnPrimary}
                      disabled={verifying}
                      onClick={() => void verify()}
                    >
                      {verifying ? '绑定中…' : '绑定邮箱'}
                    </button>
                    <span className="text-[12px] text-muted">演示环境验证码固定为 123456</span>
                  </div>
                </div>
              )
            ) : null}
            {hint ? <p className="text-[12px] text-muted">{hint}</p> : null}
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {error.message}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
              <p className="text-[12px] text-muted">退出登录会回到登录页，不会删除本机数据。</p>
              <button
                type="button"
                className={`${btnDanger} h-8 px-3 text-[12px]`}
                onClick={() => void onLogoutAccount()}
              >
                退出登录
              </button>
            </div>
          </Card>

          <section id="account-school" className="flex scroll-mt-4 flex-col gap-3">
            <Card className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-accent text-[15px] font-semibold text-accent-ink">
                    {(school.shortName || school.name).slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                      学校与校园绑定
                    </h3>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted">
                      {school.name}（{school.shortName}）
                      {school.city ? ` · ${school.city}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className={`${btnSecondary} h-8 px-3 text-[12px]`}
                  onClick={onOpenSchoolSwitch}
                >
                  切换学校
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="rounded-[18px] bg-panel p-4">
                  <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                    校区
                  </p>
                  <p className="mt-1 text-[13px] font-medium text-ink">
                    {school.campuses.map((campus) => campus.name).join(' / ') || '未配置'}
                  </p>
                </div>
                <div className="rounded-[18px] bg-panel p-4">
                  <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                    可用能力
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {capabilityLabels(school.capabilities).length > 0 ? (
                      capabilityLabels(school.capabilities).map((label) => (
                        <span
                          key={label}
                          className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-2"
                        >
                          {label}
                        </span>
                      ))
                    ) : (
                      <span className="text-[12.5px] text-muted">无</span>
                    )}
                  </div>
                </div>
              </div>
            </Card>
            <BindingCard
              school={school}
              status={connector}
              busy={bindBusy}
              onBind={onBind}
              onLogout={onLogoutBind}
            />
          </section>

          <Card id="account-runtime" className="flex scroll-mt-4 flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-accent text-[12.5px] font-semibold text-accent-ink">
                  联
                </span>
                <div className="min-w-0">
                  <h3 className="text-[17px] font-semibold tracking-tight text-ink">服务与连接</h3>
                  <p className="mt-1 max-w-[560px] text-[12.5px] leading-relaxed text-muted">
                    搭子广场、审核、站内通知与账号是多人协作能力：离线演示模式的数据只保存在本机；
                    连接校园搭子控制面服务器后，由服务器统一提供真实多用户广场与账号服务。
                  </p>
                </div>
              </div>
              <Badge tone={runtimeInfo?.mode === 'real' ? 'emerald' : 'amber'}>
                {runtimeInfo?.mode === 'real' ? '真实服务' : '离线演示'}
              </Badge>
            </div>

            {runtimeInfo?.envLocked ? (
              <div className="rounded-[18px] bg-panel px-4 py-3.5 text-[12.5px] leading-relaxed text-muted">
                当前运行模式由环境变量{' '}
                <span className="font-mono text-[11.5px]">CAMPUS_DESKTOP_BACKEND</span> /{' '}
                <span className="font-mono text-[11.5px]">CAMPUS_DESKTOP_CONTROL_PLANE_URL</span>{' '}
                指定，应用内只读展示（
                {runtimeInfo.mode === 'real'
                  ? `真实服务：${runtimeInfo.controlPlaneUrl}`
                  : '离线演示模式'}
                ）。如需切换，请调整启动环境变量。
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div>
                  <p className="text-[12.5px] font-medium text-ink-2">运行模式</p>
                  <div className="mt-2.5 inline-flex w-full max-w-[360px] items-center gap-1 rounded-full bg-panel p-1">
                    <button
                      type="button"
                      className={`h-9 flex-1 rounded-full px-4 text-[13px] font-medium transition-colors ${
                        runtimeMode === 'mock'
                          ? 'bg-accent text-accent-ink shadow-ds-control'
                          : 'text-muted hover:text-ink'
                      }`}
                      onClick={() => {
                        setRuntimeMode('mock')
                        setRuntimeHint(null)
                        setRuntimeError(null)
                        setRuntimeTestResult(null)
                      }}
                    >
                      离线演示
                    </button>
                    <button
                      type="button"
                      className={`h-9 flex-1 rounded-full px-4 text-[13px] font-medium transition-colors ${
                        runtimeMode === 'real'
                          ? 'bg-accent text-accent-ink shadow-ds-control'
                          : 'text-muted hover:text-ink'
                      }`}
                      onClick={() => {
                        setRuntimeMode('real')
                        setRuntimeHint(null)
                        setRuntimeError(null)
                        setRuntimeTestResult(null)
                      }}
                    >
                      真实服务
                    </button>
                  </div>
                </div>

                <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2">
                  控制面服务器地址
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={`${inputCls} min-w-0 flex-1`}
                      type="url"
                      spellCheck={false}
                      placeholder="https://campus.example.com/campus-buddy-api 或 http://127.0.0.1:8000"
                      value={runtimeUrl}
                      onChange={(event) => {
                        setRuntimeUrl(event.target.value)
                        setRuntimeHint(null)
                        setRuntimeError(null)
                        setRuntimeTestResult(null)
                      }}
                    />
                    <button
                      type="button"
                      className={`${btnSecondary} h-10 shrink-0 px-4 text-[13px]`}
                      disabled={runtimeTesting || runtimeSaving}
                      onClick={() => void testRuntimeServer()}
                    >
                      {runtimeTesting ? '测试中…' : '测试连接'}
                    </button>
                  </div>
                  <span className="text-[11.5px] font-normal leading-relaxed text-muted">
                    支持 http/https 地址，可带路径前缀（如 https://example.com/campus-buddy-api）；本机地址可用 http，远程服务器请使用 https。保存后需重启应用生效。
                  </span>
                </label>

                {runtimeTestResult?.ok ? (
                  <div className="rounded-[16px] bg-success-bg px-4 py-3 text-[12.5px] leading-relaxed text-success">
                    连接成功 · {runtimeTestResult.latencyMs ?? 0} ms
                    {runtimeTestResult.serverVersion
                      ? ` · 控制面 v${runtimeTestResult.serverVersion}`
                      : ''}
                    {runtimeTestResult.environment ? ` · ${runtimeTestResult.environment}` : ''}
                  </div>
                ) : null}
                {runtimeHint ? (
                  <div className="rounded-[16px] bg-success-bg px-4 py-3 text-[12.5px] leading-relaxed text-success">
                    {runtimeHint}
                  </div>
                ) : null}
                {runtimeError ? (
                  <div
                    role="alert"
                    className="rounded-[16px] bg-danger-bg px-4 py-3 text-[12.5px] leading-relaxed text-danger"
                  >
                    {runtimeError.message}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    className={`${btnSecondary} h-10 px-4 text-[13px]`}
                    disabled={runtimeSaving}
                    onClick={() => void saveRuntime(false)}
                  >
                    {runtimeSaving ? '保存中…' : '保存设置'}
                  </button>
                  <button
                    type="button"
                    className={`${btnPrimary} h-10 px-4 text-[13px]`}
                    disabled={runtimeSaving}
                    onClick={() => void saveRuntime(true)}
                  >
                    保存并重启应用
                  </button>
                  {runtimeInfo ? (
                    <span className="text-[12px] text-subtle-ink">
                      来源：
                      {runtimeInfo.source === 'env'
                        ? '环境变量'
                        : runtimeInfo.source === 'config'
                          ? '本机配置'
                          : '默认值'}
                    </span>
                  ) : null}
                </div>

                <p className="text-[12px] leading-relaxed text-muted">
                  真实服务模式使用控制面处理账号、搭子广场、审核、通知与隐私；课表、成绩等教务查询仍由本机连接器只读获取。离线演示模式的数据仅保存在本机，不会与其他设备互通。
                </p>
              </div>
            )}
          </Card>

          <Card id="account-model" className="flex scroll-mt-4 flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-accent text-[11.5px] font-semibold text-accent-ink">
                  AI
                </span>
                <div className="min-w-0">
                  <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                    助手模型（BYOK 自定义模型）
                  </h3>
                  <p className="mt-1 max-w-[540px] text-[12.5px] leading-relaxed text-muted">
                    启用后，真实模式下本机助手直连你的 OpenAI 兼容模型服务（
                    <span className="font-mono text-[11px]">/chat/completions</span>
                    ），不经过校园搭子云端模型网关；API Key 经系统安全存储加密后只保存在本机。关闭后使用默认网关模型。
                  </p>
                </div>
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full bg-panel px-3.5 py-2 text-[12.5px] font-medium text-ink-2">
                <input
                  type="checkbox"
                  aria-label="启用自定义模型"
                  checked={modelEnabled}
                  onChange={(event) => setModelEnabled(event.target.checked)}
                />
                {modelEnabled ? '已启用' : '未启用'}
              </label>
            </div>

            <div className="flex flex-col gap-3 rounded-[20px] bg-panel p-5">
              <span className="text-[12.5px] font-medium text-ink-2">常用预设</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {MODEL_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="rounded-full bg-surface px-3 py-1.5 text-[12px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                    onClick={() => {
                      setModelBaseUrl(preset.baseUrl)
                      setModelName(preset.model)
                      setModelError(null)
                      setModelHint(null)
                      setModelTestMessage(null)
                      setModelTestModels([])
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2 md:col-span-2">
            Base URL
            <input
              className={inputCls}
              type="url"
              spellCheck={false}
              placeholder="https://api.openai.com/v1"
              value={modelBaseUrl}
              onChange={(event) => setModelBaseUrl(event.target.value)}
            />
            <span className="text-[11.5px] font-normal leading-relaxed text-muted">
              仅支持 http/https；填到 <span className="font-mono">/v1</span>{' '}
              即可，自动拼接 <span className="font-mono">/chat/completions</span>
              ；本地 Ollama / LM Studio 地址也可直接使用。
            </span>
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2">
            模型名称
            <input
              className={inputCls}
              type="text"
              spellCheck={false}
              placeholder="如 gpt-4o-mini / deepseek-chat / qwen-plus"
              value={modelName}
              onChange={(event) => setModelName(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2">
            API Key
            <input
              className={inputCls}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                modelKeySet
                  ? `已保存 ${modelKeyMasked ?? '••••'}，留空保持不变`
                  : '可选；本地模型服务可留空'
              }
              value={modelApiKey}
              onChange={(event) => setModelApiKey(event.target.value)}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnPrimary}
            disabled={modelSaving}
            onClick={() => void saveModelSettings()}
          >
            {modelSaving ? '正在保存…' : '保存设置'}
          </button>
          <button
            type="button"
            className={btnSecondary}
            disabled={modelTesting}
            onClick={() => void testModelConnection()}
          >
            {modelTesting ? '正在测试连接…' : '测试连接'}
          </button>
          {modelKeySet ? (
            <button
              type="button"
              className={btnSecondary}
              disabled={modelSaving}
              onClick={() => void saveModelSettings(true)}
            >
              清除已保存的 Key
            </button>
          ) : null}
          {modelKeySet ? (
            <span className="text-[12px] text-muted">已保存 API Key：{modelKeyMasked ?? '••••'}</span>
          ) : null}
        </div>

        {modelHint ? <p className="text-[12px] leading-relaxed text-muted">{modelHint}</p> : null}
        {modelTestMessage ? (
          <div className="rounded-[12px] border border-success-border bg-success-bg px-3.5 py-2.5 text-[12px] leading-relaxed text-success">
            <p>{modelTestMessage}</p>
            {modelTestModels.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {modelTestModels.map((item) => (
                  <span
                    key={item}
                    className="rounded-full border border-success-border/60 bg-surface px-2 py-0.5 font-mono text-[11px] text-ink-2"
                  >
                    {item}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {modelError ? <ErrorNotice error={modelError} /> : null}
        <p className="border-t border-hairline pt-4 text-[12px] leading-relaxed text-muted">
          说明：自定义模型由本机直接请求你填写的地址，问题和查询结果会发送给该模型服务；离线演示模式下对话仍使用本地演示回答。
          切换或清空 API Key 后请重新保存。
        </p>
          </Card>

          <Card id="account-privacy" className="flex scroll-mt-4 flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">隐私与只读声明</h3>
                <p className="mt-1 text-[12.5px] text-muted">只读查询、最小化采集与本机凭据保护。</p>
              </div>
              <button
                type="button"
                className={`${btnSecondary} h-8 px-3 text-[12px]`}
                onClick={onOpenPrivacy}
              >
                前往隐私中心
              </button>
            </div>
            <ul className="flex flex-col gap-2.5">
              {[
                '校园账号密码只在本机 127.0.0.1 的一次性绑定页输入，并保存进操作系统钥匙串；Cookie 只存在内存。',
                '云端只保存随机绑定标识与掩码账号（如 20****34），不保存密码、Cookie 或完整学号。',
                '教务数据默认只保存在本机与短期缓存，服务端不落库；手工导入课表按学校分文件存储。',
                '校园系统仅支持只读查询，不代提交选课、评教、请假或缴费等写操作；需要办理时请前往学校官方入口。',
                '在隐私中心可管理用途同意、一键导出数据或删除账号；删除账号会立即清除本机凭据与缓存，云端匿名化并于 30 天后硬删残留。'
              ].map((line) => (
                <li
                  key={line}
                  className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-ink-2"
                >
                  <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card id="account-notify" className="flex scroll-mt-4 flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-[520px]">
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">桌面通知</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  本机运行期间收到新的未读通知时弹出系统通知；点击通知会跳转到「通知」页。关闭后仍可在应用内查看未读徽标。
                </p>
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full bg-panel px-3.5 py-2 text-[12.5px] font-medium text-ink-2">
                <input
                  type="checkbox"
                  aria-label="开启桌面通知"
                  checked={notifyEnabled}
                  onChange={(event) => void toggleNotify(event.target.checked)}
                />
                {notifyEnabled ? '已开启' : '已关闭'}
              </label>
            </div>
            {notifyHint ? <p className="text-[12px] text-muted">{notifyHint}</p> : null}
          </Card>

          <Card id="account-update" className="flex scroll-mt-4 flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">检查更新</h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  通过签名清单校验新版本，并在下载后复核 sha256。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  ariaLabel="更新渠道"
                  triggerClassName="w-28"
                  value={updateChannel}
                  options={[
                    { value: 'stable', label: 'stable' },
                    { value: 'beta', label: 'beta' }
                  ]}
                  onChange={(value) => setUpdateChannel(value as 'stable' | 'beta')}
                />
                <button
                  type="button"
                  className={`${btnSecondary} h-9 px-3.5 text-[12px]`}
                  disabled={updateBusy}
                  onClick={() => void checkUpdate()}
                >
                  {updateBusy ? '检查中…' : '检查更新'}
                </button>
              </div>
            </div>
            {updateResult?.available ? (
              <div className="flex flex-col gap-2.5 rounded-[14px] border border-success-border bg-success-bg p-3.5">
                <p className="text-[12.5px] leading-relaxed text-success">
                  发现{updateResult.direction === 'rollback' ? '回滚版本' : '新版本'} v
                  {updateResult.version}（{updateResult.channel}，sha256{' '}
                  {updateResult.sha256?.slice(0, 12)}…）
                  {updateResult.releaseNotes ? `：${updateResult.releaseNotes}` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    disabled={downloading || installing}
                    onClick={() => void downloadUpdate()}
                  >
                    {downloading
                      ? '正在下载并校验…'
                      : downloaded
                        ? '重新下载更新包'
                        : '下载更新包'}
                  </button>
                  {downloaded ? (
                    <button
                      type="button"
                      className={`${btnPrimary} h-8 px-3 text-[12px]`}
                      disabled={installing}
                      onClick={() => void installUpdate()}
                    >
                      {installing ? '正在启动安装程序…' : '启动安装程序'}
                    </button>
                  ) : null}
                  <span className="text-[11.5px] text-muted">
                    下载到本机更新目录并复核 sha256；校验不通过会自动删除文件
                  </span>
                </div>
                {downloaded ? (
                  <p className="text-[12px] leading-relaxed text-success">
                    已下载并校验通过 v{downloaded.version}（
                    {downloaded.sizeBytes > 0
                      ? `${(downloaded.sizeBytes / 1024 / 1024).toFixed(2)} MB`
                      : '大小未知'}
                    ）：
                    <span className="break-all font-mono text-[11px]">{downloaded.filePath}</span>
                  </p>
                ) : null}
                {installNotice ? (
                  <p role="status" className="text-[12px] leading-relaxed text-success">
                    {installNotice}
                  </p>
                ) : null}
                {updateError ? <ErrorNotice error={updateError} /> : null}
              </div>
            ) : null}
            {updateHint ? <p className="text-[12px] text-muted">{updateHint}</p> : null}
            <p className="text-[11.5px] leading-relaxed text-muted">
              更新清单需通过 Ed25519 签名校验后才会提示；下载仅允许 https 地址并复核 sha256，
              安装仅允许启动本机更新目录内、平台支持的安装包。未配置签名公钥的环境默认不提示更新。
            </p>
          </Card>

          <Card
            id="account-about"
            padding="sm"
            className="flex scroll-mt-4 flex-col gap-1.5 text-[12px] text-muted"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold tracking-tight text-ink">关于</h3>
              <span className="rounded-full bg-panel px-3 py-1 font-mono text-[11.5px] text-ink-2">
                {info ? `v${info.version}` : 'desktop'}
              </span>
            </div>
            <p>
              校园搭子桌面端{info ? ` v${info.version}` : ''}
              {info ? ` · ${info.platform}/${info.arch}` : ''}
              {window.campusBuddy?.versions?.electron
                ? ` · Electron ${window.campusBuddy.versions.electron}`
                : ''}
            </p>
            <p>
              默认 mock 模式使用本地示例数据离线演示；real 模式连接控制面与本机连接器，真实学校接入需书面授权与 profile
              配置。
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}
