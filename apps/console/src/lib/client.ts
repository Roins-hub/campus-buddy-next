/** 管理台前端通用小工具：错误信封读取、401 跳登录、时间格式化。 */
import { withBasePath } from '@/lib/base-path'
import type { Problem } from '@/lib/types'

/** 客户端 API 请求：自动拼接部署路径前缀（basePath）。 */
export function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(withBasePath(input), init)
}

export { withBasePath }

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
    window.location.href = withBasePath('/login')
    return true
  }
  return false
}

/** 统一错误提示；高风险操作被双人复核拦截时提示前往「双人复核」页签提交申请。 */
export function problemText(problem: Problem, fallback: string): string {
  const base = problem.message ?? fallback
  if (problem.kind === 'APPROVAL_REQUIRED') {
    return `${base}（请到「双人复核」页签提交申请）`
  }
  return base
}
