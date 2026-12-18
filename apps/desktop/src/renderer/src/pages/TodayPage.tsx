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
import { NavIcon, type NavIconName } from '../components/Icons'
import { Badge, btnSecondary, Card, EmptyState, ErrorNotice, PageHeading } from '../ui'
import { BindingCard } from './BindingCard'

type TodayDestination = 'schedule' | 'grades' | 'exams' | 'import'

interface TodayPageProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  bindBusy: boolean
  reloadToken: number
  onBind: (switchAccount?: boolean) => void
  onLogoutBind: () => void
  onNavigate?: (tab: TodayDestination) => void
}

const QUICK_LINKS: Array<{ id: TodayDestination; label: string; icon: NavIconName }> = [
  { id: 'schedule', label: '完整课表', icon: 'schedule' },
  { id: 'grades', label: '成绩查询', icon: 'grades' },
  { id: 'exams', label: '考试安排', icon: 'exams' },
  { id: 'import', label: '导入课表', icon: 'import' }
]

function QuickLinkGrid({
  tone,
  onNavigate
}: {
  tone: 'panel' | 'surface'
  onNavigate?: (tab: TodayDestination) => void
}): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-2">
      {QUICK_LINKS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`ds-lift flex items-center gap-2.5 rounded-[14px] border border-hairline px-3 py-2.5 text-left text-[12.5px] font-medium text-ink-2 ${
            tone === 'panel' ? 'bg-surface' : 'bg-panel'
          }`}
          onClick={() => onNavigate?.(item.id)}
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border border-hairline bg-surface text-ink">
            <NavIcon name={item.icon} className="h-3.5 w-3.5" />
          </span>
          {item.label}
        </button>
      ))}
    </div>
  )
}

export function TodayPage({
  school,
  connector,
  bindBusy,
  reloadToken,
  onBind,
  onLogoutBind,
  onNavigate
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
  const courses = schedule?.courses ?? []
  const nextCourse = courses[0]
  const weekdayLabel = calendar
    ? calendar.weekdayName ?? WEEKDAY_NAMES[calendar.weekday]
    : null

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="今天"
        eyebrow="TODAY OVERVIEW"
        description={`${school.name} · ${school.campuses.map((campus) => campus.name).join(' / ') || '主校区'}`}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_336px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="ds-hero flex min-h-[236px] flex-col justify-between gap-6 rounded-[24px] p-6">
            {calendar ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3 py-1 text-[11.5px] font-medium text-accent-ink/85">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-ink/70" />
                    {calendar.term || '当前不在学期内'}
                  </span>
                  <button
                    type="button"
                    className="inline-flex h-8 items-center justify-center rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3 text-[12px] font-medium text-accent-ink transition-colors hover:bg-accent-ink/20 disabled:opacity-45"
                    disabled={loading}
                    onClick={() => void load()}
                  >
                    {loading ? '刷新中…' : '刷新校历'}
                  </button>
                </div>
                <div>
                  <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                    <p className="text-[40px] leading-none font-semibold tracking-[-0.045em] tabular-nums sm:text-[46px]">
                      {calendar.date}
                    </p>
                    <div className="pb-0.5">
                      <p className="text-[14px] leading-5 font-medium">{weekdayLabel}</p>
                      {typeof calendar.teachingWeek === 'number' ? (
                        <p className="text-[12px] text-accent-ink/60">
                          第 {calendar.teachingWeek} 教学周
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
                {calendar.calendarNote ? (
                  <p className="border-t border-accent-ink/15 pt-4 text-[12px] leading-relaxed text-accent-ink/65">
                    {calendar.calendarNote}
                  </p>
                ) : null}
              </>
            ) : calendarError ? (
              <div className="flex flex-1 flex-col justify-between gap-5">
                <div>
                  <p className="text-[10.5px] font-semibold tracking-[0.18em] text-accent-ink/60 uppercase">
                    TODAY
                  </p>
                  <p className="mt-2 text-[20px] font-semibold tracking-tight">
                    校历暂时没有加载出来
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-accent-ink/65">
                    {describeError(calendarError)}
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    className="inline-flex h-8 items-center rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3.5 text-[12px] font-medium text-accent-ink transition-colors hover:bg-accent-ink/20"
                    onClick={() => void load()}
                  >
                    重试
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col justify-between gap-5">
                <div>
                  <div className="h-6 w-32 animate-pulse rounded-full bg-accent-ink/15" />
                  <div className="mt-5 h-11 w-64 animate-pulse rounded-[14px] bg-accent-ink/15" />
                  <div className="mt-3 h-3.5 w-40 animate-pulse rounded-full bg-accent-ink/15" />
                </div>
                <div className="h-3 w-3/4 animate-pulse rounded-full bg-accent-ink/15" />
              </div>
            )}
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                  SCHEDULE
                </p>
                <h3 className="mt-1 text-[18px] leading-6 font-semibold tracking-tight text-ink">
                  今日课程
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {schedule?.source === 'manual_import' ? (
                  <Badge tone="amber">来自手工导入</Badge>
                ) : null}
                {schedule ? <Badge>{courses.length} 门课</Badge> : null}
              </div>
            </div>

            {loading && !schedule ? (
              <div className="flex flex-col gap-2.5">
                {[0, 1, 2].map((item) => (
                  <div
                    key={item}
                    className="flex items-center gap-4 rounded-[20px] border border-hairline bg-surface p-4"
                  >
                    <div className="ds-skeleton h-[58px] w-16 shrink-0" />
                    <div className="flex-1">
                      <div className="ds-skeleton h-4 w-2/5" />
                      <div className="ds-skeleton mt-2 h-3 w-3/5" />
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {schedule ? (
              courses.length === 0 ? (
                <EmptyState
                  icon={<NavIcon name="today" className="h-5 w-5" />}
                  text="今天没有课"
                  hint="可以到课表查看本周安排，把时间留给自习或休息。"
                  action={
                    <button
                      type="button"
                      className={`${btnSecondary} h-8 px-3 text-[12px]`}
                      onClick={() => onNavigate?.('schedule')}
                    >
                      查看课表
                    </button>
                  }
                />
              ) : (
                <div className="ds-stagger flex flex-col gap-2.5">
                  {courses.map((course, index) => (
                    <article
                      key={`${course.name}-${course.periods}-${index}`}
                      className="ds-lift flex items-center gap-4 rounded-[20px] border border-hairline bg-surface p-4 shadow-ds-elevated"
                    >
                      <div className="flex h-[58px] w-[64px] shrink-0 flex-col items-center justify-center rounded-[14px] border border-hairline bg-panel">
                        <span className="text-[10px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                          节次
                        </span>
                        <span className="max-w-full truncate px-1 text-[14px] font-semibold text-ink">
                          {course.periods || '待定'}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="text-[10.5px] font-semibold tabular-nums text-subtle-ink">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <h4 className="truncate text-[16px] leading-6 font-semibold tracking-tight text-ink">
                            {course.name}
                          </h4>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
                          {course.location ? <span>地点 {course.location}</span> : null}
                          {course.teacher ? <span>{course.teacher}</span> : null}
                          {!course.location && !course.teacher ? (
                            <span>地点与教师未填写</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <Badge>
                          {WEEKDAY_NAMES[course.weekday] ?? `周${course.weekday}`}
                        </Badge>
                        <span className="text-[11px] text-subtle-ink">
                          周次 {course.weeks || '—'}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )
            ) : unboundGuide ? (
              <EmptyState
                icon={<NavIcon name="schedule" className="h-5 w-5" />}
                text="尚未绑定校园账号"
                hint="绑定后自动显示今日课表，或在「导入」中手工导入 ICS/CSV 课表。"
                action={
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    onClick={() => onNavigate?.('import')}
                  >
                    去导入课表
                  </button>
                }
              />
            ) : scheduleError ? (
              <div className="flex items-center gap-3">
                <ErrorNotice error={scheduleError} />
                <button
                  type="button"
                  className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
                  onClick={() => void load()}
                >
                  重试
                </button>
              </div>
            ) : (
              <EmptyState text={describeError(null)} />
            )}
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {!connector?.bound ? (
            <>
              <BindingCard
                school={school}
                status={connector}
                busy={bindBusy}
                onBind={onBind}
                onLogout={onLogoutBind}
              />
              <Card className="flex flex-col gap-3">
                <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                  快捷入口
                </p>
                <QuickLinkGrid tone="panel" onNavigate={onNavigate} />
              </Card>
            </>
          ) : (
            <Card className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                    今日概览
                  </p>
                  <h3 className="mt-1 text-[16px] font-semibold tracking-tight text-ink">
                    今天的节奏
                  </h3>
                </div>
                <span className="inline-flex items-baseline gap-1 text-[30px] leading-none font-semibold tracking-[-0.04em] tabular-nums text-ink">
                  {courses.length}
                  <span className="text-[11px] font-medium text-muted">门课</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-[14px] border border-hairline bg-panel p-3">
                  <p className="text-[10.5px] font-medium text-muted">教学周</p>
                  <p className="mt-1 text-[14px] font-semibold text-ink">
                    {typeof calendar?.teachingWeek === 'number'
                      ? `第 ${calendar.teachingWeek} 周`
                      : '未确定'}
                  </p>
                </div>
                <div className="rounded-[14px] border border-hairline bg-panel p-3">
                  <p className="text-[10.5px] font-medium text-muted">数据来源</p>
                  <p className="mt-1 text-[14px] font-semibold text-ink">
                    {schedule?.source === 'manual_import'
                      ? '手工导入'
                      : schedule?.source === 'school_system'
                        ? '校园系统'
                        : '待同步'}
                  </p>
                </div>
              </div>
              {nextCourse ? (
                <div className="rounded-[14px] border border-hairline bg-panel p-3.5">
                  <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                    下一门课
                  </p>
                  <p className="mt-1 text-[14px] font-semibold text-ink">{nextCourse.name}</p>
                  <p className="mt-0.5 text-[12px] text-muted">
                    {nextCourse.periods || '时间未填写'}
                    {nextCourse.location ? ` · ${nextCourse.location}` : ''}
                  </p>
                </div>
              ) : (
                <div className="rounded-[14px] border border-dashed border-hairline-strong bg-panel/50 p-3.5 text-[12.5px] text-muted">
                  {schedule ? '今天没有排课，留点时间给自己。' : '正在读取今日课程…'}
                </div>
              )}
              <div>
                <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                  快捷入口
                </p>
                <div className="mt-2">
                  <QuickLinkGrid tone="panel" onNavigate={onNavigate} />
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
