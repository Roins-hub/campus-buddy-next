import { useEffect, useState, type JSX } from 'react'

import { groupCoursesByWeekday, sortCourses } from '../../../shared/academic-view'
import { WEEKDAY_NAMES } from '../../../shared/format'
import type {
  ConnectorStatus,
  CourseItem,
  ScheduleData,
  ScheduleQuery,
  SchoolItem,
  WireError
} from '../../../shared/ipc-types'
import { Badge, btnSecondary, Card, EmptyState, ErrorNotice, PageHeading } from '../ui'
import { BindingCard } from './BindingCard'

type DayView = NonNullable<ScheduleQuery['day']>

const DAY_OPTIONS: Array<{ value: DayView; label: string }> = [
  { value: 'today', label: '今天' },
  { value: 'tomorrow', label: '明天' },
  { value: 'this_week', label: '本周' },
  { value: 'next_week', label: '下周' }
]

interface SchedulePageProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  bindBusy: boolean
  reloadToken: number
  onBind: (switchAccount?: boolean) => void
  onLogoutBind: () => void
}

function CourseCard({ course }: { course: CourseItem }): JSX.Element {
  return (
    <Card className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-base font-medium text-slate-100">{course.name}</p>
          <p className="mt-1 text-sm text-slate-400">
            {course.periods || '时间未填写'}
            {course.location ? ` · ${course.location}` : ''}
            {course.teacher ? ` · ${course.teacher}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{WEEKDAY_NAMES[course.weekday] ?? `周${course.weekday}`}</Badge>
          <Badge>周次 {course.weeks || '—'}</Badge>
        </div>
      </div>
    </Card>
  )
}

export function SchedulePage({
  school,
  connector,
  bindBusy,
  reloadToken,
  onBind,
  onLogoutBind
}: SchedulePageProps): JSX.Element {
  const api = window.campusBuddy
  const [day, setDay] = useState<DayView>('today')
  const [data, setData] = useState<ScheduleData | null>(null)
  const [error, setError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(true)

  const load = async (view: DayView): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.academic.schedule({ day: view })
      if (result.ok && result.data) {
        setData(result.data)
      } else {
        setData(null)
        setError(result.error ?? { kind: 'INTERNAL', message: '课表加载失败', retryable: true })
      }
    } catch {
      setData(null)
      setError({ kind: 'INTERNAL', message: '课表加载失败', retryable: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(day)
  }, [day, connector?.bound, reloadToken])

  const needBinding = error?.kind === 'AUTH_REQUIRED'
  const isWeekView = day === 'this_week' || day === 'next_week'
  const sortedCourses = data ? sortCourses(data.courses) : []
  const groups = data ? groupCoursesByWeekday(data.courses) : []

  return (
    <div className="flex flex-col gap-5">
      <PageHeading title="课表" description="支持今天 / 明天 / 本周 / 下周视图与单双周过滤。" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {DAY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={
                day === option.value
                  ? 'rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-slate-950'
                  : 'rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-slate-300 hover:bg-white/10'
              }
              onClick={() => setDay(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data ? <Badge tone="sky">{data.courses.length} 门课</Badge> : null}
          {data?.source === 'manual_import' ? <Badge tone="amber">来自手工导入</Badge> : null}
          {data?.teachingWeek ? <Badge>第 {data.teachingWeek} 教学周</Badge> : null}
          <button type="button" className={btnSecondary} onClick={() => void load(day)}>
            刷新
          </button>
        </div>
      </div>

      {!connector?.bound && !data ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {loading ? <p className="text-sm text-slate-400">正在加载课表…</p> : null}

      {!loading && data ? (
        data.courses.length === 0 ? (
          <EmptyState text={isWeekView ? '该周没有课程' : '该时间段没有课程'} />
        ) : isWeekView ? (
          <div className="ds-stagger flex flex-col gap-4">
            {groups.map((group) => (
              <div key={group.weekday} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-200">
                    {WEEKDAY_NAMES[group.weekday] ?? `周${group.weekday}`}
                  </h3>
                  <span className="text-xs text-slate-500">{group.courses.length} 门</span>
                </div>
                <div className="ds-stagger flex flex-col gap-3">
                  {group.courses.map((course, index) => (
                    <CourseCard
                      key={`${course.name}-${course.weekday}-${course.periods}-${index}`}
                      course={course}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="ds-stagger flex flex-col gap-3">
            {sortedCourses.map((course, index) => (
              <CourseCard
                key={`${course.name}-${course.weekday}-${course.periods}-${index}`}
                course={course}
              />
            ))}
          </div>
        )
      ) : null}

      {!loading && needBinding ? (
        <p className="text-sm text-slate-400">
          尚未绑定校园账号，也没有手工导入的课表。请先在上方完成绑定，或到「导入」页导入 ICS/CSV
          课表。
        </p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button type="button" className={btnSecondary} onClick={() => void load(day)}>
            重试
          </button>
        </div>
      ) : null}

      {data?.term ? <p className="text-xs text-slate-500">当前学期：{data.term}</p> : null}
    </div>
  )
}
