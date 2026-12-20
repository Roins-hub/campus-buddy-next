import { NextResponse } from 'next/server'

import {
  forwardToControlPlane,
  loginAdmin,
  readAdminToken,
  TOKEN_COOKIE
} from '@/lib/control-plane'

const COOKIE_MAX_AGE_SECONDS = 12 * 60 * 60

function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')
  if (forwarded) return forwarded.split(',')[0].trim().toLowerCase() === 'https'
  return new URL(request.url).protocol === 'https:'
}

function failureMessage(status: number, failure: Record<string, unknown>, fallback: string): NextResponse {
  const message = typeof failure.message === 'string' ? failure.message : fallback
  const mapped = status === 401 || status === 403 ? status : 502
  return NextResponse.json({ ...failure, ok: false, message }, { status: mapped })
}

function setSessionCookie(request: Request, response: NextResponse, token: string): void {
  response.cookies.set({
    name: TOKEN_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    // 本地 http://127.0.0.1 不强制 Secure；生产 HTTPS（或反向代理 x-forwarded-proto=https）自动启用
    secure: isSecureRequest(request),
    maxAge: COOKIE_MAX_AGE_SECONDS
  })
}

/**
 * 登录：支持管理员账号密码（POST /v1/admin/auth/login 换取会话令牌）与破窗令牌两种方式；
 * 校验通过后仅把令牌写入 httpOnly Cookie，不把令牌返回给页面 JS。
 */
export async function POST(request: Request): Promise<NextResponse> {
  let payload: { token?: unknown; username?: unknown; password?: unknown; totpCode?: unknown } = {}
  try {
    payload = (await request.json()) as typeof payload
  } catch {
    payload = {}
  }
  const username = typeof payload.username === 'string' ? payload.username.trim() : ''
  const password = typeof payload.password === 'string' ? payload.password : ''
  const token = typeof payload.token === 'string' ? payload.token.trim() : ''
  const totpCode = typeof payload.totpCode === 'string' ? payload.totpCode.trim() : ''

  if (username || password) {
    if (!username || !password) {
      return NextResponse.json(
        { ok: false, kind: 'BAD_REQUEST', message: '请输入管理员账号与密码' },
        { status: 400 }
      )
    }
    const login = await loginAdmin(username, password, totpCode)
    const body =
      login.body && typeof login.body === 'object' ? (login.body as Record<string, unknown>) : {}
    if (login.status !== 200 || typeof body.token !== 'string' || !body.token) {
      return failureMessage(login.status, body, '账号或密码错误，或控制面未启用管理员账号登录')
    }
    const response = NextResponse.json({ ok: true })
    setSessionCookie(request, response, body.token)
    return response
  }

  if (!token) {
    return NextResponse.json(
      { ok: false, kind: 'BAD_REQUEST', message: '请输入管理员令牌或管理员账号密码' },
      { status: 400 }
    )
  }
  const check = await forwardToControlPlane('/auth/me', { method: 'GET', token })
  if (check.status !== 200) {
    const failure =
      check.body && typeof check.body === 'object' ? (check.body as Record<string, unknown>) : {}
    return failureMessage(check.status, failure, '管理员令牌无效，或控制面未启用管理端')
  }
  const response = NextResponse.json({ ok: true })
  setSessionCookie(request, response, token)
  return response
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const token = await readAdminToken()
  if (token) {
    // 会话令牌服务端撤销（破窗令牌无状态，调用成功与否不影响本地清除 Cookie）
    await forwardToControlPlane('/auth/logout', { method: 'POST', token, body: {} })
  }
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
