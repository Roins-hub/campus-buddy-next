import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { ImportedTimetable } from '../src/main/timetable/parser'
import {
  buildScheduleFromImported,
  parseCsv,
  parseIcs,
  weekMatches
} from '../src/main/timetable/parser'
import { TimetableService } from '../src/main/timetable/service'

const ANCHOR = { anchorDate: '2026-09-07', anchorWeek: 1 }

describe('周次过滤', () => {
  it('支持范围、枚举与单双周', () => {
    expect(weekMatches('1-16', 1)).toBe(true)
    expect(weekMatches('1-8,10-16', 9)).toBe(false)
    expect(weekMatches('1-8,10-16', 10)).toBe(true)
    expect(weekMatches('1-16单', 15)).toBe(true)
    expect(weekMatches('1-16单', 16)).toBe(false)
    expect(weekMatches('1-16双', 16)).toBe(true)
    expect(weekMatches('1-16双', 15)).toBe(false)
  })
})

describe('CSV 导入解析', () => {
  it('按中文表头解析并跳过非法行', () => {
    const csv = [
      '课程,星期,节次,周次,地点,教师',
      '数据结构,周四,5-6,1-16,C305,王老师',
      '体育,4,7-8,1-16单,体育馆,赵老师',
      '非法行,周八,1-2,1-16,,"'
    ].join('\n')
    const result = parseCsv(csv)
    expect(result.courses).toHaveLength(2)
    expect(result.skipped).toBe(1)
    expect(result.warnings).toHaveLength(1)
    expect(result.courses[0]).toMatchObject({
      name: '数据结构',
      weekday: 4,
      periods: '5-6',
      weeks: '1-16',
      location: 'C305',
      teacher: '王老师'
    })
  })
})

describe('ICS 导入解析', () => {
  it('按校历锚点换算教学周与星期', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:高等数学',
      'LOCATION:A101',
      'DTSTART:20261214T080000',
      'DTEND:20261214T094000',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:课程设计',
      'DTSTART:20270501T080000',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n')
    const result = parseIcs(ics, ANCHOR)
    expect(result.courses).toHaveLength(1)
    expect(result.skipped).toBe(1)
    expect(result.courses[0]).toMatchObject({
      name: '高等数学',
      weekday: 1,
      periods: '08:00-09:40',
      weeks: '15',
      location: 'A101'
    })
  })
})

describe('从导入课表生成课表查询结果', () => {
  const timetable: ImportedTimetable = {
    schoolSlug: 'example-univ',
    anchorDate: '2026-09-07',
    anchorWeek: 1,
    importedAt: '2026-12-17T00:00:00.000Z',
    courses: [
      { name: '数据结构', weekday: 4, periods: '5-6', weeks: '1-16', location: 'C305' },
      { name: '体育', weekday: 4, periods: '7-8', weeks: '1-16单', location: '体育馆' },
      { name: '大学英语', weekday: 2, periods: '3-4', weeks: '1-16双', location: 'B203' }
    ]
  }

  it('按今天/明天/本周/下周过滤并标注 manual_import', () => {
    const today = buildScheduleFromImported(
      timetable,
      { day: 'today' },
      { today: '2026-12-17', term: '2026-2027 学年第一学期' }
    )
    expect(today.source).toBe('manual_import')
    expect(today.teachingWeek).toBe(15)
    expect(today.courses.map((course) => course.name)).toEqual(['数据结构', '体育'])

    const tomorrow = buildScheduleFromImported(
      timetable,
      { day: 'tomorrow' },
      { today: '2026-12-17', term: 't' }
    )
    expect(tomorrow.courses).toEqual([])

    const nextWeek = buildScheduleFromImported(
      timetable,
      { day: 'next_week' },
      { today: '2026-12-17', term: 't' }
    )
    expect(nextWeek.teachingWeek).toBe(16)
    expect(nextWeek.courses.map((course) => course.name)).toContain('大学英语')
    expect(nextWeek.courses.map((course) => course.name)).not.toContain('体育')
  })
})

describe('TimetableService 按学校隔离存储', () => {
  it('导入、查询与清空；不同学校互不影响', () => {
    const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-tt-'))
    try {
      const service = new TimetableService(dir, {
        anchorDate: '2026-09-07',
        anchorWeek: 1,
        term: '2026-2027 学年第一学期',
        todayProvider: () => '2026-12-17'
      })
      const imported = service.import('example-univ', {
        format: 'csv',
        content: '课程,星期,节次,周次,地点,教师\n数据结构,4,5-6,1-16,C305,王老师'
      })
      expect(imported).toMatchObject({ ok: true, imported: 1, skipped: 0 })
      expect(service.has('example-univ')).toBe(true)
      expect(service.has('other-univ')).toBe(false)
      const schedule = service.scheduleFromImport('example-univ', { day: 'today' })
      expect(schedule?.courses.map((course) => course.name)).toEqual(['数据结构'])
      expect(service.scheduleFromImport('other-univ', { day: 'today' })).toBeNull()
      service.clear('example-univ')
      expect(service.has('example-univ')).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
