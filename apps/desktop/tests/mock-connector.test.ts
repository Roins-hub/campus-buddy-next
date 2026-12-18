import { describe, expect, it } from 'vitest'

import { MockConnector } from '../src/main/mock/mock-connector'

async function waitForUrl(getter: () => string, timeoutMs = 3000): Promise<string> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const url = getter()
    if (url) return url
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('等待绑定页 URL 超时')
}

function formBody(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields)
}

describe('MockConnector 本机回环绑定页', () => {
  it('未绑定时教务工具返回 AUTH_REQUIRED', () => {
    const connector = new MockConnector({ todayProvider: () => '2026-12-17' })
    const schedule = connector.schedule({ day: 'today' })
    expect(schedule.ok).toBe(false)
    expect(schedule.error?.kind).toBe('AUTH_REQUIRED')
    expect(connector.grades().error?.kind).toBe('AUTH_REQUIRED')
    expect(connector.exams().error?.kind).toBe('AUTH_REQUIRED')
  })

  it('校历按 profile 计算（含假期/学期未开始）', () => {
    const connector = new MockConnector({ todayProvider: () => '2026-12-17' })
    const calendar = connector.calendar()
    expect(calendar.ok).toBe(true)
    expect(calendar.data).toMatchObject({
      date: '2026-12-17',
      weekday: 4,
      weekdayName: '周四',
      term: '2026-2027 学年第一学期',
      teachingWeek: 15,
      source: 'school_profile'
    })
    const vacation = new MockConnector({ todayProvider: () => '2027-02-01' }).calendar()
    expect(vacation.data?.term).toBe('')
    expect(vacation.data?.calendarNote).toContain('学期未开始')
  })

  it('绑定页安全约束：令牌、CSP、同源、验证码与错误密码', async () => {
    let url = ''
    const connector = new MockConnector({
      todayProvider: () => '2026-12-17',
      bindTimeoutMs: 5000,
      openBindWindow: (value) => {
        url = value
      }
    })
    const promise = connector.bind()
    const bindUrl = await waitForUrl(() => url)
    const parsed = new URL(bindUrl)
    const origin = parsed.origin
    const token = parsed.searchParams.get('t') ?? ''

    const invalid = await fetch(`${origin}/bind?t=wrong-token`)
    expect(invalid.status).toBe(403)

    const page = await fetch(bindUrl)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'")
    const html = await page.text()
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).toContain('name="password"')
    expect(html).toContain('href="/bind/bind.css"')
    const bindCss = await fetch(`${origin}/bind/bind.css`)
    expect(bindCss.status).toBe(200)
    expect(bindCss.headers.get('content-type')).toContain('text/css')
    const cssText = await bindCss.text()
    expect(cssText).toContain('--accent')
    expect(cssText).toContain('prefers-color-scheme: dark')

    const crossOrigin = await fetch(`${origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://evil.example.com' },
      body: formBody({ t: token, username: '20230134', password: 'any-password', captcha: '7+3' })
    })
    expect(crossOrigin.status).toBe(403)

    const wrongCaptcha = await fetch(`${origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
      body: formBody({ t: token, username: '20230134', password: 'any-password', captcha: '0+0' })
    })
    expect(wrongCaptcha.status).toBe(200)
    expect(await wrongCaptcha.text()).toContain('验证码不正确')

    const wrongPassword = await fetch(`${origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
      body: formBody({
        t: token,
        username: '20230134',
        password: 'wrong-password',
        captcha: '7+3'
      })
    })
    expect(wrongPassword.status).toBe(200)
    expect(await wrongPassword.text()).toContain('学号或密码错误')
    const result = await promise
    expect(result.ok).toBe(false)
    expect(result.error?.kind).toBe('AUTH_FAILED')
    expect(connector.getStatus(['academic.schedule']).bound).toBe(false)
  })

  it('绑定成功后只返回掩码账号与能力，教务工具返回 fixture 数据', async () => {
    let url = ''
    let closed = false
    const connector = new MockConnector({
      todayProvider: () => '2026-12-17',
      bindTimeoutMs: 5000,
      openBindWindow: (value) => {
        url = value
        return () => {
          closed = true
        }
      }
    })
    const promise = connector.bind()
    const bindUrl = await waitForUrl(() => url)
    const parsed = new URL(bindUrl)
    const response = await fetch(`${parsed.origin}/bind/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: parsed.origin },
      body: formBody({
        t: parsed.searchParams.get('t') ?? '',
        username: '20230134',
        password: 'my-secret-password',
        captcha: '7+3'
      })
    })
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain('绑定成功')
    expect(body).toContain('20****34')
    expect(body).not.toContain('my-secret-password')
    expect(body).not.toContain('20230134')

    const result = await promise
    expect(result).toMatchObject({ ok: true, maskedAccount: '20****34' })
    expect(result.subjectRef).toMatch(/^subj_/)
    expect(result.subjectRef).not.toContain('20230134')
    expect(closed).toBe(true)
    const status = connector.getStatus(['academic.schedule', 'academic.grades'])
    expect(status.bound).toBe(true)
    expect(status.maskedAccount).toBe('20****34')
    expect(status.lastCheckedAt).toBeTruthy()

    const today = connector.schedule({ day: 'today' })
    expect(today.ok).toBe(true)
    expect(today.data?.source).toBe('school_system')
    expect(today.data?.teachingWeek).toBe(15)
    expect(today.data?.courses.map((course) => course.name)).toEqual(['数据结构', '体育'])
    const nextWeek = connector.schedule({ day: 'next_week' })
    expect(nextWeek.data?.courses.map((course) => course.name)).toContain('大学英语')
    expect(nextWeek.data?.courses.map((course) => course.name)).not.toContain('体育')

    const grades = connector.grades()
    expect(grades.ok).toBe(true)
    expect(grades.data?.weightedGpa).toBe(3.97)
    expect(connector.exams().data?.items).toHaveLength(2)

    connector.logout()
    expect(connector.getStatus([]).bound).toBe(false)
    expect(connector.schedule().error?.kind).toBe('AUTH_REQUIRED')
  })

  it('等待绑定超时返回 AUTH_REQUIRED', async () => {
    let url = ''
    const connector = new MockConnector({
      bindTimeoutMs: 80,
      openBindWindow: (value) => {
        url = value
      }
    })
    const result = await connector.bind()
    expect(url).toContain('/bind?t=')
    expect(result.ok).toBe(false)
    expect(result.error?.kind).toBe('AUTH_REQUIRED')
  })
})
