/** 管理台前端通用小工具：错误信封读取、401 跳登录、时间格式化。 */
import type { Problem } from '@/lib/types'

export function formatTime(value?: string): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

export function toIso(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString()
}

export async function readProblem(response: Response): Promise<Problem> {
  try {
    return (await response.json()) as Problem
  } catch {
    return { message: `请求失败（HTTP ${response.status}）` }
  }
}

export function redirectIfUnauthorized(response: Response): boolean {
  if (response.status === 401) {
    window.location.href = '/login'
    return true
  }
  return false
}
