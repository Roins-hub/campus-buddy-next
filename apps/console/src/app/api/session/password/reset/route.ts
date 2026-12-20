import { NextResponse } from 'next/server'

import { publicAdminPost } from '@/lib/control-plane'

/** 管理员重置密码：转发控制面 /admin/auth/password/reset（校验邮箱验证码并撤销旧会话）。 */
export async function POST(request: Request): Promise<NextResponse> {
  let payload: { username?: unknown; code?: unknown; newPassword?: unknown } = {}
  try {
    payload = (await request.json()) as typeof payload
  } catch {
    payload = {}
  }
  const username = typeof payload.username === 'string' ? payload.username.trim() : ''
  const code = typeof payload.code === 'string' ? payload.code.trim() : ''
  const newPassword = typeof payload.newPassword === 'string' ? payload.newPassword : ''
  if (!username || !code || !newPassword) {
    return NextResponse.json(
      { ok: false, kind: 'BAD_REQUEST', message: '请输入管理员账号、验证码与新密码' },
      { status: 400 }
    )
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    return NextResponse.json(
      { ok: false, kind: 'BAD_REQUEST', message: '新密码长度需为 8～128 位' },
      { status: 400 }
    )
  }
  const result = await publicAdminPost('/auth/password/reset', { username, code, newPassword })
  const body =
    result.body && typeof result.body === 'object' ? (result.body as Record<string, unknown>) : {}
  if (result.status !== 200) {
    const mapped = result.status === 429 ? 429 : result.status >= 500 ? 502 : 400
    return NextResponse.json(
      { ...body, ok: false, message: typeof body.message === 'string' ? body.message : '重置密码失败' },
      { status: mapped }
    )
  }
  return NextResponse.json(
    { ok: true, message: typeof body.message === 'string' ? body.message : '密码已重置，请使用新密码登录' },
    { status: 200 }
  )
}
