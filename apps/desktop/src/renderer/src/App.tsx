import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { flushSync } from 'react-dom'

import { describeError } from '../../shared/errors'
import type {
  AppInfo,
  AuthStatus,
  ConnectorStatus,
  PrivacyDeleteResult,
  SchoolItem
} from '../../shared/ipc-types'
import campusIcon from './assets/campus-icon.svg'
import { NavIcon } from './components/Icons'
import { AccountPage } from './pages/AccountPage'
import { ChatPage } from './pages/ChatPage'
import { CommunityPage } from './pages/CommunityPage'
import { ExamsPage, GradesPage } from './pages/GradesExamsPage'
import { ImportPage } from './pages/ImportPage'
import { LoginPage } from './pages/LoginPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { SchedulePage } from './pages/SchedulePage'
import { SchoolSelect } from './pages/SchoolSelect'
import { TodayPage } from './pages/TodayPage'
import {
  formatDateTime,
  PRIVACY_DELETE_GRACE_DAYS,
  PRIVACY_SUMMARY_PURPOSE,
  PRIVACY_SUMMARY_SECTIONS,
  PRIVACY_SUMMARY_VERSION
} from './privacy-model'
import { btnGhost, btnPrimary } from './ui'

type Tab =
  | 'assistant'
  | 'community'
  | 'notify'
  | 'today'
  | 'schedule'
  | 'grades'
  | 'exams'
  | 'import'
  | 'me'
  | 'privacy'

const TABS: Array<{ id: Tab; label: string; group: 'campus' | 'account' }> = [
  { id: 'assistant', label: '助手', group: 'campus' },
  { id: 'community', label: '广场', group: 'campus' },
  { id: 'notify', label: '通知', group: 'campus' },
  { id: 'today', label: '今天', group: 'campus' },
  { id: 'schedule', label: '课表', group: 'campus' },
  { id: 'grades', label: '成绩', group: 'campus' },
  { id: 'exams', label: '考试', group: 'campus' },
  { id: 'import', label: '导入', group: 'campus' },
  { id: 'me', label: '我的', group: 'account' },
  { id: 'privacy', label: '隐私', group: 'account' }
]

type ThemeMode = 'system' | 'light' | 'dark'
const THEME_ORDER: ThemeMode[] = ['system', 'light', 'dark']
const THEME_LABELS: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色'
}

function currentDateLabel(): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short'
  }).format(new Date())
}

function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement
  root.dataset.theme = mode
  root.style.colorScheme = mode === 'system' ? '' : mode
}

interface Notice {
  tone: 'ok' | 'error'
  text: string
}

interface SidebarNavGroupProps {
  label: string
  items: Array<{ id: Tab; label: string }>
  activeTab: Tab
  unreadCount: number
  onSelect: (tab: Tab) => void
}

/** 侧边栏导航分组：选中填充块在条目间平滑滑动（对齐原项目 ActiveFill 的 travel 缓动）。 */
function SidebarNavGroup({
  label,
  items,
  activeTab,
  unreadCount,
  onSelect
}: SidebarNavGroupProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [fill, setFill] = useState<{ top: number; height: number } | null>(null)
  const active = items.find((item) => item.id === activeTab)

  useLayoutEffect(() => {
    const update = (): void => {
      if (!active) {
        setFill(null)
        return
      }
      const button = buttonRefs.current[active.id]
      const container = containerRef.current
      if (!button || !container) return
      const buttonRect = button.getBoundingClientRect()
      const containerRect = container.getBoundingClientRect()
      setFill({ top: buttonRect.top - containerRect.top, height: buttonRect.height })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [active?.id, items.length])

  return (
    <div className="flex flex-col gap-1.5">
      <p className="px-3 text-[10px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
        {label}
      </p>
      <div ref={containerRef} className="relative flex flex-col gap-0.5">
        {fill && active ? (
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 left-0 rounded-[12px] bg-active transition-[transform,height] duration-[360ms] ease-[cubic-bezier(0.32,0.72,0,1)]"
            style={{ transform: `translateY(${fill.top}px)`, height: fill.height }}
          />
        ) : null}
        {items.map((item) => {
          const isActive = item.id === activeTab
          return (
            <button
              key={item.id}
              ref={(node) => {
                buttonRefs.current[item.id] = node
              }}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              className={`relative z-10 flex h-9 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[13px] transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-hairline-strong ${
                isActive
                  ? 'font-medium text-ink'
                  : 'text-muted hover:bg-hover hover:text-ink'
              }`}
              onClick={() => onSelect(item.id)}
            >
              <NavIcon name={item.id} className={isActive ? 'text-ink' : 'text-subtle-ink'} />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.id === 'notify' && unreadCount > 0 ? (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function App(): JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [auth, setAuth] = useState<AuthStatus | null>(null)
  const [schools, setSchools] = useState<SchoolItem[]>([])
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const [connector, setConnector] = useState<ConnectorStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [fatal, setFatal] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('assistant')
  const [chatResetToken, setChatResetToken] = useState(0)
  const [bindBusy, setBindBusy] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [showSwitch, setShowSwitch] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [communityPostId, setCommunityPostId] = useState<string | null>(null)
  const [consentPrompt, setConsentPrompt] = useState<{ switchAccount: boolean } | null>(null)
  const [consentBusy, setConsentBusy] = useState(false)
  const [deletedReceipt, setDeletedReceipt] = useState<PrivacyDeleteResult | null>(null)
  const [themeMode, setThemeMode] = useState<ThemeMode>('system')

  useEffect(() => {
    let active = true
    void window.campusBuddy.settings
      .get({ key: 'theme' })
      .then((result) => {
        if (!active) return
        const value = result.value
        const mode: ThemeMode =
          value === 'light' || value === 'dark' || value === 'system' ? value : 'system'
        setThemeMode(mode)
        applyTheme(mode)
      })
      .catch(() => applyTheme('system'))
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    applyTheme(themeMode)
  }, [themeMode])

  const cycleTheme = async (): Promise<void> => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(themeMode) + 1) % THEME_ORDER.length]
    const commit = (): void => {
      setThemeMode(next)
      applyTheme(next)
    }
    const doc = document as Document & { startViewTransition?: (callback: () => void) => void }
    if (typeof doc.startViewTransition === 'function') {
      // 主题切换使用 View Transitions 平滑过渡整页配色（原项目 withThemeTransition 的同款体验）
      doc.startViewTransition(() => {
        flushSync(commit)
      })
    } else {
      const root = document.documentElement
      root.classList.add('ds-theme-transition')
      commit()
      window.setTimeout(() => root.classList.remove('ds-theme-transition'), 420)
    }
    try {
      await window.campusBuddy.settings.set({ key: 'theme', value: next })
    } catch {
      // 仅本次会话生效
    }
  }

  const refreshUnread = useCallback(async (): Promise<void> => {
    try {
      const response = await window.campusBuddy.notify.list({ limit: 1 })
      setUnreadCount(response.ok ? response.unread : 0)
    } catch {
      setUnreadCount(0)
    }
  }, [])

  const openCommunityPost = useCallback((postId: string): void => {
    setCommunityPostId(postId)
    setTab('community')
  }, [])

  const clearCommunityPost = useCallback((): void => {
    setCommunityPostId(null)
  }, [])

  const refreshSchools = useCallback(async (): Promise<void> => {
    const result = await window.campusBuddy.school.list()
    setSchools(result.items)
  }, [])

  const loadCore = useCallback(async (): Promise<void> => {
    const api = window.campusBuddy
    const [infoRes, statusRes, listRes] = await Promise.all([
      api.app.info(),
      api.auth.status(),
      api.school.list()
    ])
    setInfo(infoRes)
    setAuth(statusRes)
    setSchools(listRes.items)
    const saved = await api.settings.get({ key: 'selectedSchoolSlug' })
    const slug =
      typeof saved.value === 'string' && listRes.items.some((item) => item.slug === saved.value)
        ? saved.value
        : null
    setSelectedSlug(slug)
  }, [])

  useEffect(() => {
    void loadCore()
      .catch(() => setFatal('应用初始化失败，请重试'))
      .finally(() => setLoading(false))
  }, [loadCore])

  const refreshConnector = useCallback(async (): Promise<void> => {
    if (!selectedSlug || !auth?.signedIn) {
      setConnector(null)
      return
    }
    try {
      setConnector(await window.campusBuddy.connector.status())
    } catch {
      setConnector(null)
    }
  }, [selectedSlug, auth?.signedIn])

  useEffect(() => {
    void refreshConnector()
  }, [refreshConnector, reloadToken])

  useEffect(() => {
    if (!auth?.signedIn || !selectedSlug) {
      setUnreadCount(0)
      return
    }
    void refreshUnread()
  }, [auth?.signedIn, selectedSlug, tab, reloadToken, refreshUnread])

  // P1-I：点击主进程桌面通知后跳转到「通知」页并刷新未读
  useEffect(() => {
    const subscribe = window.campusBuddy?.notify?.onOpen
    if (!subscribe) return undefined
    return subscribe(() => {
      setCommunityPostId(null)
      setTab('notify')
      void refreshUnread()
    })
  }, [refreshUnread])

  const selectSchool = async (slug: string): Promise<void> => {
    const result = await window.campusBuddy.school.select({ schoolSlug: slug })
    if (!result.ok) throw new Error(describeError(result.error))
    setSelectedSlug(slug)
    setConnector(null)
    setShowSwitch(false)
    setTab('assistant')
    setChatResetToken((value) => value + 1)
    setReloadToken((value) => value + 1)
  }

  const performBind = async (switchAccount = false): Promise<void> => {
    setBindBusy(true)
    setNotice(null)
    try {
      const result = await window.campusBuddy.connector.bind({ switchAccount })
      if (result.ok) {
        setNotice({ tone: 'ok', text: `绑定成功：${result.maskedAccount ?? ''}` })
        setChatResetToken((value) => value + 1)
        await refreshConnector()
        setReloadToken((value) => value + 1)
      } else {
        setNotice({ tone: 'error', text: describeError(result.error) })
      }
    } catch {
      setNotice({ tone: 'error', text: '绑定失败，请稍后重试' })
    } finally {
      setBindBusy(false)
    }
  }

  /** 09-A1：绑定前先检查是否已主动同意当前版本隐私摘要，未同意则弹出摘要确认。 */
  const handleBind = async (switchAccount = false): Promise<void> => {
    setNotice(null)
    let granted = false
    try {
      const consents = await window.campusBuddy.privacy.consents()
      granted =
        consents.ok &&
        consents.items.some(
          (item) =>
            item.purpose === PRIVACY_SUMMARY_PURPOSE &&
            item.policyVersion === PRIVACY_SUMMARY_VERSION &&
            item.granted
        )
    } catch {
      granted = false
    }
    if (!granted) {
      setConsentPrompt({ switchAccount })
      return
    }
    await performBind(switchAccount)
  }

  const agreePrivacyAndBind = async (): Promise<void> => {
    setConsentBusy(true)
    setNotice(null)
    try {
      const result = await window.campusBuddy.privacy.setConsent({
        purpose: PRIVACY_SUMMARY_PURPOSE,
        policyVersion: PRIVACY_SUMMARY_VERSION,
        granted: true
      })
      if (!result.ok) {
        setNotice({ tone: 'error', text: describeError(result.error) })
        return
      }
      const pending = consentPrompt
      setConsentPrompt(null)
      if (pending) await performBind(pending.switchAccount)
    } catch {
      setNotice({ tone: 'error', text: '保存隐私授权失败，请稍后重试' })
    } finally {
      setConsentBusy(false)
    }
  }

  const handleAccountDeleted = (receipt: PrivacyDeleteResult): void => {
    setDeletedReceipt(receipt)
    setConsentPrompt(null)
    setAuth({ signedIn: false })
    setConnector(null)
    setNotice(null)
    setUnreadCount(0)
    setCommunityPostId(null)
    setSelectedSlug(null)
    setTab('assistant')
    setChatResetToken((value) => value + 1)
  }

  const handleLogoutBind = async (): Promise<void> => {
    await window.campusBuddy.connector.logout()
    setNotice({ tone: 'ok', text: '已退出校园绑定，本机会话已清除' })
    setChatResetToken((value) => value + 1)
    await refreshConnector()
    setReloadToken((value) => value + 1)
  }

  const handleLogoutAccount = async (): Promise<void> => {
    await window.campusBuddy.auth.logout()
    setAuth({ signedIn: false })
    setConnector(null)
    setNotice(null)
    setUnreadCount(0)
    setCommunityPostId(null)
    setChatResetToken((value) => value + 1)
  }

  const handleLoggedIn = async (status: AuthStatus): Promise<void> => {
    setAuth(status)
    setChatResetToken((value) => value + 1)
    await refreshConnector()
    setReloadToken((value) => value + 1)
  }

  const refreshAuth = async (): Promise<void> => {
    setAuth(await window.campusBuddy.auth.status())
  }

  const reload = (): void => {
    setReloadToken((value) => value + 1)
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center gap-3 bg-app text-[13px] text-muted">
        <img src={campusIcon} alt="" className="h-9 w-9 rounded-[12px]" />
        正在启动校园搭子…
      </main>
    )
  }

  if (fatal) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-app text-ink-2">
        <p className="text-[14px]">{fatal}</p>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => {
            setFatal(null)
            setLoading(true)
            void loadCore()
              .catch(() => setFatal('应用初始化失败，请重试'))
              .finally(() => setLoading(false))
          }}
        >
          重试
        </button>
      </main>
    )
  }

  if (deletedReceipt) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-app px-6 py-10 text-ink">
        <div className="w-full max-w-lg rounded-3xl border border-hairline bg-surface p-8 shadow-ds-pop">
          <img src={campusIcon} alt="" className="h-10 w-10 rounded-[12px]" />
          <p className="mt-4 text-[11px] font-semibold tracking-[0.22em] text-muted uppercase">
            CAMPUS BUDDY
          </p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-tight">账号已删除</h1>
          <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
            你的账号已不可登录；本机凭据、课表缓存、聊天记录与设置已立即清除，云端会话与设备已撤销，
            云端内容已按隐私摘要匿名化。
          </p>
          <div className="mt-4 flex flex-col gap-1.5 rounded-2xl border border-hairline bg-panel p-4 text-[13px] text-ink-2">
            <p>
              删除工单：
              <span className="font-mono text-[12px] text-ink">
                {deletedReceipt.requestId ?? '—'}
              </span>
            </p>
            <p>
              计划硬删时间：
              <span className="font-medium text-ink">
                {formatDateTime(deletedReceipt.scheduledAt)}
              </span>
            </p>
            <p className="text-[12px] leading-relaxed text-muted">
              云端将在申请后 {PRIVACY_DELETE_GRACE_DAYS} 天（上述时间点）由清理任务硬删残留数据；
              原账号不可恢复，原绑定邮箱可用于注册新账号。
            </p>
          </div>
          <button
            type="button"
            className={`${btnPrimary} mt-5`}
            onClick={() => {
              setDeletedReceipt(null)
              setLoading(true)
              void loadCore()
                .catch(() => setFatal('应用初始化失败，请重试'))
                .finally(() => setLoading(false))
            }}
          >
            完成并重新开始
          </button>
        </div>
      </main>
    )
  }

  if (!auth?.signedIn) {
    return <LoginPage onLoggedIn={(status) => void handleLoggedIn(status)} />
  }

  const selectedSchool = schools.find((school) => school.slug === selectedSlug) ?? null

  const noticeBar = notice ? (
    <div
      role="status"
      className={`ds-toast-in flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-[13px] ${
        notice.tone === 'ok'
          ? 'border-success-border bg-success-bg text-success'
          : 'border-danger-border bg-danger-bg text-danger'
      }`}
    >
      <span>{notice.text}</span>
      <button
        type="button"
        className="text-[12px] text-muted transition-colors hover:text-ink"
        onClick={() => setNotice(null)}
      >
        关闭
      </button>
    </div>
  ) : null

  if (!selectedSchool) {
    return (
      <main className="min-h-screen bg-shell px-3 py-3 text-ink">
        <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] w-full max-w-[1160px] flex-col gap-3">
          <header className="flex items-center justify-between gap-4 rounded-[20px] border border-hairline bg-sidebar px-4 py-3 shadow-ds-elevated sm:px-5">
            <div className="flex items-center gap-3">
              <img src={campusIcon} alt="" className="h-9 w-9 rounded-[11px]" />
              <div>
                <p className="text-[9.5px] font-semibold tracking-[0.2em] text-muted uppercase">
                  CAMPUS BUDDY
                </p>
                <p className="text-[15px] leading-5 font-semibold tracking-tight">校园搭子</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-panel px-3 py-1 text-[11.5px] font-medium text-ink-2">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent text-[9px] font-semibold text-accent-ink">
                1
              </span>
              首次使用 · 选择学校
            </span>
          </header>
          <section className="ds-shell-shadow flex flex-1 flex-col gap-6 rounded-[24px] border border-hairline bg-app px-5 py-7 sm:px-8 lg:px-10 lg:py-9">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-end">
              <div>
                <p className="text-[10.5px] font-semibold tracking-[0.18em] text-muted uppercase">
                  SET UP YOUR CAMPUS WORKSPACE
                </p>
                <h1 className="mt-2 max-w-[620px] text-[32px] leading-[40px] font-semibold tracking-[-0.04em] sm:text-[38px] sm:leading-[46px]">
                  开启你的
                  <br />
                  校园工作台。
                </h1>
                <p className="mt-3 max-w-[560px] text-[13.5px] leading-relaxed text-muted">
                  学校是独立的数据空间。选好学校后，可以绑定校园账号自动查询，也可以直接导入手工课表，在本机安静地管理课表、成绩与考试。
                </p>
              </div>
              <div className="ds-hero rounded-[20px] p-5">
                <p className="text-[10px] font-semibold tracking-[0.16em] text-accent-ink/60 uppercase">
                  工作台包含
                </p>
                <ul className="mt-3 flex flex-col gap-2 text-[13px] text-accent-ink/85">
                  <li>助手 · 校历 · 课表 · 成绩 · 考试</li>
                  <li>同校搭子广场与站内通知</li>
                  <li>本机凭据存储与手工课表导入</li>
                </ul>
              </div>
            </div>
            {noticeBar}
            <SchoolSelect
              initialSchools={schools}
              currentSlug={selectedSlug}
              onSelect={async (slug) => {
                await selectSchool(slug)
                setNotice({ tone: 'ok', text: '已选择学校，下一步绑定校园账号或导入手工课表' })
              }}
              onSchoolsChanged={refreshSchools}
            />
          </section>
        </div>
      </main>
    )
  }

  const effectiveConnector: ConnectorStatus =
    connector ?? { bound: false, capabilities: selectedSchool.capabilities }

  const activeTabLabel = TABS.find((item) => item.id === tab)?.label ?? '助手'
  const schoolCampusLabel =
    selectedSchool.campuses.map((campus) => campus.name).join(' / ') || '主校区'
  const accountLabel = auth.emailMasked ?? '设备账号'
  const accountInitial = auth.emailMasked ? auth.emailMasked.slice(0, 1).toUpperCase() : '校'

  return (
    <div className="flex h-screen gap-2 overflow-hidden bg-shell p-2 text-ink">
      <aside className="flex w-[248px] shrink-0 flex-col overflow-hidden rounded-[22px] border border-hairline bg-sidebar shadow-ds-elevated">
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <img src={campusIcon} alt="" className="h-9 w-9 rounded-[11px]" />
          <div className="min-w-0">
            <p className="text-[9.5px] font-semibold tracking-[0.2em] text-subtle-ink uppercase">
              CAMPUS BUDDY
            </p>
            <h1 className="text-[16px] leading-5 font-semibold tracking-tight">校园搭子</h1>
          </div>
        </div>

        <div className="px-3">
          <div className="rounded-[16px] border border-hairline bg-panel p-3">
            <div className="flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-accent text-[14px] font-semibold text-accent-ink">
                {(selectedSchool.shortName || selectedSchool.name).slice(0, 1)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] leading-5 font-semibold text-ink">
                  {selectedSchool.name}
                </p>
                <p className="truncate text-[11px] text-muted">{schoolCampusLabel}</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-hairline pt-2.5">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    effectiveConnector.bound ? 'bg-success' : 'bg-warning'
                  }`}
                />
                <span className="truncate">
                  {effectiveConnector.bound ? '校园已绑定' : '未绑定校园账号'}
                </span>
              </span>
              <button
                type="button"
                className="shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                onClick={() => setShowSwitch(true)}
              >
                切换学校
              </button>
            </div>
          </div>
        </div>

        <nav className="mt-4 flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-2">
          <SidebarNavGroup
            label="校园"
            items={TABS.filter((item) => item.group === 'campus')}
            activeTab={tab}
            unreadCount={unreadCount}
            onSelect={setTab}
          />
          <SidebarNavGroup
            label="账户"
            items={TABS.filter((item) => item.group === 'account')}
            activeTab={tab}
            unreadCount={unreadCount}
            onSelect={setTab}
          />
        </nav>

        <div className="border-t border-hairline p-3">
          <div className="flex items-center gap-2.5 rounded-[14px] bg-panel p-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-[12px] font-semibold text-ink-2">
              {accountInitial}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-medium text-ink">{accountLabel}</p>
              <p className="truncate text-[10.5px] text-subtle-ink">
                {info ? `v${info.version} · ${info.platform}/${info.arch}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            title="切换外观主题"
            className="mt-2 flex h-8 w-full items-center justify-between gap-2 rounded-full border border-hairline bg-surface px-3 text-[11.5px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink"
            onClick={() => void cycleTheme()}
          >
            <span className="inline-flex items-center gap-1.5">
              <NavIcon name="theme" className="h-3.5 w-3.5" />
              {THEME_LABELS[themeMode]}
            </span>
            <span className="text-[10.5px] font-normal text-subtle-ink">切换</span>
          </button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[22px] border border-hairline bg-app shadow-ds-shell">
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 px-6">
          <div className="flex min-w-0 items-center gap-2 text-[12px]">
            <span className="hidden text-muted sm:inline">校园工作台</span>
            <span className="hidden text-subtle-ink sm:inline">/</span>
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
              <NavIcon name={tab} className="h-3.5 w-3.5 text-muted" />
              <span className="truncate">{activeTabLabel}</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-3 text-[11.5px] text-muted">
            <span className="hidden md:inline">{currentDateLabel()}</span>
            <span className="hidden h-3.5 w-px bg-hairline-strong md:block" />
            <button
              type="button"
              title="查看今天"
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-hairline bg-surface px-2.5 text-[11.5px] font-medium text-ink-2 transition-colors hover:border-hairline-strong hover:bg-hover hover:text-ink"
              onClick={() => setTab('today')}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  effectiveConnector.bound ? 'bg-success' : 'bg-warning'
                }`}
              />
              {effectiveConnector.bound
                ? `已绑定${effectiveConnector.maskedAccount ? ` · ${effectiveConnector.maskedAccount}` : ''}`
                : '校园账号未绑定'}
            </button>
          </div>
        </header>

        {noticeBar ? <div className="shrink-0 px-6 pt-4">{noticeBar}</div> : null}

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* 助手页常驻挂载（仅切换可见性）：切换标签不丢消息与流式状态，换校/换号由 resetToken 清空 */}
          <div className={tab === 'assistant' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            <ChatPage
              school={selectedSchool}
              connector={effectiveConnector}
              resetToken={chatResetToken}
              bindBusy={bindBusy}
              onBind={(switchAccount) => void handleBind(switchAccount)}
              onOpenToday={() => setTab('today')}
              onOpenAccount={() => setTab('me')}
            />
          </div>
          <div
            key={tab}
            className={
              tab === 'assistant' ? 'hidden' : 'ds-page-enter min-h-0 flex-1 overflow-y-auto'
            }
          >
            <div className="mx-auto w-full max-w-[1200px] px-6 pt-6 pb-10 xl:px-8 xl:pt-7">
              {tab === 'community' ? (
                <CommunityPage
                  key={`community-${selectedSchool.slug}`}
                  school={selectedSchool}
                  viewerId={auth.userId}
                  openPostId={communityPostId}
                  onOpenPostConsumed={clearCommunityPost}
                  onUnreadChange={refreshUnread}
                />
              ) : null}
              {tab === 'notify' ? (
                <NotificationsPage
                  key={`notify-${selectedSchool.slug}`}
                  onOpenPost={openCommunityPost}
                  onUnreadChange={refreshUnread}
                />
              ) : null}
              {tab === 'today' ? (
                <TodayPage
                  school={selectedSchool}
                  connector={effectiveConnector}
                  bindBusy={bindBusy}
                  reloadToken={reloadToken}
                  onBind={(switchAccount) => void handleBind(switchAccount)}
                  onLogoutBind={() => void handleLogoutBind()}
                  onNavigate={(target) => setTab(target)}
                />
              ) : null}
              {tab === 'schedule' ? (
                <SchedulePage
                  school={selectedSchool}
                  connector={effectiveConnector}
                  bindBusy={bindBusy}
                  reloadToken={reloadToken}
                  onBind={(switchAccount) => void handleBind(switchAccount)}
                  onLogoutBind={() => void handleLogoutBind()}
                />
              ) : null}
              {tab === 'grades' ? (
                <GradesPage
                  school={selectedSchool}
                  connector={effectiveConnector}
                  bindBusy={bindBusy}
                  reloadToken={reloadToken}
                  onBind={(switchAccount) => void handleBind(switchAccount)}
                  onLogoutBind={() => void handleLogoutBind()}
                />
              ) : null}
              {tab === 'exams' ? (
                <ExamsPage
                  school={selectedSchool}
                  connector={effectiveConnector}
                  bindBusy={bindBusy}
                  reloadToken={reloadToken}
                  onBind={(switchAccount) => void handleBind(switchAccount)}
                  onLogoutBind={() => void handleLogoutBind()}
                />
              ) : null}
              {tab === 'import' ? (
                <ImportPage school={selectedSchool} onImported={reload} />
              ) : null}
              {tab === 'me' ? (
                <AccountPage
                  school={selectedSchool}
                  auth={auth}
                  connector={effectiveConnector}
                  info={info}
                  bindBusy={bindBusy}
                  onBind={(switchAccount) => void handleBind(switchAccount)}
                  onLogoutBind={() => void handleLogoutBind()}
                  onAuthChanged={refreshAuth}
                  onLogoutAccount={handleLogoutAccount}
                  onOpenSchoolSwitch={() => setShowSwitch(true)}
                  onOpenPrivacy={() => setTab('privacy')}
                />
              ) : null}
              {tab === 'privacy' ? <PrivacyPage onAccountDeleted={handleAccountDeleted} /> : null}
            </div>
          </div>
        </div>
      </section>

      {consentPrompt ? (
        <div className="ds-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6 backdrop-blur-sm">
          <div className="ds-dialog-in max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-hairline bg-surface p-6 shadow-ds-pop">
            <h2 className="text-[18px] font-semibold tracking-tight text-ink">绑定前请阅读隐私摘要</h2>
            <p className="mt-1 text-[13px] text-muted">
              绑定学校账号前需要主动同意当前版本（{PRIVACY_SUMMARY_VERSION}）的隐私摘要；同意后会自动继续绑定。
            </p>
            <div className="mt-4 flex flex-col gap-3">
              {PRIVACY_SUMMARY_SECTIONS.map((section) => (
                <div
                  key={section.title}
                  className="rounded-2xl border border-hairline bg-panel p-3.5"
                >
                  <p className="text-[13px] font-semibold text-ink">{section.title}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted">
                    {section.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={consentBusy}
                onClick={() => void agreePrivacyAndBind()}
              >
                {consentBusy ? '正在保存…' : '同意并继续绑定'}
              </button>
              <button
                type="button"
                className={btnGhost}
                disabled={consentBusy}
                onClick={() => setConsentPrompt(null)}
              >
                暂不同意
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showSwitch ? (
        <div className="ds-backdrop-in fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-6 backdrop-blur-sm">
          <div className="ds-dialog-in max-h-[86vh] w-full max-w-4xl overflow-y-auto rounded-[24px] border border-hairline bg-surface p-6 shadow-ds-pop sm:p-7">
            <div className="mb-4 rounded-[12px] border border-warning-border bg-warning-bg px-4 py-3 text-[13px] text-warning">
              切换学校会清空当前学校的绑定状态、课表与身份缓存，并回到未绑定状态。
              手工导入的课表按学校分开保存，不会串到新学校。
            </div>
            <SchoolSelect
              initialSchools={schools}
              currentSlug={selectedSlug}
              title="切换学校"
              description="请选择新的学校并确认，当前学校将回到未绑定状态。"
              onSelect={async (slug) => {
                if (slug === selectedSlug) return
                await selectSchool(slug)
                setNotice({ tone: 'ok', text: '已切换学校，原学校的绑定状态与缓存已清空' })
              }}
              onSchoolsChanged={refreshSchools}
              onCancel={() => setShowSwitch(false)}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
