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
    <article className="ds-lift flex items-center gap-3.5 rounded-[20px] border border-hairline bg-surface p-4 shadow-ds-elevated">
      <div className="flex h-[54px] w-[60px] shrink-0 flex-col items-center justify-center rounded-[14px] border border-hairline bg-panel">
        <span className="text-[9.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
          节次
        </span>
        <span className="max-w-full truncate px-1 text-[13.5px] font-semibold text-ink">
          {course.periods || '待定'}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <h4 className="truncate text-[15px] leading-6 font-semibold tracking-tight text-ink">
          {course.name}
        </h4>
        <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted">
          {course.location ? <span>{course.location}</span> : null}
          {course.teacher ? <span>{course.teacher}</span> : null}
          {!course.location && !course.teacher ? <span>地点与教师未填写</span> : null}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge>{WEEKDAY_NAMES[course.weekday] ?? `周${course.weekday}`}</Badge>
          <Badge>周次 {course.weeks || '—'}</Badge>
        </div>
      </div>
    </article>
  )
}

function ScheduleSkeleton(): JSX.Element {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[0, 1, 2, 3].map((item) => (
        <div
          key={item}
          className="flex items-center gap-3.5 rounded-[20px] border border-hairline bg-surface p-4"
        >
          <div className="ds-skeleton h-[54px] w-[60px] shrink-0" />
          <div className="flex-1">
            <div className="ds-skeleton h-4 w-1/2" />
            <div className="ds-skeleton mt-2 h-3 w-3/4" />
            <div className="ds-skeleton mt-2.5 h-4 w-24 rounded-full" />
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
    <div className="flex flex-col gap-5">
      <PageHeading
        title="课表"
        eyebrow="SCHEDULE"
        description="支持今天 / 明天 / 本周 / 下周视图与单双周过滤。"
      />

      <Card padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-hairline bg-panel p-1">
          {DAY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`h-8 rounded-full px-4 text-[13px] font-medium transition-colors ${
                day === option.value
                  ? 'bg-accent text-accent-ink shadow-ds-control'
                  : 'text-muted hover:bg-hover hover:text-ink'
              }`}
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
          <button
            type="button"
            className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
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
        <Card padding="none" className="overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-hairline">
            <div className="px-5 py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.14em] text-subtle-ink uppercase">
                当前视图
              </p>
              <p className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular-nums text-ink">
                  {data.courses.length}
                </span>
                <span className="text-[12px] font-medium text-muted">门课程</span>
              </p>
              <p className="mt-0.5 text-[11.5px] text-muted">{currentViewLabel}</p>
            </div>
            <div className="px-5 py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.14em] text-subtle-ink uppercase">
                教学周
              </p>
              <p className="mt-1.5 text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular-nums text-ink">
                {data.teachingWeek ? `第 ${data.teachingWeek} 周` : '未确定'}
              </p>
              <p className="mt-0.5 truncate text-[11.5px] text-muted">
                {data.source === 'manual_import' ? '来自本机手工导入' : '来自校园系统同步'}
              </p>
            </div>
            <div className="min-w-0 px-5 py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.14em] text-subtle-ink uppercase">
                当前学期
              </p>
              <p
                className="mt-1.5 truncate text-[15px] leading-7 font-semibold tracking-tight text-ink"
                title={data.term ?? ''}
              >
                {data.term || '未确定'}
              </p>
              <p className="mt-0.5 text-[11.5px] text-muted">单双周已按周次过滤</p>
            </div>
          </div>
        </Card>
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
          <div className="ds-stagger grid gap-x-4 gap-y-5 lg:grid-cols-2">
            {groups.map((group) => (
              <section key={group.weekday} className="flex min-w-0 flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-accent text-[11px] font-semibold tabular-nums text-accent-ink">
                      {group.weekday}
                    </span>
                    <h3 className="text-[15px] font-semibold tracking-tight text-ink">
                      {WEEKDAY_NAMES[group.weekday] ?? `周${group.weekday}`}
                    </h3>
                  </div>
                  <span className="text-[11.5px] text-subtle-ink">
                    {group.courses.length} 门
                  </span>
                </div>
                <div className="flex flex-col gap-2.5">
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
            className={`ds-stagger grid gap-3 ${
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
        <p className="rounded-[14px] border border-dashed border-hairline-strong bg-panel/60 px-4 py-3 text-[12.5px] leading-relaxed text-muted">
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
