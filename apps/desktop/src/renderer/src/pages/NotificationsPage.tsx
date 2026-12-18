import { useCallback, useEffect, useState, type JSX } from 'react'

import type { NotificationItem, WireError } from '../../../shared/ipc-types'
import {
  formatDateTime,
  notificationTone,
  parseNotificationPostId
} from '../community-model'
import { Badge, btnPrimary, btnSecondary, Card, EmptyState, ErrorNotice } from '../ui'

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

  return (
    <div>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-50">通知</h2>
          <p className="mt-1 text-sm text-slate-400">
            报名、审核、举报与申诉结果会在这里提醒；点击通知可定位到对应帖子并标记已读。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={unread > 0 ? 'emerald' : 'slate'}>未读 {unread}</Badge>
          <button
            type="button"
            className={btnSecondary}
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? '刷新中…' : '刷新'}
          </button>
          <button
            type="button"
            className={btnPrimary}
            disabled={busy || unread === 0}
            onClick={() => void markAllRead()}
          >
            全部已读
          </button>
        </div>
      </header>

      {notice ? (
        <div className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="mb-4">
          <ErrorNotice error={error} />
        </div>
      ) : null}

      {loading && items.length === 0 ? (
        <Card>正在加载通知…</Card>
      ) : items.length === 0 ? (
        <EmptyState text="暂时没有通知。申请报名或等待审核结果后，这里会收到提醒。" />
      ) : (
        <div className="ds-stagger flex flex-col gap-2">
          {items.map((item) => {
            const postId = parseNotificationPostId(item.link)
            return (
              <button
                key={item.id}
                type="button"
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  item.read
                    ? 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05]'
                    : 'border-emerald-400/30 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.1]'
                }`}
                onClick={() => void handleClick(item)}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {!item.read ? (
                      <span
                        aria-label="未读"
                        className="inline-block h-2 w-2 rounded-full bg-emerald-400"
                      />
                    ) : null}
                    <Badge tone={notificationTone(item.type)}>{item.title}</Badge>
                    {postId ? (
                      <span className="text-xs text-emerald-300">点击查看帖子</span>
                    ) : null}
                  </div>
                  <span className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</span>
                </div>
                {item.body ? <p className="mt-2 text-sm text-slate-300">{item.body}</p> : null}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
