/** 控制面校历配置 → 桌面端今天卡片/课表周次（P1-E1，10-A2；纯函数便于测试）。 */

import { addDays, computeTeachingWeek, isoWeekdayOf, WEEKDAY_NAMES } from '../shared/format'
import type {
  CalendarData,
  ScheduleData,
  ScheduleQuery,
  SchoolCalendarConfig,
  SchoolTerm
} from '../shared/ipc-types'

export function termForDate(
  calendar: SchoolCalendarConfig,
  date: string
): SchoolTerm | undefined {
  return calendar.terms.find((term) => term.startDate <= date && date <= term.endDate)
}

export function teachingWeekFor(term: SchoolTerm, date: string): number {
  return computeTeachingWeek(term.firstWeekMonday, 1, date)
}

/** 按校历计算某天的今天卡片数据：假期显示「假期中」，未开学显示「学期未开始，X 开学」。 */
export function computeCalendarData(calendar: SchoolCalendarConfig, date: string): CalendarData {
  const term = termForDate(calendar, date)
  const weekday = isoWeekdayOf(date)
  const holiday = calendar.holidays.includes(date)
  let note = calendar.calendarNote
  let teachingWeek: number | undefined
  if (!term) {
    const upcoming = calendar.terms
      .filter((item) => item.startDate > date)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
    if (holiday) note = '假期中'
    else if (upcoming) note = `学期未开始，${upcoming.startDate} 开学`
    else if (calendar.terms.length > 0) note = '学期已结束'
  } else {
    teachingWeek = teachingWeekFor(term, date)
    if (holiday) note = '假期中'
  }
  const data: CalendarData = {
    date,
    weekday,
    weekdayName: WEEKDAY_NAMES[weekday],
    term: term?.name ?? '',
    calendarNote: note,
    source: 'school_profile'
  }
  if (teachingWeek !== undefined) data.teachingWeek = teachingWeek
  return data
}

export interface ScheduleOverride {
  term: string
  week: number
}

/**
 * 控制面校历对课表查询的覆盖：当前日期在学期内时返回应传给连接器的 week 与应覆盖的学期名；
 * 不在学期内返回 undefined（由连接器按自身校历处理）。
 */
export function scheduleWeekOverride(
  calendar: SchoolCalendarConfig,
  query: ScheduleQuery,
  today: string
): ScheduleOverride | undefined {
  const todayTerm = termForDate(calendar, today)
  if (!todayTerm) return undefined
  const todayWeek = teachingWeekFor(todayTerm, today)
  let week = query.week ?? todayWeek
  if (query.week === undefined) {
    if (query.day === 'tomorrow') {
      const tomorrow = addDays(today, 1)
      const tomorrowTerm = termForDate(calendar, tomorrow)
      week = tomorrowTerm ? teachingWeekFor(tomorrowTerm, tomorrow) : todayWeek
    } else if (query.day === 'next_week') {
      week = todayWeek + 1
    }
  }
  return { term: todayTerm.name, week }
}

export function applyCalendarToSchedule(
  data: ScheduleData,
  override: ScheduleOverride
): ScheduleData {
  return { ...data, term: override.term, teachingWeek: override.week }
}
