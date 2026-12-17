import { NextResponse } from 'next/server'

import { forwardToControlPlane, TOKEN_COOKIE } from '@/lib/control-plane'

function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')
  if (forwarded) return forwarded.split(',')[0].trim().toLowerCase() === 'https'
  return new URL(request.url).protocol === 'https:'
}

/** 登录：校验管理员令牌后写入 httpOnly Cookie（令牌不进入页面 JS）。 */
export async function POST(request: Request): Promise<NextResponse> {
  let token = ''
  try {
    const body = (await request.json()) as { token?: unknown }
    token = typeof body.token === 'string' ? body.token.trim() : ''
  } catch {
    token = ''
  }
  if (!token) {
    return NextResponse.json({ ok: false, kind: 'BAD_REQUEST', message: '请输入管理员令牌' }, { status: 400 })
  }
  const check = await forwardToControlPlane('/moderation/queue', {
    method: 'GET',
    token,
    query: 'limit=1'
  })
  if (check.status !== 200) {
    const failure =
      check.body && typeof check.body === 'object' ? (check.body as Record<string, unknown>) : {}
    const message =
      typeof failure.message === 'string'
        ? failure.message
        : '管理员令牌无效，或控制面未启用管理端'
    const status = check.status === 401 || check.status === 403 ? check.status : 502
    return NextResponse.json({ ...failure, ok: false, message }, { status })
  }
  const response = NextResponse.json({ ok: true })
  response.cookies.set({
    name: TOKEN_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    // 本地 http://127.0.0.1 不强制 Secure；生产 HTTPS（或反向代理 x-forwarded-proto=https）自动启用
    secure: isSecureRequest(request),
    maxAge: 8 * 60 * 60
  })
  return response
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const response = NextResponse.json({ ok: true })
  response.cookies.set({
    name: TOKEN_COOKIE,
    value: '',
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: isSecureRequest(request),
    maxAge: 0
  })
  return response
}
