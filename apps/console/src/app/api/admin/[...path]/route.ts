import { NextResponse } from 'next/server'

import { forwardToControlPlane, readAdminToken } from '@/lib/control-plane'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 仅放行管理台需要的 Admin API 路径，避免成为任意管理端代理。 */
function allowedRoute(method: string, segments: string[]): boolean {
  const path = segments.join('/')
  if (method === 'GET') {
    return path === 'moderation/queue' || path === 'appeals'
  }
  if (method === 'POST') {
    if (path === 'moderation/batch-decision') return true
    if (
      segments.length === 3 &&
      segments[2] === 'decision' &&
      UUID_RE.test(segments[1]) &&
      (segments[0] === 'moderation' || segments[0] === 'appeals')
    ) {
      return true
    }
  }
  return false
}

async function handle(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'POST') {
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
  if (method === 'POST') {
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ kind: 'BAD_REQUEST', message: '请求体格式错误' }, { status: 400 })
    }
  }
  const query = new URL(request.url).searchParams.toString()
  const result = await forwardToControlPlane(`/${path.join('/')}`, {
    method,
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
