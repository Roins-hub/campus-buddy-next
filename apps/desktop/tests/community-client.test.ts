import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { ControlPlaneClient } from '../src/main/control-plane/client'

interface CapturedRequest {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
}

const cleanupList: Array<() => void> = []

afterEach(() => {
  while (cleanupList.length > 0) cleanupList.pop()?.()
})

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' }
  })
}

const POST_ID = '0b9a6f0e-2f5e-4f5e-9d6e-1c2b3a4d5e6f'

const SAMPLE_POST = {
  id: POST_ID,
  schoolId: 'school-1',
  author: { id: 'user-1', nickname: '同学-A1B2', college: '计算机学院' },
  type: 'study',
  title: '图书馆复习搭子',
  body: '周五晚上一起复习高数',
  tags: ['高数'],
  startsAt: '2026-12-18T11:00:00Z',
  location: '图书馆 3 楼',
  campusId: 'main',
  capacity: 3,
  acceptedCount: 0,
  applicationCount: 0,
  contactPolicy: 'on_accept',
  status: 'published',
  myApplicationStatus: 'none',
  createdAt: '2026-12-17T00:00:00Z',
  updatedAt: '2026-12-17T00:00:00Z'
}

function makeClient(): { client: ControlPlaneClient; requests: CapturedRequest[] } {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-community-client-'))
  cleanupList.push(() => rmSync(dir, { recursive: true, force: true }))
  const requests: CapturedRequest[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) {
        headers[key.toLowerCase()] = String(value)
      }
    }
    const body = typeof init?.body === 'string' ? init.body : undefined
    requests.push({ method, url, headers, body })
    if (url.endsWith('/v1/auth/device/register')) {
      return jsonResponse(201, { deviceId: 'device-1', registrationToken: 'token', expiresAt: '2026-12-17T00:00:00Z' })
    }
    if (url.endsWith('/v1/auth/device/challenge')) {
      return jsonResponse(200, { challenge: 'challenge-1234567890', expiresAt: '2026-12-17T00:00:00Z' })
    }
    if (url.endsWith('/v1/auth/device/token')) {
      return jsonResponse(200, {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 900,
        tokenType: 'Bearer'
      })
    }
    if (url.includes('/v1/community/posts?') && method === 'GET') {
      return jsonResponse(200, {
        items: [SAMPLE_POST],
        page: { hasMore: true, nextCursor: 'cursor-2' }
      })
    }
    if (url.endsWith('/v1/community/posts') && method === 'POST') {
      return jsonResponse(201, SAMPLE_POST)
    }
    if (url.endsWith(`/v1/community/posts/${POST_ID}`) && method === 'GET') {
      return jsonResponse(404, { code: 'NOT_FOUND', kind: 'NOT_FOUND', message: '帖子不存在', retryable: false })
    }
    if (url.endsWith(`/v1/community/posts/${POST_ID}/contact-policy`) && method === 'PATCH') {
      return jsonResponse(200, { ...SAMPLE_POST, contactPolicy: 'public' })
    }
    if (url.endsWith('/v1/notifications?limit=5') && method === 'GET') {
      return jsonResponse(200, {
        items: [
          {
            id: 'n-1',
            type: 'post_approved',
            title: '帖子审核通过',
            body: '《图书馆复习搭子》已发布到搭子广场',
            read: false,
            link: `/community/posts/${POST_ID}`,
            createdAt: '2026-12-17T00:00:00Z'
          }
        ],
        unread: 1,
        page: { hasMore: false }
      })
    }
    if (url.endsWith('/v1/notifications/n-1/read') && method === 'POST') {
      return new Response(null, { status: 204 })
    }
    return jsonResponse(404, { code: 'NOT_FOUND', kind: 'NOT_FOUND', message: '未匹配测试路由', retryable: false })
  }
  const client = new ControlPlaneClient({
    baseUrl: 'http://cp.test',
    stateFilePath: join(dir, 'session.json'),
    appVersion: '0.1.0',
    fetchImpl
  })
  return { client, requests }
}

describe('真实控制面客户端：搭子广场与通知', () => {
  it('携带 X-School-Id 与幂等键，映射列表/创建/错误/通知', async () => {
    const { client, requests } = makeClient()

    const list = await client.communityList('school-1', { type: 'study', q: '高数', limit: 10 })
    expect(list.ok).toBe(true)
    expect(list.items).toHaveLength(1)
    expect(list.items[0].title).toBe('图书馆复习搭子')
    expect(list.nextCursor).toBe('cursor-2')
    const listRequest = requests.find((item) => item.url.includes('/v1/community/posts?'))
    expect(listRequest?.headers['x-school-id']).toBe('school-1')
    expect(listRequest?.headers.authorization).toBe('Bearer access-1')
    expect(listRequest?.url).toContain('type=study')
    expect(listRequest?.url).toContain('limit=10')

    const created = await client.communityCreate('school-1', {
      type: 'study',
      title: '图书馆复习搭子',
      body: '周五晚上一起复习高数',
      startsAt: '2026-12-18T11:00:00Z',
      location: '图书馆 3 楼',
      capacity: 3,
      contact: '13800138000',
      contactPolicy: 'on_accept'
    })
    expect(created.ok).toBe(true)
    const createRequest = requests.find(
      (item) => item.method === 'POST' && item.url.endsWith('/v1/community/posts')
    )
    expect(createRequest?.headers['x-school-id']).toBe('school-1')
    expect(createRequest?.headers['idempotency-key']).toMatch(/^desktop-/)
    expect(JSON.parse(createRequest?.body ?? '{}')).toMatchObject({ title: '图书馆复习搭子', capacity: 3 })

    const missing = await client.communityGet('school-1', POST_ID)
    expect(missing.ok).toBe(false)
    expect(missing.error?.kind).toBe('NOT_FOUND')

    const policy = await client.communitySetContactPolicy('school-1', POST_ID, 'public')
    expect(policy.ok).toBe(true)
    expect(policy.post?.contactPolicy).toBe('public')

    const notifications = await client.notifyList({ limit: 5 })
    expect(notifications.ok).toBe(true)
    expect(notifications.unread).toBe(1)
    expect(notifications.items[0].title).toBe('帖子审核通过')
    expect(await client.notifyMarkRead('n-1')).toEqual({ ok: true })
  })
})
