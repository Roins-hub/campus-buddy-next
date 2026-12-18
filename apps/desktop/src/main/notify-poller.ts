/** P1-I 桌面通知轮询：首次拉取建立基线（不补弹历史通知），之后仅对新未读通知弹系统通知。 */

import type { NotificationItem } from '../shared/ipc-types'

export interface NotificationPollerOptions {
  intervalMs: number
  /** 返回未读通知（建议新→旧）；失败返回 null（跳过本轮） */
  listUnread: () => Promise<NotificationItem[] | null>
  /** 是否开启桌面通知（关闭时仍记录已见，避免重新开启后补弹旧通知） */
  isEnabled: () => boolean
  notify: (item: NotificationItem) => void
  /** 单轮最多弹出条数，默认 3 */
  maxPerPoll?: number
  /** 初始已知通知 ID（热更新或测试注入） */
  initialIds?: string[]
}

export interface NotificationPoller {
  start: () => void
  stop: () => void
  pollOnce: () => Promise<void>
}

export function createNotificationPoller(options: NotificationPollerOptions): NotificationPoller {
  const known = new Set<string>(options.initialIds ?? [])
  let seeded = known.size > 0
  let timer: NodeJS.Timeout | undefined
  let running = false

  const pollOnce = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      const items = await options.listUnread()
      if (!Array.isArray(items)) return
      if (!seeded) {
        for (const item of items) known.add(item.id)
        seeded = true
        return
      }
      const fresh = items.filter((item) => !item.read && !known.has(item.id))
      for (const item of fresh) known.add(item.id)
      if (fresh.length === 0 || !options.isEnabled()) return
      const limit = options.maxPerPoll ?? 3
      for (const item of fresh.slice(0, limit)) {
        try {
          options.notify(item)
        } catch {
          // 单条通知失败不影响后续
        }
      }
    } catch {
      // 轮询失败静默跳过，下轮重试
    } finally {
      running = false
    }
  }

  return {
    start: () => {
      if (timer) return
      timer = setInterval(() => {
        void pollOnce()
      }, options.intervalMs)
      void pollOnce()
    },
    stop: () => {
      if (timer) clearInterval(timer)
      timer = undefined
    },
    pollOnce
  }
}
