import { describe, expect, it } from 'vitest'

import { describeError } from '../src/shared/errors'
import { validateRequest } from '../src/shared/ipc-schemas'

describe('IPC zod 入参校验', () => {
  it('接受合法请求并拒绝非法/多余字段', () => {
    expect(validateRequest('campus:school:select', { schoolSlug: 'example-univ' })).toEqual({
      schoolSlug: 'example-univ'
    })
    expect(() => validateRequest('campus:school:select', { schoolSlug: 'Bad Slug' })).toThrow()
    expect(() =>
      validateRequest('campus:school:select', { schoolSlug: 'example-univ', extra: 1 })
    ).toThrow()
    expect(() => validateRequest('campus:school:list', { query: 'a'.repeat(41) })).toThrow()
  })

  it('校验邮箱验证码与学业查询参数', () => {
    expect(
      validateRequest('campus:auth:emailCode', { email: 'a@example.com', purpose: 'bind_email' })
    ).toEqual({ email: 'a@example.com', purpose: 'bind_email' })
    expect(() =>
      validateRequest('campus:auth:emailCode', { email: 'not-an-email', purpose: 'bind_email' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:auth:emailVerify', {
        email: 'a@example.com',
        code: 'abc',
        purpose: 'login'
      })
    ).toThrow()
    expect(() =>
      validateRequest('campus:academic:schedule', { day: 'today', weekday: 8 })
    ).toThrow()
    expect(validateRequest('campus:academic:schedule', { day: 'next_week' })).toEqual({
      day: 'next_week'
    })
  })

  it('校验导入与设置参数', () => {
    expect(
      validateRequest('campus:timetable:import', {
        format: 'csv',
        content: '课程,星期\n高数,1',
        termStartDate: '2026-09-07'
      })
    ).toMatchObject({ format: 'csv' })
    expect(() =>
      validateRequest('campus:timetable:import', { format: 'pdf', content: 'x' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:timetable:import', {
        format: 'csv',
        content: 'x',
        termStartDate: '2026/09/07'
      })
    ).toThrow()
    expect(validateRequest('campus:settings:set', { key: 'theme', value: 'dark' })).toEqual({
      key: 'theme',
      value: 'dark'
    })
  })

  it('校验助手对话通道参数', () => {
    expect(
      validateRequest('campus:chat:send', { conversationId: 'conv-12345678', text: '明天有课吗' })
    ).toEqual({ conversationId: 'conv-12345678', text: '明天有课吗' })
    expect(() =>
      validateRequest('campus:chat:send', { conversationId: 'short', text: '你好' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:chat:send', { conversationId: 'conv-12345678', text: '' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:chat:send', {
        conversationId: 'conv-12345678',
        text: '你好',
        extra: true
      })
    ).toThrow()
    expect(() =>
      validateRequest('campus:chat:send', {
        conversationId: 'conv-12345678',
        text: '长'.repeat(4001)
      })
    ).toThrow()
    expect(validateRequest('campus:chat:cancel', { runId: 'run-1' })).toEqual({ runId: 'run-1' })
    expect(() => validateRequest('campus:chat:cancel', {})).toThrow()
  })
})

describe('错误文案映射', () => {
  it('将错误 kind 映射为中文提示，未知 kind 回落 message', () => {
    expect(describeError({ kind: 'AUTH_REQUIRED', message: 'raw' })).toContain('尚未绑定')
    expect(describeError({ kind: 'SCHEMA_CHANGED', message: 'raw' })).toContain('维护')
    expect(describeError({ kind: 'SOMETHING_NEW', message: '自定义提示' })).toBe('自定义提示')
    expect(describeError(null)).toBe('操作失败，请稍后重试')
  })
})
