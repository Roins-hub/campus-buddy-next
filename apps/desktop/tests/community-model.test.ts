import { describe, expect, it } from 'vitest'

import type { CommunityPost } from '../src/shared/ipc-types'
import {
  applyState,
  defaultStartsAtInput,
  parseNotificationPostId,
  parseTags,
  remainingSlots,
  toIsoFromLocalInput,
  validatePostForm
} from '../src/renderer/src/community-model'

function makePost(overrides: Partial<CommunityPost> = {}): CommunityPost {
  return {
    id: 'post-1',
    schoolId: 'school-1',
    author: { id: 'author-1', nickname: '同学-A1B2' },
    type: 'study',
    title: '图书馆复习搭子',
    body: '周五晚上一起复习高数',
    tags: ['高数'],
    startsAt: '2026-12-18T12:00:00.000Z',
    location: '图书馆 3 楼',
    capacity: 2,
    acceptedCount: 0,
    applicationCount: 0,
    contactPolicy: 'on_accept',
    status: 'published',
    myApplicationStatus: 'none',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    ...overrides
  }
}

describe('搭子表单校验', () => {
  const base = {
    type: 'study' as const,
    title: '图书馆复习搭子',
    body: '周五晚上一起复习高数',
    tags: '高数, 复习',
    startsAt: '2026-12-18T19:00',
    location: '图书馆 3 楼',
    campusId: 'main',
    capacity: '3',
    contact: '13800138000',
    contactPolicy: 'on_accept' as const
  }

  it('合法表单无错误，必填缺失/非法返回字段错误', () => {
    expect(validatePostForm(base)).toEqual({})
    const missing = validatePostForm({
      ...base,
      title: ' ',
      body: '',
      startsAt: '',
      location: '',
      capacity: '0',
      contact: ''
    })
    expect(Object.keys(missing).sort()).toEqual(
      ['body', 'capacity', 'contact', 'location', 'startsAt', 'title'].sort()
    )
    expect(validatePostForm({ ...base, capacity: '1.5' }).capacity).toBeDefined()
    expect(validatePostForm({ ...base, capacity: '101' }).capacity).toBeDefined()
    expect(validatePostForm({ ...base, tags: 'a,b,c,d,e,f' }).tags).toContain('5')
    expect(validatePostForm({ ...base, tags: 'x'.repeat(17) }).tags).toContain('16')
  })

  it('标签解析去重并兼容中英文分隔符', () => {
    expect(parseTags('高数，复习、 高数 篮球')).toEqual(['高数', '复习', '篮球'])
    expect(parseTags('   ')).toEqual([])
  })

  it('时间输入转换', () => {
    const iso = toIsoFromLocalInput('2026-12-18T19:00')
    expect(iso).toBeDefined()
    expect(new Date(iso as string).getMinutes()).toBe(0)
    expect(toIsoFromLocalInput('')).toBeUndefined()
    expect(toIsoFromLocalInput('not-a-date')).toBeUndefined()
    expect(defaultStartsAtInput(new Date(2026, 11, 17, 10, 35))).toBe('2026-12-18T10:00')
  })
})

describe('报名按钮状态', () => {
  it('按帖子状态与申请状态给出按钮文案', () => {
    const post = makePost()
    expect(applyState(post, undefined).label).toBe('登录后可报名')
    expect(applyState(post, 'author-1')).toEqual({ allowed: false, label: '我的帖子' })
    expect(applyState(post, 'viewer-1').allowed).toBe(true)
    expect(applyState(post, 'viewer-1').label).toBe('申请加入')
    expect(applyState(makePost({ status: 'pending_review' }), 'viewer-1').label).toBe('审核中')
    expect(applyState(makePost({ status: 'closed' }), 'viewer-1').label).toBe('已结束')
    expect(applyState(makePost({ status: 'removed' }), 'viewer-1').label).toBe('已下架')
    expect(applyState(makePost({ status: 'rejected' }), 'viewer-1').label).toBe('未通过审核')
    expect(applyState(makePost({ myApplicationStatus: 'pending' }), 'viewer-1').label).toBe(
      '已申请，等待发起人处理'
    )
    expect(applyState(makePost({ myApplicationStatus: 'accepted' }), 'viewer-1').label).toBe(
      '已报名成功'
    )
    expect(applyState(makePost({ myApplicationStatus: 'rejected' }), 'viewer-1').label).toBe(
      '申请未通过'
    )
    expect(applyState(makePost({ myApplicationStatus: 'removed' }), 'viewer-1').label).toBe(
      '已被移出'
    )
    expect(applyState(makePost({ acceptedCount: 2 }), 'viewer-1')).toEqual({
      allowed: false,
      label: '已满'
    })
    expect(remainingSlots({ capacity: 2, acceptedCount: 3 })).toBe(0)
  })

  it('从通知 link 解析帖子 ID', () => {
    const id = '0b9a6f0e-2f5e-4f5e-9d6e-1c2b3a4d5e6f'
    expect(parseNotificationPostId(`/community/posts/${id}`)).toBe(id)
    expect(parseNotificationPostId('/community/reports')).toBeUndefined()
    expect(parseNotificationPostId(undefined)).toBeUndefined()
    expect(parseNotificationPostId('/community/posts/not-a-uuid')).toBeUndefined()
  })
})
