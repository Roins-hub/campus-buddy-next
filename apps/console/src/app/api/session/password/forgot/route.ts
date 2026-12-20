import { NextResponse } from 'next/server'

import { publicAdminPost } from '@/lib/control-plane'

/** 管理员忘记密码：转发控制面 /admin/auth/password/forgot（向绑定邮箱发送一次性验证码）。 */
export async function POST(request: Request): Promise<NextResponse> {
  let payload: { username?: unknown } = {}
  try {
    payload = (await request.json()) as typeof payload
  } catch {
    payload = {}
  }
  const username = typeof payload.username === 'string' ? payload.username.trim() : ''
  if (!username) {
    return NextResponse.json(
      { ok: false, kind: 'BAD_REQUEST', message: '请输入管理员账号' },
      { status: 400 }
    )
  }
  const result = await publicAdminPost('/auth/password/forgot', { username })
  const body =
    result.body && typeof result.body === 'object' ? (result.body as Record<string, unknown>) : {}
  if (result.status !== 202) {
    const mapped = result.status === 429 ? 429 : result.status >= 500 ? 502 : 400
    return NextResponse.json(
      { ...body, ok: false, message: typeof body.message === 'string' ? body.message : '发送重置验证码失败' },
      { status: mapped }
    )
  }
  return NextResponse.json(
    { ok: true, message: typeof body.message === 'string' ? body.message : '如果账号存在且已绑定邮箱，重置验证码已发送' },
    { status: 202 }
  )
}
