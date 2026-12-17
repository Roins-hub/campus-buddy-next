import { useCallback, useEffect, useState, type JSX } from 'react'

import { describeError } from '../../shared/errors'
import type {
  AppInfo,
  AuthStatus,
  ConnectorStatus,
  SchoolItem
} from '../../shared/ipc-types'
import { AccountPage } from './pages/AccountPage'
import { ChatPage } from './pages/ChatPage'
import { CommunityPage } from './pages/CommunityPage'
import { ExamsPage, GradesPage } from './pages/GradesExamsPage'
import { ImportPage } from './pages/ImportPage'
import { LoginPage } from './pages/LoginPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { SchedulePage } from './pages/SchedulePage'
import { SchoolSelect } from './pages/SchoolSelect'
import { TodayPage } from './pages/TodayPage'
import { btnPrimary } from './ui'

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

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'assistant', label: '助手' },
  { id: 'community', label: '广场' },
  { id: 'notify', label: '通知' },
  { id: 'today', label: '今天' },
  { id: 'schedule', label: '课表' },
  { id: 'grades', label: '成绩' },
  { id: 'exams', label: '考试' },
  { id: 'import', label: '导入' },
  { id: 'me', label: '我的' }
]

interface Notice {
  tone: 'ok' | 'error'
  text: string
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

  const handleBind = async (switchAccount = false): Promise<void> => {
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
      <main className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        正在启动校园搭子…
      </main>
    )
  }

  if (fatal) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 text-slate-200">
        <p>{fatal}</p>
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

  if (!auth?.signedIn) {
    return <LoginPage onLoggedIn={(status) => void handleLoggedIn(status)} />
  }

  const selectedSchool = schools.find((school) => school.slug === selectedSlug) ?? null

  const noticeBar = notice ? (
    <div
      role="status"
      className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
        notice.tone === 'ok'
          ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
          : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
      }`}
    >
      <span>{notice.text}</span>
      <button
        type="button"
        className="text-xs text-slate-300 hover:text-white"
        onClick={() => setNotice(null)}
      >
        关闭
      </button>
    </div>
  ) : null

  if (!selectedSchool) {
    return (
      <main className="min-h-screen bg-slate-950 px-8 py-10 text-slate-100">
        <div className="mx-auto max-w-4xl">
          <header className="mb-8 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium tracking-[0.3em] text-emerald-400 uppercase">
                Campus Buddy
              </p>
              <h1 className="mt-1 text-2xl font-semibold">校园搭子</h1>
            </div>
            <span className="text-xs text-slate-500">首次使用 · 选择学校</span>
          </header>
          {noticeBar}
          <SchoolSelect
            initialSchools={schools}
            currentSlug={selectedSlug}
            onSelect={async (slug) => {
              await selectSchool(slug)
              setNotice({ tone: 'ok', text: '已选择学校，下一步绑定校园账号或导入手工课表' })
            }}
          />
        </div>
      </main>
    )
  }

  const effectiveConnector: ConnectorStatus =
    connector ?? { bound: false, capabilities: selectedSchool.capabilities }

  return (
    <div className="flex h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col gap-6 border-r border-white/10 bg-slate-950/80 p-5">
        <div>
          <p className="text-xs font-medium tracking-[0.3em] text-emerald-400 uppercase">
            Campus Buddy
          </p>
          <h1 className="mt-1 text-lg font-semibold">校园搭子</h1>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
          <p className="text-sm font-medium text-slate-100">{selectedSchool.name}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {selectedSchool.campuses.map((campus) => campus.name).join(' / ') || '主校区'}
          </p>
          <button
            type="button"
            className="mt-2 text-xs text-emerald-300 hover:text-emerald-200"
            onClick={() => setShowSwitch(true)}
          >
            切换学校
          </button>
        </div>

        <nav className="flex flex-col gap-1">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rounded-lg px-3 py-2 text-left text-sm transition ${
                tab === item.id
                  ? 'bg-emerald-500/15 font-medium text-emerald-200'
                  : 'text-slate-300 hover:bg-white/5'
              }`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {item.id === 'notify' && unreadCount > 0 ? (
                <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              ) : null}
            </button>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-1 text-xs text-slate-500">
          <span>{auth.emailMasked ?? '设备账号'}</span>
          <span>{info ? `v${info.version} · ${info.platform}/${info.arch}` : ''}</span>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto px-8 py-8">
        <div className="mx-auto max-w-4xl">
          {noticeBar}
          {/* 助手页常驻挂载（仅切换可见性）：切换标签不丢消息与流式状态，换校/换号由 resetToken 清空 */}
          <div className={tab === 'assistant' ? '' : 'hidden'}>
            <ChatPage
              school={selectedSchool}
              connector={effectiveConnector}
              resetToken={chatResetToken}
            />
          </div>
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
          {tab === 'import' ? <ImportPage school={selectedSchool} onImported={reload} /> : null}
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
            />
          ) : null}
        </div>
      </main>

      {showSwitch ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/80 p-6">
          <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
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
              onCancel={() => setShowSwitch(false)}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
