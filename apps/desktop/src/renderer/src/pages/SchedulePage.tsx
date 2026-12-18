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
import { NavIcon } from '../components/Icons'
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
    <article className="ds-lift flex items-center gap-5 rounded-[22px] bg-surface p-5 shadow-ds-elevated">
      <div className="flex h-16 w-[68px] shrink-0 flex-col items-center justify-center rounded-[16px] bg-panel">
        <span className="text-[10.5px] font-medium text-muted">节次</span>
        <span className="mt-0.5 max-w-full truncate px-1 text-[15px] font-semibold text-ink">
          {course.periods || '待定'}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <h4 className="truncate text-[16px] leading-6 font-semibold tracking-tight text-ink">
          {course.name}
        </h4>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          {course.location ? <span>{course.location}</span> : null}
          {course.teacher ? <span>{course.teacher}</span> : null}
          {!course.location && !course.teacher ? <span>地点与教师未填写</span> : null}
        </p>
        <p className="mt-2 text-[12.5px] text-subtle-ink">
          {WEEKDAY_NAMES[course.weekday] ?? `周${course.weekday}`} · 周次 {course.weeks || '—'}
        </p>
      </div>
    </article>
  )
}

function ScheduleSkeleton(): JSX.Element {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {[0, 1, 2, 3].map((item) => (
        <div
          key={item}
          className="flex items-center gap-5 rounded-[22px] bg-surface p-5 shadow-ds-elevated"
        >
          <div className="ds-skeleton h-16 w-[68px] shrink-0 rounded-[16px]" />
          <div className="flex-1">
            <div className="ds-skeleton h-4 w-1/2 rounded-full" />
            <div className="ds-skeleton mt-3 h-3 w-3/4 rounded-full" />
            <div className="ds-skeleton mt-3 h-3 w-24 rounded-full" />
          </div>
        </div>
      ))}
    </div>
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
  const currentViewLabel = DAY_OPTIONS.find((option) => option.value === day)?.label ?? '今天'

  return (
    <div className="flex flex-col gap-8">
      <PageHeading
        title="课表"
        description="支持今天 / 明天 / 本周 / 下周视图与单双周过滤。"
      />

      <Card padding="sm" className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 rounded-full bg-panel p-1">
          {DAY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`h-10 rounded-full px-5 text-[13.5px] font-medium transition-colors ${
                day === option.value
                  ? 'bg-accent text-accent-ink shadow-ds-control'
                  : 'text-muted hover:text-ink'
              }`}
              onClick={() => setDay(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data ? <span className="text-[13px] text-muted">{data.courses.length} 门课</span> : null}
          {data?.source === 'manual_import' ? <Badge tone="amber">来自手工导入</Badge> : null}
          {data?.teachingWeek ? (
            <span className="text-[13px] text-muted">第 {data.teachingWeek} 教学周</span>
          ) : null}
          <button
            type="button"
            className={`${btnSecondary} h-9 shrink-0 px-4 text-[13px]`}
            disabled={loading}
            onClick={() => void load(day)}
          >
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </Card>

      {!connector?.bound && !data && !loading ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {data && !loading ? (
        <div className="grid grid-cols-3 gap-8 px-1">
          <div>
            <p className="text-[13px] text-muted">{currentViewLabel}</p>
            <p className="mt-2 flex items-baseline gap-2">
              <span className="text-[32px] leading-none font-semibold tracking-[-0.04em] tabular-nums text-ink">
                {data.courses.length}
              </span>
              <span className="text-[13px] font-medium text-muted">门课程</span>
            </p>
          </div>
          <div>
            <p className="text-[13px] text-muted">教学周</p>
            <p className="mt-2 text-[28px] leading-8 font-semibold tracking-[-0.03em] tabular-nums text-ink">
              {data.teachingWeek ? `第 ${data.teachingWeek} 周` : '未确定'}
            </p>
            <p className="mt-1 truncate text-[12.5px] text-muted">
              {data.source === 'manual_import' ? '来自本机手工导入' : '来自校园系统同步'}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[13px] text-muted">当前学期</p>
            <p
              className="mt-2 truncate text-[20px] leading-8 font-semibold tracking-tight text-ink"
              title={data.term ?? ''}
            >
              {data.term || '未确定'}
            </p>
            <p className="mt-1 text-[12.5px] text-muted">单双周已按周次过滤</p>
          </div>
        </div>
      ) : null}

      {loading ? <ScheduleSkeleton /> : null}

      {!loading && data ? (
        data.courses.length === 0 ? (
          <EmptyState
            icon={<NavIcon name="schedule" className="h-5 w-5" />}
            text={isWeekView ? '该周没有课程' : '该时间段没有课程'}
            hint="可以切换其他时间视图，或刷新课表后再看看。"
          />
        ) : isWeekView ? (
          <div className="ds-stagger grid gap-x-6 gap-y-8 lg:grid-cols-2">
            {groups.map((group) => (
              <section key={group.weekday} className="flex min-w-0 flex-col gap-4">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                    {WEEKDAY_NAMES[group.weekday] ?? `周${group.weekday}`}
                  </h3>
                  <span className="text-[13px] text-muted">{group.courses.length} 门</span>
                </div>
                <div className="flex flex-col gap-4">
                  {group.courses.map((course, index) => (
                    <CourseCard
                      key={`${course.name}-${course.weekday}-${course.periods}-${index}`}
                      course={course}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div
            className={`ds-stagger grid gap-4 ${
              sortedCourses.length > 1 ? 'md:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {sortedCourses.map((course, index) => (
              <CourseCard
                key={`${course.name}-${course.weekday}-${course.periods}-${index}`}
                course={course}
              />
            ))}
          </div>
        )
      ) : null}

      {!loading && needBinding && !data ? (
        <p className="px-1 text-[13px] leading-relaxed text-muted">
          尚未绑定校园账号，也没有手工导入的课表。请先在上方完成绑定，或到「导入」页导入 ICS/CSV
          课表。
        </p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button
            type="button"
            className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
            onClick={() => void load(day)}
          >
            重试
          </button>
        </div>
      ) : null}
    </div>
  )
}
