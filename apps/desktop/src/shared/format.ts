/** 脱敏与日期/周次通用工具（主进程与测试共用）。 */

export const WEEKDAY_NAMES: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日'
}

export function maskAccount(account: string): string {
  const text = account.trim()
  if (text.length >= 6) return `${text.slice(0, 2)}****${text.slice(-2)}`
  if (text.length >= 3) return `${text[0]}***${text[text.length - 1]}`
  return '***'
}

export function maskEmail(email: string): string {
  const normalized = email.trim().toLowerCase()
  const at = normalized.indexOf('@')
  if (at <= 0) return '***'
  const local = normalized.slice(0, at)
  const domain = normalized.slice(at + 1)
  return `${local[0] ?? '*'}***@${domain}`
}

export function isoDateOf(date: Date): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseIsoDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1))
}

export function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso).getTime()
  const to = parseIsoDate(toIso).getTime()
  return Math.floor((to - from) / 86_400_000)
}

export function isoWeekdayOf(value: string): number {
  const day = parseIsoDate(value).getUTCDay()
  return day === 0 ? 7 : day
}

export function addDays(value: string, days: number): string {
  const base = parseIsoDate(value)
  base.setUTCDate(base.getUTCDate() + days)
  const year = base.getUTCFullYear()
  const month = `${base.getUTCMonth() + 1}`.padStart(2, '0')
  const day = `${base.getUTCDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function computeTeachingWeek(anchorDate: string, anchorWeek: number, targetIso: string): number {
  const raw = anchorWeek + Math.floor(daysBetween(anchorDate, targetIso) / 7)
  return Math.max(1, Math.min(30, raw))
}
