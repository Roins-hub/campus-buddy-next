/** 手工导入课表的本地存储（按学校分文件）与查询。 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
  OkResult,
  ScheduleData,
  ScheduleQuery,
  TimetableImportRequest,
  TimetableImportResult
} from '../../shared/ipc-types'
import {
  buildScheduleFromImported,
  parseCsv,
  parseIcs,
  type ImportedTimetable
} from './parser'

export interface TimetableDefaults {
  anchorDate: string
  anchorWeek: number
  term: string
  todayProvider: () => string
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/

export class TimetableService {
  constructor(
    private readonly directory: string,
    private readonly defaults: TimetableDefaults
  ) {}

  private filePath(schoolSlug: string): string {
    if (!SLUG_RE.test(schoolSlug)) throw new Error('invalid school slug')
    return join(this.directory, `${schoolSlug}.json`)
  }

  get(schoolSlug: string): ImportedTimetable | null {
    try {
      const path = this.filePath(schoolSlug)
      if (!existsSync(path)) return null
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ImportedTimetable>
      if (!Array.isArray(parsed.courses) || typeof parsed.anchorDate !== 'string') return null
      return parsed as ImportedTimetable
    } catch {
      return null
    }
  }

  has(schoolSlug: string): boolean {
    const timetable = this.get(schoolSlug)
    return Boolean(timetable && timetable.courses.length > 0)
  }

  import(schoolSlug: string, request: TimetableImportRequest): TimetableImportResult {
    const anchorDate = request.termStartDate ?? this.defaults.anchorDate
    const anchorWeek = request.termStartDate ? 1 : this.defaults.anchorWeek
    const parsed =
      request.format === 'ics'
        ? parseIcs(request.content, { anchorDate, anchorWeek })
        : parseCsv(request.content)
    const timetable: ImportedTimetable = {
      schoolSlug,
      termStartDate: request.termStartDate,
      anchorDate,
      anchorWeek,
      importedAt: new Date().toISOString(),
      courses: parsed.courses
    }
    mkdirSync(this.directory, { recursive: true })
    writeFileSync(this.filePath(schoolSlug), `${JSON.stringify(timetable, null, 2)}\n`, 'utf8')
    return {
      ok: true,
      imported: parsed.courses.length,
      skipped: parsed.skipped,
      warnings: parsed.warnings
    }
  }

  clear(schoolSlug: string): OkResult {
    const path = this.filePath(schoolSlug)
    if (existsSync(path)) rmSync(path, { force: true })
    return { ok: true }
  }

  scheduleFromImport(schoolSlug: string, query: ScheduleQuery): ScheduleData | null {
    const timetable = this.get(schoolSlug)
    if (!timetable || timetable.courses.length === 0) return null
    return buildScheduleFromImported(timetable, query, {
      today: this.defaults.todayProvider(),
      term: this.defaults.term
    })
  }
}
