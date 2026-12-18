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

  return (
    <div className="flex flex-col gap-5">
      <PageHeading title="成绩" description="按学期查询成绩与学分加权绩点，结果以教务处为准。" />

      {!connector?.bound ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {loading ? <p className="text-sm text-slate-400">正在加载成绩…</p> : null}

      {!loading && data ? (
        <>
          <div className="ds-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="py-3">
              <p className="text-xs text-slate-400">课程数</p>
              <p className="mt-1 text-xl font-semibold text-slate-50">{data.items.length}</p>
            </Card>
            <Card className="py-3">
              <p className="text-xs text-slate-400">总学分</p>
              <p className="mt-1 text-xl font-semibold text-slate-50">
                {Math.round(totalCredit * 10) / 10}
              </p>
            </Card>
            <Card className="py-3">
              <p className="text-xs text-slate-400">学分加权绩点</p>
              <p className="mt-1 text-xl font-semibold text-emerald-300">
                {typeof data.weightedGpa === 'number' ? data.weightedGpa.toFixed(2) : '—'}
              </p>
            </Card>
            <Card className="py-3">
              <p className="text-xs text-slate-400">当前学期</p>
              <p className="mt-1 truncate text-sm font-medium text-slate-200" title={data.term ?? ''}>
                {data.term || '—'}
              </p>
            </Card>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {typeof data.weightedGpa === 'number' ? (
                <Badge tone="emerald">学分加权绩点 {data.weightedGpa.toFixed(2)}</Badge>
              ) : null}
              <span className="text-xs text-slate-500">仅供参考，以教务处为准</span>
            </div>
            {data.items.length > 0 ? (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="text-[12px] font-semibold text-ink-2">排序</span>
                <Select
                  ariaLabel="成绩排序"
                  size="sm"
                  triggerClassName="w-40"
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
            <EmptyState text="该学期暂无成绩记录" />
          ) : (
            <Card className="overflow-hidden p-0">
              <table className="w-full text-left text-sm">
                <thead className="bg-white/5 text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">课程</th>
                    <th className="px-4 py-3 font-medium">学分</th>
                    <th className="px-4 py-3 font-medium">成绩</th>
                    <th className="px-4 py-3 font-medium">绩点</th>
                    <th className="px-4 py-3 font-medium">性质</th>
                  </tr>
                </thead>
                <tbody className="ds-stagger">
                  {sortedItems.map((item, index) => (
                    <tr
                      key={`${item.name}-${index}`}
                      className="border-t border-white/5 transition hover:bg-white/[0.03]"
                    >
                      <td className="px-4 py-3 text-slate-100">{item.name}</td>
                      <td className="px-4 py-3 text-slate-300">{item.credit}</td>
                      <td className="px-4 py-3">
                        {item.score ? (
                          <Badge tone={scoreTone(item.score)}>{item.score}</Badge>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{item.gradePoint}</td>
                      <td className="px-4 py-3 text-slate-400">{item.nature ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      ) : null}

      {!loading && needBinding ? (
        <p className="text-sm text-slate-400">绑定校园账号后即可查询成绩（手工导入仅覆盖课表）。</p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button type="button" className={btnSecondary} onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : null}
    </div>
  )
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
  const today = new Date().toISOString().slice(0, 10)
  const nextExam = sortedItems.find((item) => item.time.slice(0, 10) >= today)

  return (
    <div className="flex flex-col gap-5">
      <PageHeading title="考试" description="考试课程、时间、考场与座位号；无记录时明确显示空态。" />

      {!connector?.bound ? (
        <BindingCard
          school={school}
          status={connector}
          busy={bindBusy}
          onBind={onBind}
          onLogout={onLogoutBind}
        />
      ) : null}

      {loading ? <p className="text-sm text-slate-400">正在加载考试安排…</p> : null}

      {!loading && data ? (
        data.items.length === 0 ? (
          <EmptyState text="暂无考试安排" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="sky">共 {data.items.length} 场考试</Badge>
              {data.term ? <Badge>{data.term}</Badge> : null}
              {nextExam ? (
                <span className="text-xs text-slate-500">
                  最近一场：{nextExam.course} · {nextExam.time || '时间待定'}
                  {nextExam.location ? ` · ${nextExam.location}` : ''}
                </span>
              ) : null}
            </div>
            <div className="ds-stagger flex flex-col gap-3">
              {sortedItems.map((item, index) => (
                <Card key={`${item.course}-${index}`} className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-medium text-slate-100">{item.course}</p>
                        {nextExam === item ? <Badge tone="emerald">最近一场</Badge> : null}
                      </div>
                      <p className="mt-1 text-sm text-slate-400">
                        {item.time || '时间待定'} · {item.location || '考场待定'}
                        {item.seat ? ` · 座位 ${item.seat}` : ''}
                      </p>
                    </div>
                    {data.term ? <Badge>{data.term}</Badge> : null}
                  </div>
                </Card>
              ))}
            </div>
          </>
        )
      ) : null}

      {!loading && needBinding ? (
        <p className="text-sm text-slate-400">绑定校园账号后即可查询考试安排。</p>
      ) : null}

      {!loading && error && !needBinding ? (
        <div className="flex items-center gap-3">
          <ErrorNotice error={error} />
          <button type="button" className={btnSecondary} onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : null}
    </div>
  )
}
