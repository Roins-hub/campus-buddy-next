import { describe, expect, it } from 'vitest'

import {
  applyCalendarToSchedule,
  computeCalendarData,
  scheduleWeekOverride,
  termForDate
} from '../src/main/calendar'
import type { SchoolCalendarConfig } from '../src/shared/ipc-types'

const CALENDAR: SchoolCalendarConfig = {
  schoolId: '11111111-1111-4111-8111-111111111111',
  calendarNote: '校历以学校官网公布为准；节假日仅用于课表推算。',
  terms: [
    {
      name: '2026-2027 学年第一学期',
      startDate: '2026-09-07',
      endDate: '2027-01-15',
      firstWeekMonday: '2026-09-07'
    },
    {
      name: '2026-2027 学年第二学期',
      startDate: '2027-03-01',
      endDate: '2027-07-09',
      firstWeekMonday: '2027-03-01'
    }
  ],
  holidays: ['2026-10-01', '2026-10-02', '2026-10-03'],
  updatedAt: '2026-12-17T00:00:00+00:00',
  updatedBy: 'admin'
}

describe('控制面校历计算（10-A2）', () => {
  it('学期内按第 1 周周一计算教学周与今天卡片', () => {
    expect(termForDate(CALENDAR, '2026-12-17')?.name).toBe('2026-2027 学年第一学期')
    const data = computeCalendarData(CALENDAR, '2026-12-17')
    expect(data).toEqual({
      date: '2026-12-17',
      weekday: 4,
      weekdayName: '周四',
      term: '2026-2027 学年第一学期',
      teachingWeek: 15,
      calendarNote: '校历以学校官网公布为准；节假日仅用于课表推算。',
      source: 'school_profile'
    })

    // 第二学期从自己的第 1 周周一起算
    const second = computeCalendarData(CALENDAR, '2027-03-08')
    expect(second.term).toBe('2026-2027 学年第二学期')
    expect(second.teachingWeek).toBe(2)
    expect(second.weekday).toBe(1)
  })

  it('假期显示「假期中」，未开学/已结束给出提示', () => {
    const holiday = computeCalendarData(CALENDAR, '2026-10-01')
    expect(holiday.term).toBe('2026-2027 学年第一学期')
    expect(holiday.calendarNote).toBe('假期中')
    expect(holiday.teachingWeek).toBe(4)

    const before = computeCalendarData(CALENDAR, '2026-08-01')
    expect(before.term).toBe('')
    expect(before.teachingWeek).toBeUndefined()
    expect(before.calendarNote).toBe('学期未开始，2026-09-07 开学')

    const after = computeCalendarData(CALENDAR, '2027-08-01')
    expect(after.term).toBe('')
    expect(after.teachingWeek).toBeUndefined()
    expect(after.calendarNote).toBe('学期已结束')

    // 假期优先于「未开学」提示
    const holidayOutsideTerm = computeCalendarData(
      { ...CALENDAR, holidays: ['2026-08-02'] },
      '2026-08-02'
    )
    expect(holidayOutsideTerm.calendarNote).toBe('假期中')
  })

  it('课表查询按控制面校历覆盖周次与学期', () => {
    const today = '2026-12-17'
    expect(scheduleWeekOverride(CALENDAR, { day: 'today' }, today)).toEqual({
      term: '2026-2027 学年第一学期',
      week: 15
    })
    expect(scheduleWeekOverride(CALENDAR, { day: 'this_week' }, today)).toEqual({
      term: '2026-2027 学年第一学期',
      week: 15
    })
    expect(scheduleWeekOverride(CALENDAR, { day: 'next_week' }, today)).toEqual({
      term: '2026-2027 学年第一学期',
      week: 16
    })
    // 显式指定周次优先
    expect(scheduleWeekOverride(CALENDAR, { day: 'today', week: 12 }, today)).toEqual({
      term: '2026-2027 学年第一学期',
      week: 12
    })
    // tomorrow 跨周（2026-12-20 周日的明天是第 16 周周一）
    expect(scheduleWeekOverride(CALENDAR, { day: 'tomorrow' }, '2026-12-20')).toEqual({
      term: '2026-2027 学年第一学期',
      week: 16
    })
    // 不在学期内不覆盖
    expect(scheduleWeekOverride(CALENDAR, { day: 'today' }, '2026-08-01')).toBeUndefined()

    const applied = applyCalendarToSchedule(
      {
        term: '连接器学期',
        teachingWeek: 3,
        source: 'school_system',
        courses: [{ name: '高等数学', weekday: 1, periods: '1-2', weeks: '1-16' }]
      },
      { term: '2026-2027 学年第一学期', week: 15 }
    )
    expect(applied.term).toBe('2026-2027 学年第一学期')
    expect(applied.teachingWeek).toBe(15)
    expect(applied.courses).toHaveLength(1)
    expect(applied.source).toBe('school_system')
  })
})
