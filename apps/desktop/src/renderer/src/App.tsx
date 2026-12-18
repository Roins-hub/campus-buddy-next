import { useCallback, useEffect, useState, type JSX } from 'react'

import { describeError } from '../../shared/errors'
import type {
  AppInfo,
  AuthStatus,
  ConnectorStatus,
  PrivacyDeleteResult,
  SchoolItem
} from '../../shared/ipc-types'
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
  | 'privacy'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'assistant', label: '助手' },
  { id: 'community', label: '广场' },
  { id: 'notify', label: '通知' },
  { id: 'today', label: '今天' },
  { id: 'schedule', label: '课表' },
  { id: 'grades', label: '成绩' },
  { id: 'exams', label: '考试' },
  { id: 'import', label: '导入' },
  { id: 'me', label: '我的' },
  { id: 'privacy', label: '隐私' }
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
  const [consentPrompt, setConsentPrompt] = useState<{ switchAccount: boolean } | null>(null)
  const [consentBusy, setConsentBusy] = useState(false)
  const [deletedReceipt, setDeletedReceipt] = useState<PrivacyDeleteResult | null>(null)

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

  if (deletedReceipt) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-10 text-slate-100">
        <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl">
          <p className="text-xs font-medium tracking-[0.3em] text-emerald-400 uppercase">
            Campus Buddy
          </p>
          <h1 className="mt-2 text-2xl font-semibold">账号已删除</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            你的账号已不可登录；本机凭据、课表缓存、聊天记录与设置已立即清除，云端会话与设备已撤销，
            云端内容已按隐私摘要匿名化。
          </p>
          <div className="mt-4 flex flex-col gap-1 rounded-xl border border-white/10 bg-slate-900/60 p-4 text-sm text-slate-300">
            <p>
              删除工单：
              <span className="font-mono text-xs text-slate-200">
                {deletedReceipt.requestId ?? '—'}
              </span>
            </p>
            <p>
              计划硬删时间：
              <span className="font-medium text-slate-100">
                {formatDateTime(deletedReceipt.scheduledAt)}
              </span>
            </p>
            <p className="text-xs leading-relaxed text-slate-500">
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
            onSchoolsChanged={refreshSchools}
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
              onOpenPrivacy={() => setTab('privacy')}
            />
          ) : null}
          {tab === 'privacy' ? <PrivacyPage onAccountDeleted={handleAccountDeleted} /> : null}
        </div>
      </main>

      {consentPrompt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-6">
          <div className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-slate-100">绑定前请阅读隐私摘要</h2>
            <p className="mt-1 text-sm text-slate-400">
              绑定学校账号前需要主动同意当前版本（{PRIVACY_SUMMARY_VERSION}）的隐私摘要；同意后会自动继续绑定。
            </p>
            <div className="mt-4 flex flex-col gap-3">
              {PRIVACY_SUMMARY_SECTIONS.map((section) => (
                <div
                  key={section.title}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-3"
                >
                  <p className="text-sm font-medium text-slate-200">{section.title}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-400">
                    {section.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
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
                className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-slate-300 hover:bg-white/10 disabled:opacity-50"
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
