import { useEffect, useState, type JSX } from 'react'

import {
  scoreTone,
  sortExams,
  sortGrades,
  type GradeSortMode
} from '../../../shared/academic-view'
import type {
  ConnectorStatus,
  ExamsData,
  GradesData,
  SchoolItem,
  WireError
} from '../../../shared/ipc-types'
import { Select } from '../components/Select'
import { NavIcon } from '../components/Icons'
import { Badge, btnSecondary, Card, EmptyState, ErrorNotice, PageHeading } from '../ui'
import { BindingCard } from './BindingCard'

interface AcademicProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  bindBusy: boolean
  reloadToken: number
  onBind: (switchAccount?: boolean) => void
  onLogoutBind: () => void
}

function UnboundPreview({
  title,
  description,
  points
}: {
  title: string
  description: string
  points: Array<{ title: string; detail: string }>
}): JSX.Element {
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
          绑定后可见
        </p>
        <h3 className="mt-1 text-[17px] font-semibold tracking-tight text-ink">{title}</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{description}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {points.map((point, index) => (
          <li
            key={point.title}
            className="flex items-start gap-3 rounded-[14px] border border-hairline bg-panel px-3.5 py-3"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[10.5px] font-semibold text-accent-ink">
              {index + 1}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink">{point.title}</p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{point.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function GradesPage({
  school,
  connector,
  bindBusy,
  reloadToken,
  onBind,
  onLogoutBind
}: AcademicProps): JSX.Element {
  const api = window.campusBuddy
  const [data, setData] = useState<GradesData | null>(null)
  const [error, setError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(true)
  const [sortMode, setSortMode] = useState<GradeSortMode>('default')

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.academic.grades()
      if (result.ok && result.data) {
        setData(result.data)
      } else {
        setData(null)
        setError(result.error ?? { kind: 'INTERNAL', message: '成绩加载失败', retryable: true })
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '成绩加载失败', retryable: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [connector?.bound, reloadToken])

  const needBinding = error?.kind === 'AUTH_REQUIRED'
  const totalCredit = data
    ? data.items.reduce((sum, item) => sum + (Number(item.credit) || 0), 0)
    : 0
  const sortedItems = data ? sortGrades(data.items, sortMode) : []
  const unboundIdle = !connector?.bound && !loading && !data
  const showUnboundBento = unboundIdle && needBinding

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="成绩"
        eyebrow="ACADEMIC RECORD"
        description="按学期查询成绩与学分加权绩点，结果以教务处为准。"
      />

      {showUnboundBento ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start">
          <BindingCard
            school={school}
            status={connector}
            busy={bindBusy}
            onBind={onBind}
            onLogout={onLogoutBind}
          />
          <UnboundPreview
            title="本学期成绩视图"
            description="绑定校园账号后即可查询成绩（手工导入仅覆盖课表）。"
            points={[
              { title: '课程成绩', detail: '按学期汇总每门课程的分数与课程性质。' },
              { title: '学分与绩点', detail: '自动统计总学分与学分加权绩点。' },
              { title: '排序与核对', detail: '支持按绩点、学分排序，结果以教务处为准。' }
            ]}
          />
        </div>
      ) : null}

      {!connector?.bound && !loading && !data && !needBinding ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <div className="ds-skeleton h-[186px] rounded-[24px]" />
            <div className="ds-skeleton h-[154px] rounded-[20px]" />
          </div>
          <div className="ds-skeleton h-[340px] rounded-[20px]" />
        </div>
      ) : null}

      {!loading && data ? (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start">
          <aside className="flex min-w-0 flex-col gap-4">
            <section className="ds-hero rounded-[24px] p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold tracking-[0.16em] text-accent-ink/60 uppercase">
                  学分加权绩点
                </p>
                <span className="rounded-full border border-accent-ink/15 bg-accent-ink/10 px-2.5 py-0.5 text-[10px] font-semibold text-accent-ink/80">
                  GPA
                </span>
              </div>
              <p className="mt-4 text-[46px] leading-none font-semibold tracking-[-0.05em] tabular-nums">
                {typeof data.weightedGpa === 'number' ? data.weightedGpa.toFixed(2) : '—'}
              </p>
              <p className="mt-2.5 text-[12px] leading-relaxed text-accent-ink/65">
                仅供参考，以教务处为准。
              </p>
              <p
                className="mt-4 truncate border-t border-accent-ink/15 pt-3 text-[12px] text-accent-ink/75"
                title={data.term ?? ''}
              >
                {data.term || '当前学期未确定'}
              </p>
            </section>

            <Card padding="none" className="overflow-hidden">
              <div className="border-b border-hairline px-4 py-3">
                <p className="text-[10.5px] font-semibold tracking-[0.14em] text-subtle-ink uppercase">
                  本学期概览
                </p>
              </div>
              <div className="grid grid-cols-2 divide-x divide-hairline">
                <div className="px-4 py-3.5">
                  <p className="text-[11px] text-muted">课程数</p>
                  <p className="mt-1 text-[22px] leading-7 font-semibold tabular-nums text-ink">
                    {data.items.length}
                  </p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-[11px] text-muted">总学分</p>
                  <p className="mt-1 text-[22px] leading-7 font-semibold tabular-nums text-ink">
                    {Math.round(totalCredit * 10) / 10}
                  </p>
                </div>
              </div>
              <div className="border-t border-hairline px-4 py-3.5">
                <p className="text-[11px] text-muted">当前学期</p>
                <p className="mt-1 truncate text-[13.5px] font-semibold text-ink" title={data.term ?? ''}>
                  {data.term || '—'}
                </p>
              </div>
            </Card>
          </aside>

          <Card padding="none" className="min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[16px] font-semibold tracking-tight text-ink">课程成绩</h3>
                {typeof data.weightedGpa === 'number' ? (
                  <Badge tone="emerald">学分加权绩点 {data.weightedGpa.toFixed(2)}</Badge>
                ) : null}
              </div>
              {data.items.length > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] font-medium text-muted">排序</span>
                  <Select
                    ariaLabel="成绩排序"
                    size="sm"
                    triggerClassName="w-36"
                    value={sortMode}
                    options={[
                      { value: 'default', label: '默认顺序' },
                      { value: 'gradePoint', label: '按绩点从高到低' },
                      { value: 'credit', label: '按学分从高到低' }
                    ]}
                    onChange={(value) => setSortMode(value as GradeSortMode)}
                  />
                </div>
              ) : null}
            </div>

            {data.items.length === 0 ? (
              <EmptyState
                className="mx-5 mb-5"
                icon={<NavIcon name="grades" className="h-5 w-5" />}
                text="该学期暂无成绩记录"
                hint="成绩公布后会在这里按学期汇总展示。"
              />
            ) : (
              <div className="overflow-x-auto border-t border-hairline">
                <table className="w-full min-w-[520px] text-left">
                  <thead>
                    <tr className="border-b border-hairline bg-panel text-[10.5px] tracking-[0.12em] text-muted uppercase">
                      <th className="px-5 py-3 font-semibold">课程</th>
                      <th className="px-4 py-3 font-semibold">学分</th>
                      <th className="px-4 py-3 font-semibold">成绩</th>
                      <th className="px-4 py-3 font-semibold">绩点</th>
                      <th className="px-5 py-3 font-semibold">性质</th>
                    </tr>
                  </thead>
                  <tbody className="ds-stagger">
                    {sortedItems.map((item, index) => (
                      <tr
                        key={`${item.name}-${index}`}
                        className="border-b border-hairline transition-colors last:border-b-0 hover:bg-hover/60"
                      >
                        <td className="px-5 py-4 text-[13.5px] font-medium text-ink">
                          {item.name}
                        </td>
                        <td className="px-4 py-4 text-[13px] tabular-nums text-ink-2">
                          {item.credit}
                        </td>
                        <td className="px-4 py-4">
                          {item.score ? (
                            <Badge tone={scoreTone(item.score)}>{item.score}</Badge>
                          ) : (
                            <span className="text-subtle-ink">—</span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-[13px] tabular-nums text-ink-2">
                          {item.gradePoint}
                        </td>
                        <td className="px-5 py-4 text-[12.5px] text-muted">
                          {item.nature ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {!loading && needBinding && !showUnboundBento ? (
        <p className="rounded-[14px] border border-dashed border-hairline-strong bg-panel/60 px-4 py-3 text-[12.5px] leading-relaxed text-muted">
          绑定校园账号后即可查询成绩（手工导入仅覆盖课表）。
        </p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button
            type="button"
            className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
            onClick={() => void load()}
          >
            重试
          </button>
        </div>
      ) : null}
    </div>
  )
}

function examDateParts(time?: string): {
  month: string
  day: string
  monthDay: string
  clock: string
  valid: boolean
  date: Date | null
} {
  if (!time) {
    return { month: '--', day: '--', monthDay: '--.--', clock: '时间待定', valid: false, date: null }
  }
  const date = new Date(time.includes('T') ? time : time.replace(' ', 'T'))
  if (Number.isNaN(date.getTime())) {
    return {
      month: '考试',
      day: '--',
      monthDay: '待定',
      clock: time || '时间待定',
      valid: false,
      date: null
    }
  }
  const monthNumber = date.getMonth() + 1
  const dayNumber = date.getDate()
  return {
    month: `${monthNumber}月`,
    day: String(dayNumber).padStart(2, '0'),
    monthDay: `${String(monthNumber).padStart(2, '0')}.${String(dayNumber).padStart(2, '0')}`,
    clock: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
    valid: true,
    date
  }
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`
}

export function ExamsPage({
  school,
  connector,
  bindBusy,
  reloadToken,
  onBind,
  onLogoutBind
}: AcademicProps): JSX.Element {
  const api = window.campusBuddy
  const [data, setData] = useState<ExamsData | null>(null)
  const [error, setError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(true)

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.academic.exams()
      if (result.ok && result.data) {
        setData(result.data)
      } else {
        setData(null)
        setError(result.error ?? { kind: 'INTERNAL', message: '考试安排加载失败', retryable: true })
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '考试安排加载失败', retryable: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [connector?.bound, reloadToken])

  const needBinding = error?.kind === 'AUTH_REQUIRED'
  const sortedItems = data ? sortExams(data.items) : []
  const today = localDateKey(new Date())
  const nextExam = sortedItems.find((item) => item.time.slice(0, 10) >= today)
  const nextParts = nextExam ? examDateParts(nextExam.time) : null
  let countdown: string | null = null
  if (nextParts?.valid && nextParts.date) {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const examStart = new Date(
      nextParts.date.getFullYear(),
      nextParts.date.getMonth(),
      nextParts.date.getDate()
    ).getTime()
    const diffDays = Math.round((examStart - todayStart) / 86400000)
    if (diffDays === 0) countdown = '今天'
    else if (diffDays === 1) countdown = '明天'
    else if (diffDays > 1) countdown = `还有 ${diffDays} 天`
  }
  const unboundIdle = !connector?.bound && !loading && !data
  const showUnboundBento = unboundIdle && needBinding

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="考试"
        eyebrow="EXAM SCHEDULE"
        description="考试课程、时间、考场与座位号；无记录时明确显示空态。"
      />

      {showUnboundBento ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start">
          <BindingCard
            school={school}
            status={connector}
            busy={bindBusy}
            onBind={onBind}
            onLogout={onLogoutBind}
          />
          <UnboundPreview
            title="考试安排视图"
            description="绑定校园账号后即可查询考试安排。"
            points={[
              { title: '考试课程与时间', detail: '按时间升序整理本学期全部考试。' },
              { title: '考场与座位号', detail: '集中展示考场地点与座位信息，便于提前准备。' },
              { title: '最近一场高亮', detail: '自动标出下一场考试与剩余天数。' }
            ]}
          />
        </div>
      ) : null}

      {!connector?.bound && !loading && !data && !needBinding ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-4">
          <div className="ds-skeleton h-[188px] rounded-[24px]" />
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="ds-skeleton h-[110px] rounded-[20px]" />
            <div className="ds-skeleton h-[110px] rounded-[20px]" />
          </div>
        </div>
      ) : null}

      {!loading && data ? (
        data.items.length === 0 ? (
          <EmptyState
            icon={<NavIcon name="exams" className="h-5 w-5" />}
            text="暂无考试安排"
            hint="考试安排发布后会在这里按时间顺序列出。"
          />
        ) : (
          <>
            {nextExam && nextParts ? (
              <section className="ds-hero flex flex-col gap-6 rounded-[24px] p-6 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-2 rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3 py-1 text-[11px] font-medium text-accent-ink/85">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-ink/70" />
                    最近一场 · 下一场考试
                  </span>
                  <h3 className="mt-4 text-[24px] leading-8 font-semibold tracking-[-0.03em] sm:text-[28px]">
                    {nextExam.course}
                  </h3>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-accent-ink/70">
                    <span>{nextExam.time || '时间待定'}</span>
                    <span>{nextExam.location || '考场待定'}</span>
                    {nextExam.seat ? <span>座位 {nextExam.seat}</span> : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-end gap-4 sm:text-right">
                  {countdown ? (
                    <span className="rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3 py-1 text-[11.5px] font-medium text-accent-ink/85">
                      {countdown}
                    </span>
                  ) : null}
                  <div>
                    <p className="text-[42px] leading-none font-semibold tracking-[-0.045em] tabular-nums">
                      {nextParts.monthDay}
                    </p>
                    <p className="mt-1.5 text-[11.5px] text-accent-ink/60">{nextParts.clock}</p>
                  </div>
                </div>
              </section>
            ) : null}

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                  ALL EXAMS
                </p>
                <h3 className="mt-1 text-[18px] leading-6 font-semibold tracking-tight text-ink">
                  全部考试安排
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="sky">共 {data.items.length} 场考试</Badge>
                {data.term ? <Badge>{data.term}</Badge> : null}
              </div>
            </div>

            <div className="ds-stagger grid gap-3 lg:grid-cols-2">
              {sortedItems.map((item, index) => {
                const parts = examDateParts(item.time)
                return (
                  <article
                    key={`${item.course}-${index}`}
                    className="ds-lift flex items-start gap-4 rounded-[20px] border border-hairline bg-surface p-4 shadow-ds-elevated"
                  >
                    <div className="flex h-[62px] w-[62px] shrink-0 flex-col items-center justify-center rounded-[14px] border border-hairline bg-panel">
                      <span className="text-[9.5px] font-semibold text-subtle-ink">
                        {parts.month}
                      </span>
                      <span className="text-[20px] leading-6 font-semibold tabular-nums text-ink">
                        {parts.day}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-[15px] leading-6 font-semibold tracking-tight text-ink">
                          {item.course}
                        </h4>
                        {nextExam === item ? <Badge tone="emerald">最近一场</Badge> : null}
                      </div>
                      <p className="mt-1 text-[12.5px] tabular-nums text-muted">
                        {item.time || '时间待定'}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <Badge>{item.location || '考场待定'}</Badge>
                        {item.seat ? <Badge>座位 {item.seat}</Badge> : null}
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )
      ) : null}

      {!loading && needBinding && !showUnboundBento ? (
        <p className="rounded-[14px] border border-dashed border-hairline-strong bg-panel/60 px-4 py-3 text-[12.5px] leading-relaxed text-muted">
          绑定校园账号后即可查询考试安排。
        </p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button
            type="button"
            className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
            onClick={() => void load()}
          >
            重试
          </button>
        </div>
      ) : null}
    </div>
  )
}
