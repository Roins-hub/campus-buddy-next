import { describe, expect, it } from 'vitest'

import { createNotificationPoller } from '../src/main/notify-poller'
import type { NotificationItem } from '../src/shared/ipc-types'

function item(id: string, read = false): NotificationItem {
  return {
    id,
    type: 'application_created',
    title: `通知 ${id}`,
    body: '有人申请加入你的搭子帖',
    read,
    createdAt: '2026-12-18T10:00:00+00:00'
  }
}

describe('桌面通知轮询', () => {
  it('首次拉取建立基线不补弹历史通知，之后仅弹新未读且不重复', async () => {
    let inbox: NotificationItem[] = [item('a'), item('b', true)]
    const shown: string[] = []
    const poller = createNotificationPoller({
      intervalMs: 1000,
      listUnread: async () => inbox,
      isEnabled: () => true,
      notify: (value) => shown.push(value.id)
    })
    await poller.pollOnce()
    expect(shown).toEqual([])

    inbox = [item('c'), item('a'), item('b', true)]
    await poller.pollOnce()
    expect(shown).toEqual(['c'])
    await poller.pollOnce()
    expect(shown).toEqual(['c'])

    // 已读条目不弹；随后又出现新通知时只弹新的
    inbox = [item('d'), item('c', true), item('a')]
    await poller.pollOnce()
    expect(shown).toEqual(['c', 'd'])
  })

  it('关闭开关时不弹但记录已见，避免开启后补弹；单轮限制条数', async () => {
    let enabled = true
    let inbox: NotificationItem[] = []
    const shown: string[] = []
    const poller = createNotificationPoller({
      intervalMs: 1000,
      listUnread: async () => inbox,
      isEnabled: () => enabled,
      notify: (value) => shown.push(value.id),
      maxPerPoll: 2
    })
    await poller.pollOnce()
    inbox = [item('1'), item('2'), item('3')]
    await poller.pollOnce()
    expect(shown).toEqual(['1', '2'])

    enabled = false
    inbox = [item('4'), item('1'), item('2'), item('3')]
    await poller.pollOnce()
    enabled = true
    inbox = [item('4'), item('5'), item('1'), item('2'), item('3')]
    await poller.pollOnce()
    expect(shown).toEqual(['1', '2', '5'])
  })

  it('列表失败返回 null 时跳过本轮且不影响后续轮询', async () => {
    let fail = true
    let inbox: NotificationItem[] = [item('a')]
    const shown: string[] = []
    const poller = createNotificationPoller({
      intervalMs: 1000,
      listUnread: async () => (fail ? null : inbox),
      isEnabled: () => true,
      notify: (value) => shown.push(value.id)
    })
    await poller.pollOnce()
    fail = false
    await poller.pollOnce()
    expect(shown).toEqual([])
    inbox = [item('b'), item('a')]
    await poller.pollOnce()
    expect(shown).toEqual(['b'])
    poller.stop()
  })
})
