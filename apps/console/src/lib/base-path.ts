/**
 * 管理台部署路径前缀（构建时由 NEXT_PUBLIC_BASE_PATH 注入，例如 /campus-buddy-admin）。
 * Next.js 的 basePath 只自动作用于资源与框架路由；客户端 fetch 与 window.location 需显式调用 withBasePath。
 */
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '')

export function withBasePath(path: string): string {
  if (!path.startsWith('/')) return path
  if (!BASE_PATH) return path
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path
  return `${BASE_PATH}${path}`
}
