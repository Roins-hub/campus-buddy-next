/** 手工导入课表解析（ICS / CSV）与周次过滤（对应 F-ACADEMIC-05 / ADR-0007）。 */

import { addDays, computeTeachingWeek, daysBetween, isoWeekdayOf } from '../../shared/format'
import type { CourseItem, ScheduleData, ScheduleQuery } from '../../shared/ipc-types'

export interface ParseResult {
  courses: CourseItem[]
  skipped: number
  warnings: string[]
}

export interface ImportAnchor {
  anchorDate: string
  anchorWeek: number
}

export interface ImportedTimetable {
  schoolSlug: string
  termStartDate?: string
  anchorDate: string
  anchorWeek: number
  importedAt: string
  courses: CourseItem[]
}

/** 解析周次表达式：`1-16`、`1-8,10-16`、`1-16单`、`2-16双`。 */
export function weekMatches(weeks: string, week: number): boolean {
  const cleaned = weeks
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
  for (const rawPart of cleaned.split(/[,，;；]+/)) {
    if (!rawPart) continue
    let part = rawPart.replace(/[()]/g, '')
    let parity: 'odd' | 'even' | null = null
    if (part.endsWith('单周')) {
      parity = 'odd'
      part = part.slice(0, -2)
    } else if (part.endsWith('双周')) {
      parity = 'even'
      part = part.slice(0, -2)
    } else if (part.endsWith('单')) {
      parity = 'odd'
      part = part.slice(0, -1)
    } else if (part.endsWith('双')) {
      parity = 'even'
      part = part.slice(0, -1)
    }
    const match = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!match) continue
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (week < start || week > end) continue
    if (parity === 'odd' && week % 2 === 0) continue
    if (parity === 'even' && week % 2 === 1) continue
    return true
  }
  return false
}

function weekOfDate(dateIso: string, anchor: ImportAnchor): number | null {
  const raw = anchor.anchorWeek + Math.floor(daysBetween(anchor.anchorDate, dateIso) / 7)
  if (raw < 1 || raw > 30) return null
  return raw
}

function parseIcsDate(value: string): { dateIso: string; time?: string } | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/.exec(value.trim())
  if (!match) return null
  const [, year, month, day, hour, minute] = match
  return {
    dateIso: `${year}-${month}-${day}`,
    time: hour && minute ? `${hour}:${minute}` : undefined
  }
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').trim()
}

/** 解析 ICS：将每个 VEVENT 按校历锚点换算为教学周与星期（单个事件一个课表条目）。 */
export function parseIcs(content: string, anchor: ImportAnchor): ParseResult {
  const unfolded = content.replace(/\r?\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)
  const events: Array<Record<string, string>> = []
  let current: Record<string, string> | null = null
  for (const line of lines) {
    if (line.trim() === 'BEGIN:VEVENT') {
      current = {}
      continue
    }
    if (line.trim() === 'END:VEVENT') {
      if (current) events.push(current)
      current = null
      continue
    }
    if (!current) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const prop = line.slice(0, colon).split(';')[0].trim().toUpperCase()
    const value = line.slice(colon + 1).trim()
    if (prop === 'SUMMARY' || prop === 'LOCATION' || prop === 'DESCRIPTION' || prop === 'DTSTART' || prop === 'DTEND') {
      current[prop] = value
    }
  }

  const courses: CourseItem[] = []
  const warnings: string[] = []
  let skipped = 0
  events.forEach((event, index) => {
    const name = unescapeIcsText(event.SUMMARY ?? '')
    const start = parseIcsDate(event.DTSTART ?? '')
    if (!name || !start) {
      skipped += 1
      warnings.push(`第 ${index + 1} 个日程缺少课程名或开始时间，已跳过`)
      return
    }
    const end = parseIcsDate(event.DTEND ?? '')
    const week = weekOfDate(start.dateIso, anchor)
    if (week === null) {
      skipped += 1
      warnings.push(`「${name}」不在本学期教学周范围内，已跳过`)
      return
    }
    const periods = start.time ? (end?.time ? `${start.time}-${end.time}` : start.time) : ''
    courses.push({
      name,
      teacher: '',
      weekday: isoWeekdayOf(start.dateIso),
      periods,
      weeks: String(week),
      location: unescapeIcsText(event.LOCATION ?? '')
    })
  })
  return { courses, skipped, warnings }
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        current += char
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      cells.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current.trim())
  return cells
}

const HEADER_ALIASES: Record<keyof CsvColumns, string[]> = {
  name: ['课程', '课程名', '课程名称', 'name', 'course', 'title'],
  weekday: ['星期', '周几', 'weekday', 'day'],
  periods: ['节次', '时间', 'periods', 'time'],
  weeks: ['周次', 'weeks', 'week'],
  location: ['地点', '教室', 'location', 'classroom', 'room'],
  teacher: ['教师', '老师', 'teacher']
}

interface CsvColumns {
  name: number
  weekday: number
  periods: number
  weeks: number
  location: number
  teacher: number
}

function detectColumns(header: string[]): CsvColumns | null {
  const normalized = header.map((cell) => cell.trim().toLowerCase())
  const columns: Partial<CsvColumns> = {}
  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[keyof CsvColumns, string[]]>) {
    const index = normalized.findIndex((cell) => aliases.includes(cell))
    if (index >= 0) columns[field] = index
  }
  if (columns.name === undefined || columns.weekday === undefined) return null
  return {
    name: columns.name,
    weekday: columns.weekday,
    periods: columns.periods ?? -1,
    weeks: columns.weeks ?? -1,
    location: columns.location ?? -1,
    teacher: columns.teacher ?? -1
  }
}

const WEEKDAY_TEXT: Record<string, number> = {
  周一: 1,
  星期一: 1,
  周二: 2,
  星期二: 2,
  周三: 3,
  星期三: 3,
  周四: 4,
  星期四: 4,
  周五: 5,
  星期五: 5,
  周六: 6,
  星期六: 6,
  周日: 7,
  星期日: 7,
  周天: 7,
  星期天: 7
}

function parseWeekdayCell(value: string): number | null {
  const text = value.trim()
  if (/^[1-7]$/.test(text)) return Number(text)
  return WEEKDAY_TEXT[text] ?? null
}

/** 解析 CSV：支持中文/英文表头（课程/星期/节次/周次/地点/教师），无表头时按该顺序读取。 */
export function parseCsv(content: string): ParseResult {
  const rawLines = content.split(/\r?\n/).filter((line) => line.trim().length > 0)
  if (rawLines.length === 0) return { courses: [], skipped: 0, warnings: [] }
  const delimiter = rawLines[0].includes('\t') ? '\t' : ','
  const firstRow = splitCsvLine(rawLines[0], delimiter)
  const headerColumns = detectColumns(firstRow)
  const columns: CsvColumns =
    headerColumns ?? {
      name: 0,
      weekday: 1,
      periods: 2,
      weeks: 3,
      location: 4,
      teacher: 5
    }
  const dataRows = headerColumns ? rawLines.slice(1) : rawLines
  const courses: CourseItem[] = []
  const warnings: string[] = []
  let skipped = 0
  dataRows.forEach((line, index) => {
    const cells = splitCsvLine(line, delimiter)
    const rowNumber = headerColumns ? index + 2 : index + 1
    const pick = (column: number): string => (column >= 0 ? (cells[column] ?? '').trim() : '')
    const name = pick(columns.name)
    const weekday = parseWeekdayCell(pick(columns.weekday))
    const weeks = pick(columns.weeks)
    if (!name || weekday === null || !weeks) {
      skipped += 1
      warnings.push(`第 ${rowNumber} 行缺少课程名/有效星期/周次，已跳过`)
      return
    }
    courses.push({
      name,
      teacher: pick(columns.teacher),
      weekday,
      periods: pick(columns.periods),
      weeks,
      location: pick(columns.location)
    })
  })
  return { courses, skipped, warnings }
}

export function buildScheduleFromImported(
  timetable: ImportedTimetable,
  query: ScheduleQuery,
  context: { today: string; term: string }
): ScheduleData {
  const today = context.today
  const todayWeek = computeTeachingWeek(timetable.anchorDate, timetable.anchorWeek, today)
  const todayWeekday = isoWeekdayOf(today)
  let targetWeek = query.week ?? todayWeek
  let targetWeekday = query.weekday
  if (query.day === 'today') {
    targetWeek = query.week ?? todayWeek
    if (query.weekday === undefined) targetWeekday = todayWeekday
  } else if (query.day === 'tomorrow') {
    const tomorrow = addDays(today, 1)
    targetWeek = query.week ?? computeTeachingWeek(timetable.anchorDate, timetable.anchorWeek, tomorrow)
    if (query.weekday === undefined) targetWeekday = isoWeekdayOf(tomorrow)
  } else if (query.day === 'this_week') {
    targetWeek = query.week ?? todayWeek
  } else if (query.day === 'next_week') {
    targetWeek = query.week ?? todayWeek + 1
  }
  const courses = timetable.courses
    .filter(
      (course) =>
        (targetWeekday === undefined || course.weekday === targetWeekday) &&
        weekMatches(course.weeks, targetWeek)
    )
    .sort((a, b) => a.weekday - b.weekday || a.periods.localeCompare(b.periods))
  return {
    term: context.term,
    teachingWeek: targetWeek,
    source: 'manual_import',
    courses,
    others: []
  }
}
