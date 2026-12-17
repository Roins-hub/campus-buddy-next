/** 桌面端 mock 控制面（M3 离线演示用）：设备优先账号 + 邮箱验证码绑定/登录。
 *
 * 真实控制面接入见 src/main/control-plane/client.ts（M4）；本类保留用于无后端的离线演示与单测。
 * 开发/演示环境固定验证码为 123456（界面会提示），邮箱只保存掩码。
 */

import { randomUUID } from 'node:crypto'

import { describeError } from '../../shared/errors'
import { maskEmail } from '../../shared/format'
import type {
  AuthStatus,
  EmailCodeResult,
  EmailPurpose,
  EmailVerifyResult,
  LoginRequest,
  LoginResult,
  OkResult,
  SchoolItem,
  SchoolSelectResult
} from '../../shared/ipc-types'
import { JsonStore } from '../state/store'
import { DEMO_EMAIL_CODE, EXAMPLE_UNIV, type SchoolFixture } from './fixture-data'

export interface ControlPlaneState {
  initialized: boolean
  signedIn: boolean
  userId: string
  emailMasked?: string
}

const DEFAULT_STATE: ControlPlaneState = {
  initialized: false,
  signedIn: false,
  userId: ''
}

export class MockControlPlane {
  constructor(
    private readonly store: JsonStore<ControlPlaneState>,
    private readonly schoolsProvider: () => SchoolFixture[] = () => [EXAMPLE_UNIV]
  ) {}

  /** 首次启动静默注册设备账号（设备优先，不强制邮箱）。 */
  bootstrap(): ControlPlaneState {
    const state = this.store.read()
    if (state.initialized) return state
    const next: ControlPlaneState = {
      initialized: true,
      signedIn: true,
      userId: randomUUID(),
      emailMasked: undefined
    }
    this.store.write(next)
    return next
  }

  status(schoolId?: string): AuthStatus {
    const state = this.store.read()
    return {
      signedIn: state.signedIn,
      userId: state.userId || undefined,
      schoolId,
      emailMasked: state.emailMasked
    }
  }

  requestEmailCode(email: string, purpose: EmailPurpose): EmailCodeResult {
    const normalized = email.trim().toLowerCase()
    const state = this.store.read()
    // 登录用途允许在未登录状态请求验证码（设备优先账号先匿名注册再登录）
    if (!state.signedIn && purpose === 'bind_email') {
      return {
        ok: false,
        error: { kind: 'UNAUTHORIZED', message: '请先登录设备账号', retryable: false }
      }
    }
    if (purpose === 'bind_email' && state.emailMasked && state.emailMasked !== maskEmail(normalized)) {
      return {
        ok: false,
        error: { kind: 'CONFLICT', message: '当前账号已绑定其他邮箱', retryable: false }
      }
    }
    // mock 环境不真正发信：固定验证码 DEMO_EMAIL_CODE，界面会展示演示提示
    return { ok: true, expiresIn: 600 }
  }

  verifyEmail(email: string, code: string, purpose: EmailPurpose): EmailVerifyResult {
    const normalized = email.trim().toLowerCase()
    const state = this.store.read()
    if (!state.signedIn) {
      return {
        ok: false,
        error: { kind: 'UNAUTHORIZED', message: '请先登录设备账号', retryable: false }
      }
    }
    if (code !== DEMO_EMAIL_CODE) {
      return {
        ok: false,
        error: { kind: 'BAD_REQUEST', message: '验证码不正确（演示环境固定为 123456）', retryable: false }
      }
    }
    const masked = maskEmail(normalized)
    if (purpose === 'bind_email') {
      if (state.emailMasked && state.emailMasked !== masked) {
        return {
          ok: false,
          error: { kind: 'CONFLICT', message: '当前账号已绑定其他邮箱', retryable: false }
        }
      }
      const next = { ...state, emailMasked: masked }
      this.store.write(next)
      return { ok: true, userId: next.userId, emailMasked: masked }
    }
    const next = { ...state, emailMasked: masked }
    this.store.write(next)
    return { ok: true, userId: next.userId, emailMasked: masked }
  }

  login(request: LoginRequest): LoginResult {
    const state = this.store.read()
    if (request.provider !== 'email') {
      return {
        ok: false,
        error: { kind: 'UNSUPPORTED_CAPABILITY', message: '当前版本仅支持邮箱验证码登录', retryable: false }
      }
    }
    const email = typeof request.payload.email === 'string' ? request.payload.email : ''
    const code = typeof request.payload.code === 'string' ? request.payload.code : ''
    if (!email || code !== DEMO_EMAIL_CODE) {
      return {
        ok: false,
        error: { kind: 'AUTH_FAILED', message: '邮箱或验证码不正确（演示环境固定为 123456）', retryable: false }
      }
    }
    const next: ControlPlaneState = {
      ...state,
      initialized: true,
      signedIn: true,
      userId: state.userId || randomUUID(),
      emailMasked: maskEmail(email)
    }
    this.store.write(next)
    return { ok: true, userId: next.userId }
  }

  logout(): OkResult {
    const state = this.store.read()
    this.store.write({ ...state, signedIn: false })
    return { ok: true }
  }

  listSchools(query?: string): SchoolItem[] {
    const needle = (query ?? '').trim().toLowerCase()
    return this.schoolsProvider()
      .filter(({ school }) => {
        if (!needle) return true
        const haystack = [school.name, school.shortName, school.slug, school.city ?? '']
        return (
          haystack.some((item) => item.toLowerCase().includes(needle)) ||
          (school.domains ?? []).some((domain) => domain.toLowerCase().includes(needle))
        )
      })
      .map((fixture) => ({ ...fixture.school, capabilities: [...fixture.capabilities] }))
  }

  selectSchool(slug: string): SchoolSelectResult {
    const fixture = this.schoolsProvider().find((item) => item.school.slug === slug)
    if (!fixture) {
      return {
        ok: false,
        error: { kind: 'NOT_FOUND', message: describeError({ kind: 'NOT_FOUND' }), retryable: false }
      }
    }
    return {
      ok: true,
      profileVersion: fixture.profileVersion,
      capabilities: [...fixture.capabilities]
    }
  }

  describe(error: unknown): string {
    return describeError(error as { kind?: string; message?: string })
  }
}
