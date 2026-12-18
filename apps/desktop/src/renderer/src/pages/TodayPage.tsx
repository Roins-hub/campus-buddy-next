import { useEffect, useState, type JSX } from 'react'

import { describeError } from '../../../shared/errors'
import { WEEKDAY_NAMES } from '../../../shared/format'
import type {
  CalendarData,
  ConnectorStatus,
  ScheduleData,
  SchoolItem,
  WireError
} from '../../../shared/ipc-types'
import { Badge, btnSecondary, Card, EmptyState, ErrorNotice, PageHeading } from '../ui'
import { BindingCard } from './BindingCard'

interface TodayPageProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  bindBusy: boolean
  reloadToken: number
  onBind: (switchAccount?: boolean) => void
  onLogoutBind: () => void
}

export function TodayPage({
  school,
  connector,
  bindBusy,
  reloadToken,
  onBind,
  onLogoutBind
}: TodayPageProps): JSX.Element {
  const api = window.campusBuddy
  const [calendar, setCalendar] = useState<CalendarData | null>(null)
  const [calendarError, setCalendarError] = useState<WireError | null>(null)
  const [schedule, setSchedule] = useState<ScheduleData | null>(null)
  const [scheduleError, setScheduleError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(true)

  const load = async (): Promise<void> => {
    setLoading(true)
    setCalendarError(null)
    setScheduleError(null)
    try {
      const [calendarRes, scheduleRes] = await Promise.all([
        api.academic.calendar(),
        api.academic.schedule({ day: 'today' })
      ])
      if (calendarRes.ok && calendarRes.data) {
        setCalendar(calendarRes.data)
      } else {
        setCalendar(null)
        setCalendarError(calendarRes.error ?? null)
      }
      if (scheduleRes.ok && scheduleRes.data) {
        setSchedule(scheduleRes.data)
      } else {
        setSchedule(null)
        setScheduleError(
          scheduleRes.error ?? { kind: 'INTERNAL', message: '课表加载失败', retryable: true }
        )
      }
    } catch {
      setCalendarError({ kind: 'INTERNAL', message: '内容加载失败', retryable: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [connector?.bound, reloadToken])

  const unboundGuide = scheduleError?.kind === 'AUTH_REQUIRED'

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="今天"
        description={`${school.name} · ${school.campuses.map((campus) => campus.name).join(' / ') || '主校区'}`}
      />

      <Card className="bg-gradient-to-br from-emerald-500/10 via-transparent to-transparent">
        {calendar ? (
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs tracking-wider text-emerald-300 uppercase">
                {calendar.term || '当前不在学期内'}
              </p>
              <p className="mt-1 text-3xl font-semibold text-slate-50">{calendar.date}</p>
              <p className="mt-1 text-sm text-slate-300">
                {calendar.weekdayName ?? WEEKDAY_NAMES[calendar.weekday]}
                {typeof calendar.teachingWeek === 'number'
                  ? ` · 第 ${calendar.teachingWeek} 教学周`
                  : ''}
              </p>
            </div>
            <div className="flex max-w-md flex-col items-end gap-2">
              <p className="text-xs leading-relaxed text-slate-400">{calendar.calendarNote}</p>
              <button
                type="button"
                className={btnSecondary}
                disabled={loading}
                onClick={() => void load()}
              >
                {loading ? '刷新中…' : '刷新校历'}
              </button>
            </div>
          </div>
        ) : calendarError ? (
          <div className="flex items-center gap-3">
            <ErrorNotice error={calendarError} />
            <button type="button" className={btnSecondary} onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-400">正在加载校历…</p>
        )}
      </Card>

      {!connector?.bound ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200">今日课程</h3>
          {schedule?.source === 'manual_import' ? <Badge tone="amber">来自手工导入</Badge> : null}
        </div>

        {loading && !schedule ? <p className="text-sm text-slate-400">正在加载课表…</p> : null}

        {schedule ? (
          schedule.courses.length === 0 ? (
            <EmptyState text="今天没有课" />
          ) : (
            <div className="ds-stagger flex flex-col gap-3">
              {schedule.courses.map((course, index) => (
                <Card key={`${course.name}-${course.periods}-${index}`} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-base font-medium text-slate-100">{course.name}</p>
                      <p className="mt-1 text-sm text-slate-400">
                        {course.periods || '时间未填写'}
                        {course.location ? ` · ${course.location}` : ''}
                        {course.teacher ? ` · ${course.teacher}` : ''}
                      </p>
                    </div>
                    <Badge>
                      {WEEKDAY_NAMES[course.weekday] ?? `周${course.weekday}`} · {course.weeks}
                    </Badge>
                  </div>
                </Card>
              ))}
            </div>
          )
        ) : unboundGuide ? (
          <p className="text-sm text-slate-400">
            尚未绑定校园账号。绑定后自动显示今日课表，或在「导入」中手工导入 ICS/CSV 课表。
          </p>
        ) : scheduleError ? (
          <div className="flex items-center gap-3">
            <ErrorNotice error={scheduleError} />
            <button type="button" className={btnSecondary} onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-400">{describeError(null)}</p>
        )}
      </div>
    </div>
  )
}
