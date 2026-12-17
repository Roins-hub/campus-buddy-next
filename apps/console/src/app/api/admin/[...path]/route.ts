import { NextResponse } from 'next/server'

import {
  forwardRawToControlPlane,
  forwardToControlPlane,
  readAdminToken
} from '@/lib/control-plane'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 仅放行管理台需要的 Admin API 路径，避免成为任意管理端代理。 */
function allowedRoute(method: string, segments: string[]): boolean {
  const path = segments.join('/')
  if (method === 'GET') {
    return (
      path === 'moderation/queue' ||
      path === 'appeals' ||
      path === 'schools' ||
      path === 'audit-logs' ||
      path === 'audit-logs/export'
    )
  }
  if (method === 'POST') {
    if (path === 'moderation/batch-decision') return true
    if (path === 'schools') return true
    if (
      segments.length === 3 &&
      segments[2] === 'decision' &&
      UUID_RE.test(segments[1]) &&
      (segments[0] === 'moderation' || segments[0] === 'appeals')
    ) {
      return true
    }
  }
  if (method === 'PATCH') {
    return segments.length === 2 && segments[0] === 'schools' && UUID_RE.test(segments[1])
  }
  return false
}

async function handle(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST' && method !== 'PATCH') {
    return NextResponse.json({ kind: 'BAD_REQUEST', message: '不支持的请求方法' }, { status: 405 })
  }
  if (!allowedRoute(method, path)) {
    return NextResponse.json({ kind: 'NOT_FOUND', message: '接口不存在' }, { status: 404 })
  }
  const token = await readAdminToken()
  if (!token) {
    return NextResponse.json({ kind: 'UNAUTHORIZED', message: '请先登录管理台' }, { status: 401 })
  }
  let body: unknown
  if (method === 'POST' || method === 'PATCH') {
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ kind: 'BAD_REQUEST', message: '请求体格式错误' }, { status: 400 })
    }
  }
  const query = new URL(request.url).searchParams.toString()

  // 审计 CSV 导出：原样透传字节流与下载响应头
  if (method === 'GET' && path.join('/') === 'audit-logs/export') {
    const raw = await forwardRawToControlPlane('/audit-logs/export', {
      method: 'GET',
      token,
      query
    })
    if (raw.status === 200 && raw.body) {
      const headers: Record<string, string> = {
        'Content-Type': raw.contentType ?? 'text/csv; charset=utf-8',
        'Cache-Control': 'no-store'
      }
      if (raw.contentDisposition) {
        headers['Content-Disposition'] = raw.contentDisposition
      }
      return new NextResponse(raw.body, { status: 200, headers })
    }
    let problem: unknown = { kind: 'INTERNAL', message: '导出失败，请稍后重试' }
    if (raw.body) {
      try {
        problem = JSON.parse(new TextDecoder().decode(raw.body))
      } catch {
        // 保留默认错误信封
      }
    }
    return NextResponse.json(problem, { status: raw.status || 502 })
  }

  const result = await forwardToControlPlane(`/${path.join('/')}`, {
    method: method as 'GET' | 'POST' | 'PATCH',
    token,
    query: method === 'GET' ? query : undefined,
    body
  })
  return NextResponse.json(result.body, { status: result.status })
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  return handle(request, context)
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  return handle(request, context)
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  return handle(request, context)
}
