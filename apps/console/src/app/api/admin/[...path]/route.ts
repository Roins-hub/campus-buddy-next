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
    if (
      path === 'moderation/queue' ||
      path === 'appeals' ||
      path === 'schools' ||
      path === 'audit-logs' ||
      path === 'audit-logs/export' ||
      path === 'desktop-releases' ||
      path === 'auth/me' ||
      path === 'admin-users' ||
      path === 'approvals'
    ) {
      return true
    }
    // P1-E1/P1-J：学校校历 / 适配器配置 / 审核策略
    if (
      segments.length === 3 &&
      segments[0] === 'schools' &&
      UUID_RE.test(segments[1]) &&
      (segments[2] === 'calendar' ||
        segments[2] === 'adapter' ||
        segments[2] === 'moderation-policy')
    ) {
      return true
    }
    return (
      segments.length === 4 &&
      segments[0] === 'schools' &&
      UUID_RE.test(segments[1]) &&
      segments[2] === 'knowledge' &&
      segments[3] === 'docs'
    )
  }
  if (method === 'POST') {
    if (path === 'moderation/batch-decision') return true
    if (path === 'schools') return true
    if (path === 'desktop-releases') return true
    if (path === 'auth/logout') return true
    if (path === 'admin-users') return true
    if (path === 'approvals') return true
    // P1-F 双人复核：通过 / 驳回
    if (
      segments.length === 3 &&
      segments[0] === 'approvals' &&
      UUID_RE.test(segments[1]) &&
      (segments[2] === 'approve' || segments[2] === 'reject')
    ) {
      return true
    }
    // P1-E 发布硬化：发布回滚
    if (
      segments.length === 3 &&
      segments[0] === 'desktop-releases' &&
      UUID_RE.test(segments[1]) &&
      segments[2] === 'rollback'
    ) {
      return true
    }
    // P1-E1：知识库文档上传
    if (
      segments.length === 4 &&
      segments[0] === 'schools' &&
      UUID_RE.test(segments[1]) &&
      segments[2] === 'knowledge' &&
      segments[3] === 'docs'
    ) {
      return true
    }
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
    if (segments.length === 2 && segments[0] === 'schools' && UUID_RE.test(segments[1])) {
      return true
    }
    // P1-F 管理员账号：停用启用 / 重置密码 / 显示名
    if (
      segments.length === 2 &&
      segments[0] === 'admin-users' &&
      UUID_RE.test(segments[1])
    ) {
      return true
    }
    return (
      segments.length === 2 &&
      segments[0] === 'desktop-releases' &&
      UUID_RE.test(segments[1])
    )
  }
  if (method === 'PUT') {
    return (
      segments.length === 3 &&
      segments[0] === 'schools' &&
      UUID_RE.test(segments[1]) &&
      (segments[2] === 'calendar' ||
        segments[2] === 'adapter' ||
        segments[2] === 'moderation-policy')
    )
  }
  if (method === 'DELETE') {
    // P1-E1：知识库文档删除
    return (
      segments.length === 5 &&
      segments[0] === 'schools' &&
      UUID_RE.test(segments[1]) &&
      segments[2] === 'knowledge' &&
      segments[3] === 'docs' &&
      UUID_RE.test(segments[4])
    )
  }
  return false
}

async function handle(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params
  const method = request.method.toUpperCase()
  if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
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
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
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
    method: method as 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    token,
    query: method === 'GET' ? query : undefined,
    body
  })
  if (result.status === 204) {
    return new NextResponse(null, { status: 204 })
  }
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

export async function PUT(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  return handle(request, context)
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  return handle(request, context)
}
