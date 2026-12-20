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
    expect(validateRequest('campus:runtime:get', {})).toEqual({})
    expect(
      validateRequest('campus:runtime:set', {
        mode: 'real',
        controlPlaneUrl: 'https://campus.example.com'
      })
    ).toEqual({ mode: 'real', controlPlaneUrl: 'https://campus.example.com' })
    expect(() =>
      validateRequest('campus:runtime:set', {
        mode: 'cloud',
        controlPlaneUrl: 'https://campus.example.com'
      })
    ).toThrow()
    expect(() =>
      validateRequest('campus:runtime:test', { controlPlaneUrl: 'x'.repeat(201) })
    ).toThrow()
    expect(validateRequest('campus:runtime:relaunch', {})).toEqual({})
  })

  it('校验搭子广场与通知通道参数', () => {
    const base = {
      type: 'study',
      title: '找搭子',
      body: '一起去图书馆复习',
      startsAt: '2026-12-18T11:00:00.000Z',
      location: '图书馆 3 楼',
      capacity: 3,
      contact: '13800138000'
    }
    expect(validateRequest('campus:community:create', base)).toMatchObject({
      type: 'study',
      capacity: 3
    })
    expect(() => validateRequest('campus:community:create', { ...base, type: 'meal' })).toThrow()
    expect(() => validateRequest('campus:community:create', { ...base, capacity: 0 })).toThrow()
    expect(() =>
      validateRequest('campus:community:create', { ...base, tags: ['a', 'b', 'c', 'd', 'e', 'f'] })
    ).toThrow()
    expect(() => validateRequest('campus:community:create', { ...base, contact: 'x' })).toThrow()
    expect(
      validateRequest('campus:community:list', { type: 'help', time: 'this_week', q: '高数' })
    ).toMatchObject({ type: 'help', time: 'this_week' })
    expect(() => validateRequest('campus:community:list', { type: 'travel' })).toThrow()
    const uuid = '0b9a6f0e-2f5e-4f5e-9d6e-1c2b3a4d5e6f'
    expect(
      validateRequest('campus:community:report', {
        targetType: 'post',
        targetId: uuid,
        reason: 'fraud'
      })
    ).toMatchObject({ reason: 'fraud' })
    expect(() =>
      validateRequest('campus:community:report', { targetType: 'post', targetId: 'bad', reason: 'fraud' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:community:appeal', { id: uuid, reason: '太短' })
    ).toThrow()
    expect(validateRequest('campus:notify:list', { unreadOnly: true, limit: 10 })).toEqual({
      unreadOnly: true,
      limit: 10
    })
  })

  it('校验隐私中心通道参数', () => {
    expect(validateRequest('campus:privacy:consents', {})).toEqual({})
    expect(
      validateRequest('campus:privacy:setConsent', {
        purpose: 'privacy_summary',
        policyVersion: '2026-12-17',
        granted: true
      })
    ).toEqual({ purpose: 'privacy_summary', policyVersion: '2026-12-17', granted: true })
    expect(() =>
      validateRequest('campus:privacy:setConsent', {
        purpose: 'Bad Purpose',
        policyVersion: '2026-12-17',
        granted: true
      })
    ).toThrow()
    expect(() =>
      validateRequest('campus:privacy:setConsent', {
        purpose: 'privacy_summary',
        policyVersion: '',
        granted: true
      })
    ).toThrow()
    expect(validateRequest('campus:privacy:export', {})).toEqual({})
    expect(validateRequest('campus:privacy:delete', { confirm: true })).toEqual({ confirm: true })
    expect(() => validateRequest('campus:privacy:delete', { confirm: false })).toThrow()
    expect(() => validateRequest('campus:privacy:delete', {})).toThrow()
  })

  it('校验 P1-I 适配器编辑与更新下载通道参数', () => {
    const adapter = {
      authMode: 'cas',
      authEntryUrl: 'https://ids.self.edu.cn/authserver',
      academicBaseUrl: 'https://jw.self.edu.cn',
      kit: 'jwglxt_v9_json',
      fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
      termEncoding: { '2': '22' }
    }
    expect(
      validateRequest('campus:school:updateAdapter', {
        schoolSlug: 'my-univ',
        adapter
      })
    ).toMatchObject({ schoolSlug: 'my-univ', adapter: { kit: 'jwglxt_v9_json' } })
    expect(() => validateRequest('campus:school:mine', { extra: 1 })).toThrow()
    for (const bad of [
      { ...adapter, kit: 'qz' },
      { ...adapter, fieldMap: { unknownField: 'x' } },
      { ...adapter, fieldMap: { courseName: '1bad' } },
      { ...adapter, fieldMap: { courseName: 'bad key' } },
      { ...adapter, termEncoding: { '2': 'abc' } },
      { ...adapter, termEncoding: { '4': '12' } }
    ]) {
      expect(() =>
        validateRequest('campus:school:updateAdapter', { schoolSlug: 'my-univ', adapter: bad })
      ).toThrow()
    }
    expect(() =>
      validateRequest('campus:school:getAdapter', { schoolSlug: 'Bad Slug' })
    ).toThrow()

    const download = {
      downloadUrl: 'https://downloads.example.com/app.exe',
      sha256: 'a'.repeat(64),
      version: '0.2.0'
    }
    expect(validateRequest('campus:update:download', download)).toEqual(download)
    expect(() =>
      validateRequest('campus:update:download', { ...download, sha256: 'xyz' })
    ).toThrow()
    expect(() =>
      validateRequest('campus:update:download', { ...download, version: '../0.2.0' })
    ).toThrow()
    expect(validateRequest('campus:update:install', { filePath: '/tmp/app.exe' })).toEqual({
      filePath: '/tmp/app.exe'
    })
    expect(() => validateRequest('campus:update:install', { filePath: '' })).toThrow()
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
