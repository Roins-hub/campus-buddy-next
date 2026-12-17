/** 管理台 BFF 服务端工具：读取 httpOnly Cookie 中的管理员令牌并转发控制面 Admin API。 */
import { cookies } from 'next/headers'

export const TOKEN_COOKIE = 'campus_admin_token'

export function controlPlaneBaseUrl(): string {
  return (process.env.CAMPUS_CONSOLE_CONTROL_PLANE_URL ?? 'http://127.0.0.1:18000').replace(/\/+$/, '')
}

export async function readAdminToken(): Promise<string | undefined> {
  const store = await cookies()
  const value = store.get(TOKEN_COOKIE)?.value
  return value && value.trim() ? value.trim() : undefined
}

export interface ForwardResult {
  status: number
  body: unknown
}

/** 服务端注入 Authorization 与 Idempotency-Key；令牌不返回给浏览器。 */
export async function forwardToControlPlane(
  path: string,
  options: { method: 'GET' | 'POST'; token: string; query?: string; body?: unknown }
): Promise<ForwardResult> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${options.token}`
  }
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `console-${crypto.randomUUID()}`
  }
  const query = options.query ? `?${options.query}` : ''
  let response: Response
  try {
    response = await fetch(`${controlPlaneBaseUrl()}/v1/admin${path}${query}`, {
      method: options.method,
      headers,
      body: options.method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
      cache: 'no-store'
    })
  } catch {
    return {
      status: 502,
      body: { kind: 'UPSTREAM_DOWN', message: '控制面不可用，请稍后重试', retryable: true }
    }
  }
  const text = await response.text()
  let body: unknown = {}
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = { kind: 'INTERNAL', message: '控制面返回了非 JSON 响应' }
    }
  }
  return { status: response.status, body }
}
