import { useCallback, useEffect, useState, type JSX } from 'react'

import type { NotificationItem, WireError } from '../../../shared/ipc-types'
import {
  formatDateTime,
  notificationTone,
  parseNotificationPostId
} from '../community-model'
import { NavIcon } from '../components/Icons'
import {
  Badge,
  btnPrimary,
  btnSecondary,
  Card,
  EmptyState,
  ErrorNotice,
  PageHeading
} from '../ui'

interface NotificationsPageProps {
  onOpenPost: (postId: string) => void
  onUnreadChange?: () => void
}

/** 站内通知中心：未读标识、单条已读、全部已读、点击定位到对应帖子。 */
export function NotificationsPage({
  onOpenPost,
  onUnreadChange
}: NotificationsPageProps): JSX.Element {
  const api = window.campusBuddy
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<WireError | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [onlyUnread, setOnlyUnread] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const response = await api.notify.list({ limit: 50 })
      if (!response.ok) {
        setError(response.error ?? { kind: 'INTERNAL', message: '加载通知失败', retryable: true })
        return
      }
      setItems(response.items)
      setUnread(response.unread)
      onUnreadChange?.()
    } catch {
      setError({ kind: 'INTERNAL', message: '加载通知失败，请稍后重试', retryable: true })
    } finally {
      setLoading(false)
    }
  }, [api, onUnreadChange])

  useEffect(() => {
    void load()
  }, [load])

  const markAllRead = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await api.notify.markAllRead()
      if (!response.ok) {
        setError(response.error ?? { kind: 'INTERNAL', message: '操作失败', retryable: true })
        return
      }
      setNotice(`已将 ${response.updated ?? 0} 条通知标记为已读`)
      await load()
    } catch {
      setError({ kind: 'INTERNAL', message: '操作失败，请稍后重试', retryable: true })
    } finally {
      setBusy(false)
    }
  }

  const handleClick = async (item: NotificationItem): Promise<void> => {
    setError(null)
    if (!item.read) {
      try {
        const response = await api.notify.markRead({ id: item.id })
        if (response.ok) {
          setItems((previous) =>
            previous.map((entry) =>
              entry.id === item.id ? { ...entry, read: true } : entry
            )
          )
          setUnread((previous) => Math.max(0, previous - 1))
          onUnreadChange?.()
        }
      } catch {
        // 标记已读失败不阻塞跳转
      }
    }
    const postId = parseNotificationPostId(item.link)
    if (postId) onOpenPost(postId)
  }

  const filteredItems = onlyUnread ? items.filter((item) => !item.read) : items
  const readRatio = items.length > 0 ? Math.round(((items.length - unread) / items.length) * 100) : 100

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="通知"
        eyebrow="INBOX"
        description="报名、审核、举报与申诉结果会在这里提醒；点击通知可定位到对应帖子并标记已读。"
        actions={
          <>
            <button
              type="button"
              className={`${btnSecondary} h-8 px-3 text-[12px]`}
              disabled={loading}
              onClick={() => void load()}
            >
              {loading ? '刷新中…' : '刷新'}
            </button>
            <button
              type="button"
              className={`${btnPrimary} h-8 px-3.5 text-[12px]`}
              disabled={busy || unread === 0}
              onClick={() => void markAllRead()}
            >
              全部已读
            </button>
          </>
        }
      />

      {notice ? (
        <div className="ds-toast-in rounded-[14px] border border-success-border bg-success-bg px-4 py-2.5 text-[13px] text-success">
          {notice}
        </div>
      ) : null}
      {error ? <ErrorNotice error={error} /> : null}

      <div className="grid gap-4 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <aside className="flex min-w-0 flex-col gap-3">
          <section className="ds-hero rounded-[22px] p-5">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-accent-ink/60 uppercase">
              未读通知
            </p>
            <p className="mt-3 text-[46px] leading-none font-semibold tracking-[-0.05em] tabular-nums">
              {unread}
            </p>
            <p className="mt-2 text-[12px] text-accent-ink/65">
              共 {items.length} 条通知 · 保留最近 50 条
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-accent-ink/15">
              <span
                className="block h-full rounded-full bg-accent-ink transition-[width] duration-500"
                style={{ width: `${readRatio}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-accent-ink/55">
              {unread > 0 ? '点击未读通知即可标记已读并定位帖子。' : '全部已读，保持清爽。'}
            </p>
          </section>

          <Card padding="sm" className="flex flex-col gap-2">
            <p className="px-1 text-[10px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
              筛选
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                className={`h-8 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  !onlyUnread
                    ? 'bg-accent text-accent-ink shadow-ds-control'
                    : 'border border-hairline bg-panel text-muted hover:bg-hover hover:text-ink'
                }`}
                onClick={() => setOnlyUnread(false)}
              >
                全部 {items.length}
              </button>
              <button
                type="button"
                className={`h-8 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  onlyUnread
                    ? 'bg-accent text-accent-ink shadow-ds-control'
                    : 'border border-hairline bg-panel text-muted hover:bg-hover hover:text-ink'
                }`}
                onClick={() => setOnlyUnread(true)}
              >
                未读 {unread}
              </button>
            </div>
          </Card>

          <Card padding="sm">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
              处理说明
            </p>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              点击通知会跳转到对应帖子并标记已读；没有关联帖子的通知只更新已读状态。
            </p>
          </Card>
        </aside>

        <section className="min-w-0">
          {loading && items.length === 0 ? (
            <Card padding="none" className="overflow-hidden">
              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="flex items-start gap-3.5 border-b border-hairline p-5 last:border-b-0"
                >
                  <div className="ds-skeleton mt-1 h-5 w-5 rounded-full" />
                  <div className="flex-1">
                    <div className="ds-skeleton h-4 w-28 rounded-full" />
                    <div className="ds-skeleton mt-2.5 h-3.5 w-3/4" />
                  </div>
                </div>
              ))}
            </Card>
          ) : items.length === 0 ? (
            <EmptyState
              className="min-h-[360px]"
              icon={<NavIcon name="notify" className="h-5 w-5" />}
              text="暂时没有通知"
              hint="申请报名或等待审核结果后，这里会收到提醒。"
            />
          ) : filteredItems.length === 0 ? (
            <EmptyState
              className="min-h-[360px]"
              icon={<NavIcon name="notify" className="h-5 w-5" />}
              text="没有未读通知"
              hint="所有通知都已处理完毕。"
              action={
                <button
                  type="button"
                  className={`${btnSecondary} h-8 px-3 text-[12px]`}
                  onClick={() => setOnlyUnread(false)}
                >
                  查看全部通知
                </button>
              }
            />
          ) : (
            <Card padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-semibold tracking-tight text-ink">
                    {onlyUnread ? '未读通知' : '全部通知'}
                  </h3>
                  <Badge>{filteredItems.length} 条</Badge>
                </div>
                <span className="text-[11.5px] text-subtle-ink">
                  {onlyUnread ? '仅显示未读' : '按时间倒序'}
                </span>
              </div>
              <div className="ds-stagger divide-y divide-hairline">
                {filteredItems.map((item) => {
                  const postId = parseNotificationPostId(item.link)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`group flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-hover/70 ${
                        item.read ? '' : 'bg-accent-subtle'
                      }`}
                      onClick={() => void handleClick(item)}
                    >
                      <span className="mt-1.5 flex h-5 w-5 shrink-0 items-center justify-center">
                        {!item.read ? (
                          <span
                            aria-label="未读"
                            className="h-2 w-2 rounded-full bg-accent ring-4 ring-accent-subtle"
                          />
                        ) : (
                          <span className="h-1.5 w-1.5 rounded-full border border-hairline-strong" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-2">
                            <Badge tone={notificationTone(item.type)}>{item.title}</Badge>
                            {postId ? (
                              <span className="text-[11.5px] font-medium text-ink-2">
                                点击查看帖子
                              </span>
                            ) : null}
                          </span>
                          <span className="text-[11px] tabular-nums text-subtle-ink">
                            {formatDateTime(item.createdAt)}
                          </span>
                        </span>
                        {item.body ? (
                          <span
                            className={`mt-2 block text-[13px] leading-relaxed ${
                              item.read ? 'text-muted' : 'font-medium text-ink'
                            }`}
                          >
                            {item.body}
                          </span>
                        ) : null}
                      </span>
                      {postId ? (
                        <span
                          aria-hidden
                          className="mt-0.5 shrink-0 text-subtle-ink transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
                        >
                          →
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </Card>
          )}
        </section>
      </div>
    </div>
  )
}
