/** 桌面端 mock 连接器（M3 演示用）：本机回环绑定页 + example-univ fixture 数据。
 *
 * 真实连接器（apps/campus-connector，Python MCP stdio）在 M4 联调时替换本类；
 * 这里模拟的绑定页同样只监听 127.0.0.1 随机端口、一次性令牌、CSP、同源校验，且不在应用内出现密码输入框。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { describeError } from '../../shared/errors'
import {
  addDays,
  computeTeachingWeek,
  isoDateOf,
  isoWeekdayOf,
  maskAccount,
  WEEKDAY_NAMES
} from '../../shared/format'
import type {
  AcademicResponse,
  AdapterDiagnosisResult,
  CalendarData,
  ConnectorBindResult,
  ConnectorStatus,
  CourseItem,
  ExamsData,
  GradesData,
  GradesQuery,
  OkResult,
  ScheduleData,
  ScheduleQuery
} from '../../shared/ipc-types'
import {
  DEMO_ACCOUNT,
  DEMO_CAPTCHA,
  DEMO_PASSWORD_HINT,
  EXAMPLE_UNIV,
  capabilityLabels
} from './fixture-data'
import { weekMatches } from '../timetable/parser'

export interface MockConnectorOptions {
  /** 打开本机绑定页窗口；可返回关闭窗口的回调 */
  openBindWindow?: (url: string) => void | (() => void)
  bindTimeoutMs?: number
  todayProvider?: () => string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function equalTokens(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

// 绑定页静态样式：由本机回环服务通过同源 /bind/bind.css 提供，保持 CSP default-src 'self'，不引用任何外部资源。
const BIND_CSS = `
:root {
  color-scheme: light;
  --bg: #f7f6f4;
  --surface: #ffffff;
  --panel: #f3f2ef;
  --ink: #1f201d;
  --ink-2: #4f4d47;
  --muted: #77756f;
  --subtle: #9b9890;
  --accent: #1f201d;
  --accent-ink: #ffffff;
  --success: #1c7c4d;
  --success-bg: #eaf6ef;
  --danger: #b42318;
  --danger-bg: #fdf0ee;
  --warn: #775711;
  --warn-bg: #fbf3e2;
  --hairline-strong: rgb(31 32 29 / 0.2);
  --ring: rgb(31 32 29 / 0.08);
  --shadow: 0 1px 2px rgb(29 28 24 / 0.03), 0 22px 54px -28px rgb(29 28 24 / 0.24);
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #1a1a18;
    --surface: #232321;
    --panel: #2b2b28;
    --ink: #f2f2f0;
    --ink-2: #cfcec8;
    --muted: #a3a19a;
    --subtle: #7e7c75;
    --accent: #f2f2f0;
    --accent-ink: #141413;
    --success: #6ddc9f;
    --success-bg: #1f3328;
    --danger: #ff9b91;
    --danger-bg: #3a2220;
    --warn: #e7c37a;
    --warn-bg: #352c1a;
    --hairline-strong: rgb(242 242 240 / 0.22);
    --ring: rgb(242 242 240 / 0.1);
    --shadow: 0 1px 2px rgb(0 0 0 / 0.3), 0 24px 60px -28px rgb(0 0 0 / 0.7);
  }
}
* { box-sizing: border-box; }
html, body { min-height: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: Inter, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
h1, p, dl, dd, dt { margin: 0; }
.bind-shell {
  width: 100%;
  max-width: 484px;
  margin: 0 auto;
  padding: 20px 24px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.brand { display: flex; align-items: center; gap: 12px; padding: 0 4px; }
.brand-mark {
  width: 36px;
  height: 36px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 15px;
  font-weight: 600;
  flex-shrink: 0;
}
.brand-name { font-size: 15px; line-height: 20px; font-weight: 600; letter-spacing: -0.01em; }
.brand-sub { font-size: 12px; line-height: 18px; color: var(--muted); }
.card {
  background: var(--surface);
  border-radius: 26px;
  padding: 24px 26px;
  box-shadow: var(--shadow);
}
.card h1 { font-size: 22px; line-height: 30px; font-weight: 600; letter-spacing: -0.03em; }
.lede { margin-top: 8px; font-size: 13px; line-height: 1.65; color: var(--muted); }
.hint {
  margin-top: 14px;
  border-radius: 16px;
  background: var(--warn-bg);
  color: var(--warn);
  padding: 11px 14px;
  font-size: 12.5px;
  line-height: 1.6;
}
.form { margin-top: 18px; display: flex; flex-direction: column; gap: 13px; }
.field { display: flex; flex-direction: column; gap: 7px; }
.label { font-size: 12px; font-weight: 600; color: var(--ink-2); }
.input {
  width: 100%;
  height: 44px;
  border-radius: 14px;
  border: 1px solid transparent;
  background: var(--panel);
  padding: 0 14px;
  font: inherit;
  font-size: 13.5px;
  color: var(--ink);
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}
.input::placeholder { color: var(--subtle); }
.input:hover { border-color: var(--hairline-strong); }
.input:focus { border-color: var(--hairline-strong); background: var(--surface); box-shadow: 0 0 0 3px var(--ring); }
.submit {
  height: 44px;
  margin-top: 4px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.12s ease, opacity 0.15s ease;
}
.submit:hover { opacity: 0.9; }
.submit:active { transform: scale(0.985); }
.footnote { margin-top: 14px; display: flex; align-items: flex-start; gap: 8px; font-size: 11.5px; line-height: 1.55; color: var(--subtle); }
.footnote-dot { width: 6px; height: 6px; margin-top: 5px; border-radius: 999px; background: var(--success); flex-shrink: 0; }
.state { display: flex; flex-direction: column; }
.state-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  font-weight: 600;
  margin-bottom: 16px;
}
.state-icon.ok { background: var(--success-bg); color: var(--success); }
.state-icon.err { background: var(--danger-bg); color: var(--danger); }
.facts { margin-top: 16px; display: flex; flex-direction: column; gap: 10px; }
.fact { border-radius: 16px; background: var(--panel); padding: 12px 14px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.fact dt { font-size: 12px; color: var(--muted); flex-shrink: 0; }
.fact dd { font-size: 13px; font-weight: 600; color: var(--ink); text-align: right; word-break: break-word; }
.note { margin-top: 14px; border-radius: 16px; background: var(--panel); padding: 12px 14px; font-size: 12.5px; line-height: 1.65; color: var(--muted); }
@media (max-width: 420px) {
  .bind-shell { padding: 18px 14px 24px; }
  .card { padding: 22px; border-radius: 24px; }
}
`

function bindBrand(): string {
  return '<header class="brand"><span class="brand-mark" aria-hidden="true">校</span><div><p class="brand-name">校园搭子</p><p class="brand-sub">校园账号绑定</p></div></header>'
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bind/bind.css"><title>${escapeHtml(title)}</title></head>
<body>${body}</body></html>`
}

function renderForm(token: string): string {
  return page(
    '校园搭子 · 校园绑定',
    `<main class="bind-shell" data-marker="bind-page">${bindBrand()}<section class="card">
<h1>登录并绑定校园账号</h1>
<p class="lede">凭据只在本机连接器内使用，不会上传云端，也不会写入日志。</p>
<p class="hint">演示环境提示：学号 ${escapeHtml(DEMO_ACCOUNT)}，密码${escapeHtml(DEMO_PASSWORD_HINT)}，验证码 ${escapeHtml(DEMO_CAPTCHA)}。</p>
<form class="form" method="post" action="/bind/login">
<input type="hidden" name="t" value="${escapeHtml(token)}">
<label class="field"><span class="label">学号 / 账号</span><input class="input" name="username" autocomplete="username" placeholder="请输入学号或账号" required></label>
<label class="field"><span class="label">密码</span><input class="input" name="password" type="password" autocomplete="current-password" placeholder="请输入校园账号密码" required></label>
<label class="field"><span class="label">验证码 / 滑块（如学校要求）</span><input class="input" name="captcha" autocomplete="off" placeholder="按学校登录页提示填写"></label>
<button class="submit" type="submit">登录并绑定</button>
</form>
<p class="footnote"><span class="footnote-dot" aria-hidden="true"></span>仅在本机 127.0.0.1 提交；凭据不写入日志、不上传云端。</p>
</section></main>`
  )
}

function renderSuccess(maskedAccount: string, capabilities: string[]): string {
  const caps = capabilityLabels(capabilities).map(escapeHtml).join('、') || '无'
  return page(
    '绑定成功',
    `<main class="bind-shell" data-marker="bind-success">${bindBrand()}<section class="card state">
<span class="state-icon ok" aria-hidden="true">✓</span>
<h1>绑定成功</h1>
<p class="lede">账号已绑定到本机连接器，可以关闭此页面并回到应用。</p>
<dl class="facts">
<div class="fact"><dt>账号</dt><dd>${escapeHtml(maskedAccount)}</dd></div>
<div class="fact"><dt>可用能力</dt><dd>${caps}</dd></div>
</dl></section></main>`
  )
}

function renderError(message: string): string {
  return page(
    '绑定未完成',
    `<main class="bind-shell" data-marker="bind-error">${bindBrand()}<section class="card state">
<span class="state-icon err" aria-hidden="true">!</span>
<h1>绑定未完成</h1>
<p class="lede">${escapeHtml(message)}</p>
<p class="note">请根据提示处理；如链接已失效，请回到应用重新发起绑定。</p>
</section></main>`
  )
}

function sendHtml(res: ServerResponse, status: number, body: string): void {
  const payload = Buffer.from(body, 'utf8')
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(payload.length),
    'Content-Security-Policy': "default-src 'self'",
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  })
  res.end(payload)
}

function sendBindCss(res: ServerResponse): void {
  const payload = Buffer.from(BIND_CSS, 'utf8')
  res.writeHead(200, {
    'Content-Type': 'text/css; charset=utf-8',
    'Content-Length': String(payload.length),
    'Content-Security-Policy': "default-src 'none'",
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(payload)
}

function authRequired<T>(): AcademicResponse<T> {
  return {
    ok: false,
    error: {
      kind: 'AUTH_REQUIRED',
      message: describeError({ kind: 'AUTH_REQUIRED' }),
      retryable: false
    }
  }
}

export class MockConnector {
  private bound = false
  private maskedAccount?: string
  private subjectRef?: string
  private lastCheckedAt?: string
  private loginPending = false

  constructor(private readonly options: MockConnectorOptions = {}) {}

  private today(): string {
    return this.options.todayProvider?.() ?? isoDateOf(new Date())
  }

  getStatus(capabilities: string[]): ConnectorStatus {
    return {
      bound: this.bound,
      maskedAccount: this.maskedAccount,
      capabilities,
      loginPending: this.loginPending,
      lastCheckedAt: this.lastCheckedAt
    }
  }

  logout(): OkResult {
    this.bound = false
    this.maskedAccount = undefined
    this.subjectRef = undefined
    this.lastCheckedAt = undefined
    return { ok: true }
  }

  private calendarData(target: string): CalendarData {
    const term = EXAMPLE_UNIV.terms.find(
      (item) => item.startDate <= target && target <= item.endDate
    )
    const teachingWeek = computeTeachingWeek(
      EXAMPLE_UNIV.anchorDate,
      EXAMPLE_UNIV.anchorWeek,
      target
    )
    const holiday = EXAMPLE_UNIV.holidays.includes(target)
    let note = EXAMPLE_UNIV.calendarNote
    if (!term) {
      const upcoming = EXAMPLE_UNIV.terms
        .filter((item) => item.startDate > target)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
      if (holiday) note = '假期中'
      else if (upcoming) note = `学期未开始，${upcoming.startDate} 开学`
      else note = '学期已结束'
    } else if (holiday) {
      note = '假期中'
    }
    const weekday = isoWeekdayOf(target)
    return {
      date: target,
      weekday,
      weekdayName: WEEKDAY_NAMES[weekday],
      term: term?.name ?? '',
      teachingWeek,
      calendarNote: note,
      source: 'school_profile'
    }
  }

  calendar(): AcademicResponse<CalendarData> {
    return { ok: true, data: this.calendarData(this.today()) }
  }

  schedule(query: ScheduleQuery = {}): AcademicResponse<ScheduleData> {
    if (!this.bound) return authRequired<ScheduleData>()
    const today = this.today()
    const todayCalendar = this.calendarData(today)
    const todayWeek = todayCalendar.teachingWeek ?? 1
    const todayWeekday = todayCalendar.weekday
    let targetWeek = query.week ?? todayWeek
    let targetWeekday = query.weekday
    if (query.day === 'today') {
      targetWeek = query.week ?? todayWeek
      if (query.weekday === undefined) targetWeekday = todayWeekday
    } else if (query.day === 'tomorrow') {
      const tomorrow = addDays(today, 1)
      const tomorrowCalendar = this.calendarData(tomorrow)
      targetWeek = query.week ?? tomorrowCalendar.teachingWeek ?? 1
      if (query.weekday === undefined) targetWeekday = tomorrowCalendar.weekday
    } else if (query.day === 'this_week') {
      targetWeek = query.week ?? todayWeek
    } else if (query.day === 'next_week') {
      targetWeek = query.week ?? todayWeek + 1
    }
    const courses = EXAMPLE_UNIV.courses
      .filter(
        (course) =>
          (targetWeekday === undefined || course.weekday === targetWeekday) &&
          weekMatches(course.weeks, targetWeek)
      )
      .sort((a, b) => a.weekday - b.weekday || a.periods.localeCompare(b.periods))
      .map((course) => ({ ...course }))
    return {
      ok: true,
      data: {
        term: todayCalendar.term,
        teachingWeek: targetWeek,
        source: 'school_system',
        courses,
        others: []
      }
    }
  }

  grades(_query: GradesQuery = {}): AcademicResponse<GradesData> {
    if (!this.bound) return authRequired<GradesData>()
    const items = EXAMPLE_UNIV.grades.map((item) => ({ ...item }))
    const totalCredit = items.reduce((sum, item) => sum + item.credit, 0)
    const weightedGpa =
      items.length > 0 && totalCredit > 0
        ? Math.round(
            (items.reduce((sum, item) => sum + item.credit * item.gradePoint, 0) / totalCredit) *
              100
          ) / 100
        : undefined
    return {
      ok: true,
      data: {
        term: this.calendarData(this.today()).term,
        weightedGpa,
        items
      }
    }
  }

  exams(_query: GradesQuery = {}): AcademicResponse<ExamsData> {
    if (!this.bound) return authRequired<ExamsData>()
    return {
      ok: true,
      data: {
        term: this.calendarData(this.today()).term,
        items: EXAMPLE_UNIV.exams.map((item) => ({ ...item }))
      }
    }
  }

  /** P1-H：mock 模式的只读诊断报告（不访问网络，结构与真实连接器一致）。 */
  diagnoseAdapter(): AdapterDiagnosisResult {
    return {
      ok: true,
      report: {
        overall: 'pass',
        checks: [
          {
            id: 'profile',
            label: 'profile 配置',
            status: 'pass',
            message: 'mock 模式：已加载示例学校适配器配置'
          },
          {
            id: 'profile_fields',
            label: '配置项完整性',
            status: 'pass',
            message: 'mock 模式：路径 3 项与字段映射均已配置'
          },
          {
            id: 'auth_page',
            label: '认证入口页面',
            status: 'pass',
            message: 'mock 模式：已检测到账号密码登录表单'
          },
          {
            id: 'academic_schedule',
            label: '课表页面',
            status: 'pass',
            message: 'mock 模式：页面可访问（未登录仅检查可达，内容结构需绑定后验证）'
          },
          {
            id: 'academic_grades',
            label: '成绩页面',
            status: 'pass',
            message: 'mock 模式：页面可访问（未登录仅检查可达，内容结构需绑定后验证）'
          },
          {
            id: 'academic_exams',
            label: '考试页面',
            status: 'pass',
            message: 'mock 模式：页面可访问（未登录仅检查可达，内容结构需绑定后验证）'
          },
          {
            id: 'calendar',
            label: '学期校历',
            status: 'pass',
            message: 'mock 模式：已配置学期校历（示例学期）'
          },
          {
            id: 'security',
            label: '只读与登录保护',
            status: 'pass',
            message: 'mock 模式：只读查询与登录失败即停保护已开启'
          }
        ]
      }
    }
  }

  async bind(options: { switchAccount?: boolean } = {}): Promise<ConnectorBindResult> {
    if (this.bound && !options.switchAccount && this.maskedAccount) {
      return { ok: true, maskedAccount: this.maskedAccount, subjectRef: this.subjectRef }
    }
    const timeoutMs = this.options.bindTimeoutMs ?? 85_000
    return new Promise<ConnectorBindResult>((resolve) => {
      let settled = false
      let timer: NodeJS.Timeout | undefined
      let server: Server
      let closeWindow: (() => void) | undefined

      const finish = (result: ConnectorBindResult, closeDelayMs = 0): void => {
        if (settled) return
        settled = true
        this.loginPending = false
        if (timer) clearTimeout(timer)
        const closeServer = (): void => {
          try {
            server.close()
          } catch {
            // 已关闭时忽略
          }
        }
        if (closeDelayMs > 0) setTimeout(closeServer, closeDelayMs)
        else closeServer()
        if (closeWindow) {
          try {
            closeWindow()
          } catch {
            // 窗口可能已关闭
          }
        }
        resolve(result)
      }

      timer = setTimeout(() => {
        finish({
          ok: false,
          error: {
            kind: 'AUTH_REQUIRED',
            message: '等待用户在本机登录页完成认证超时，请重新发起绑定',
            retryable: false
          }
        })
      }, timeoutMs)

      const token = randomBytes(24).toString('base64url')
      let origin = ''
      let tokenInvalidated = false

      server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', origin || 'http://127.0.0.1')
        if (req.method === 'GET' && url.pathname === '/bind/bind.css') {
          sendBindCss(res)
          return
        }
        if (req.method === 'GET' && url.pathname === '/bind') {
          const provided = url.searchParams.get('t') ?? ''
          if (tokenInvalidated || !equalTokens(provided, token)) {
            sendHtml(res, 403, renderError('绑定链接无效或已过期，请回到应用重新发起绑定。'))
            return
          }
          sendHtml(res, 200, renderForm(token))
          return
        }
        if (req.method === 'POST' && url.pathname === '/bind/login') {
          const originHeader = req.headers.origin
          if (originHeader && originHeader !== origin) {
            sendHtml(res, 403, renderError('请求来源不被允许。'))
            return
          }
          let body = ''
          req.setEncoding('utf8')
          req.on('data', (chunk: string) => {
            body += chunk
            if (body.length > 8192) req.destroy()
          })
          req.on('end', () => {
            if (tokenInvalidated) {
              sendHtml(res, 403, renderError('绑定链接已失效，请回到应用重新发起绑定。'))
              return
            }
            const form = new URLSearchParams(body)
            if (!equalTokens(form.get('t') ?? '', token)) {
              sendHtml(res, 403, renderError('绑定链接无效，请回到应用重新发起绑定。'))
              return
            }
            const username = (form.get('username') ?? '').trim()
            const password = form.get('password') ?? ''
            const captcha = (form.get('captcha') ?? '').trim()
            if (!username || !password) {
              sendHtml(res, 400, renderError('请填写学号和密码。'))
              return
            }
            if (!captcha) {
              sendHtml(res, 200, renderError('需要完成验证码/滑块，请填写验证码后重试。'))
              return
            }
            if (captcha !== DEMO_CAPTCHA) {
              sendHtml(res, 200, renderError('验证码不正确（演示环境验证码为 7+3），请重试。'))
              return
            }
            if (password === 'wrong-password') {
              tokenInvalidated = true
              sendHtml(res, 200, renderError('学号或密码错误。为保护账号，请回到应用重新发起绑定。'))
              finish({
                ok: false,
                error: {
                  kind: 'AUTH_FAILED',
                  message: '学号或密码错误，请在本机登录页重试',
                  retryable: false
                }
              }, 150)
              return
            }
            const masked = maskAccount(username)
            this.bound = true
            this.maskedAccount = masked
            this.subjectRef = `subj_${randomBytes(18).toString('base64url')}`
            this.lastCheckedAt = new Date().toISOString()
            sendHtml(res, 200, renderSuccess(masked, EXAMPLE_UNIV.capabilities))
            finish({ ok: true, maskedAccount: masked, subjectRef: this.subjectRef }, 150)
          })
          return
        }
        sendHtml(res, 404, renderError('页面不存在。'))
      })

      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as AddressInfo).port
        origin = `http://127.0.0.1:${port}`
        this.loginPending = true
        const bindUrl = `${origin}/bind?t=${token}`
        if (this.options.openBindWindow) {
          const result = this.options.openBindWindow(bindUrl)
          if (typeof result === 'function') closeWindow = result
        }
      })
    })
  }
}
