/** 错误 kind 到用户可读文案的映射（不暴露内部英文工具名与技术错误码）。 */

import type { WireError } from './ipc-types'

export const ERROR_MESSAGES: Record<string, string> = {
  NOT_CONFIGURED: '尚未配置学校或当前学校暂未开通该能力',
  AUTH_REQUIRED: '尚未绑定校园账号，请先完成绑定或导入手工课表',
  AUTH_FAILED: '学号或密码错误，请在本机登录页重试',
  CAPTCHA_REQUIRED: '需要在本机登录页完成验证码/滑块',
  MFA_REQUIRED: '学校要求二次验证，请在本机页面完成后再试',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
  RATE_LIMITED_API: '操作过于频繁，请稍后再试',
  UPSTREAM_DOWN: '学校系统暂时不可用，请稍后重试',
  SCHEMA_CHANGED: '学校系统页面结构变化，该功能暂时维护中',
  WRITE_NOT_SUPPORTED: '校园系统仅支持只读查询，请前往学校官方入口办理',
  UNSUPPORTED_CAPABILITY: '当前学校不支持该能力',
  CONSENT_REQUIRED: '需要先完成隐私授权',
  BAD_REQUEST: '请求参数不合法，请检查后重试',
  VALIDATION_FAILED: '请求参数不合法，请检查后重试',
  UNAUTHORIZED: '登录已过期，请重新登录',
  FORBIDDEN: '没有权限执行该操作',
  NOT_FOUND: '请求的内容不存在',
  CONFLICT: '操作冲突，请刷新后重试',
  INTERNAL: '服务内部错误，请稍后重试',
  MODEL_CONFIG_INVALID: '自定义模型配置无效，请检查 Base URL 与模型名称',
  MODEL_AUTH_FAILED: '自定义模型服务认证失败，请检查 API Key',
  MODEL_UNAVAILABLE: '自定义模型服务暂时不可用，请检查 Base URL 与网络'
}

export function describeError(error?: { kind?: string; message?: string } | null): string {
  if (!error) return '操作失败，请稍后重试'
  const known = error.kind ? ERROR_MESSAGES[error.kind] : undefined
  return known ?? error.message ?? '操作失败，请稍后重试'
}

export function toWireError(error: unknown, fallbackMessage = '操作失败，请稍后重试'): WireError {
  if (error instanceof Error) {
    return { kind: 'INTERNAL', message: error.message || fallbackMessage, retryable: true }
  }
  return { kind: 'INTERNAL', message: fallbackMessage, retryable: true }
}

export function isWireError(value: unknown): value is WireError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.kind === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean'
  )
}
