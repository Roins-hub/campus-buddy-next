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

export type ForwardMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export interface ForwardResult {
  status: number
  body: unknown
}

export interface ForwardRawResult {
  status: number
  contentType: string | null
  contentDisposition: string | null
  body: ArrayBuffer | null
}

function buildHeaders(
  method: ForwardMethod,
  token: string,
  accept: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    Authorization: `Bearer ${token}`
  }
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `console-${crypto.randomUUID()}`
  }
  return headers
}

function hasJsonBody(method: ForwardMethod): boolean {
  return method === 'POST' || method === 'PATCH' || method === 'PUT'
}

/** 服务端注入 Authorization 与 Idempotency-Key；令牌不返回给浏览器。 */
export async function forwardToControlPlane(
  path: string,
  options: { method: ForwardMethod; token: string; query?: string; body?: unknown }
): Promise<ForwardResult> {
  const query = options.query ? `?${options.query}` : ''
  let response: Response
  try {
    response = await fetch(`${controlPlaneBaseUrl()}/v1/admin${path}${query}`, {
      method: options.method,
      headers: buildHeaders(options.method, options.token, 'application/json'),
      body: hasJsonBody(options.method) ? JSON.stringify(options.body ?? {}) : undefined,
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

/** 无需管理员令牌的公共管理端 POST（登录、找回密码）：转发到控制面并返回状态与 JSON 响应体。 */
export async function publicAdminPost(path: string, payload: unknown): Promise<ForwardResult> {
  let response: Response
  try {
    response = await fetch(`${controlPlaneBaseUrl()}/v1/admin${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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

/** 管理员账号密码登录（服务端调用，不携带旧令牌；成功返回会话令牌，仅留在服务端 Cookie）。 */
export async function loginAdmin(
  username: string,
  password: string,
  totpCode?: string
): Promise<ForwardResult> {
  const payload: Record<string, string> = { username, password }
  if (totpCode && totpCode.trim()) payload.totpCode = totpCode.trim()
  return await publicAdminPost('/auth/login', payload)
}

/** 透传 CSV 等二进制/文本响应（保留 Content-Type 与 Content-Disposition）。 */
export async function forwardRawToControlPlane(
  path: string,
  options: { method: 'GET'; token: string; query?: string }
): Promise<ForwardRawResult> {
  const query = options.query ? `?${options.query}` : ''
  let response: Response
  try {
    response = await fetch(`${controlPlaneBaseUrl()}/v1/admin${path}${query}`, {
      method: options.method,
      headers: buildHeaders(options.method, options.token, 'text/csv, application/json'),
      cache: 'no-store'
    })
  } catch {
    return {
      status: 502,
      contentType: 'application/problem+json',
      contentDisposition: null,
      body: null
    }
  }
  const contentType = response.headers.get('content-type')
  const contentDisposition = response.headers.get('content-disposition')
  const body = await response.arrayBuffer()
  return {
    status: response.status,
    contentType,
    contentDisposition,
    body
  }
}
