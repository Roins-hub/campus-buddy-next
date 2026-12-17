import { useEffect, useState, type JSX } from 'react'

import type {
  ConnectorStatus,
  ExamsData,
  GradesData,
  SchoolItem,
  WireError
} from '../../../shared/ipc-types'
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
          <div className="flex flex-wrap items-center gap-3">
            {data.term ? <Badge>{data.term}</Badge> : null}
            {typeof data.weightedGpa === 'number' ? (
              <Badge tone="emerald">学分加权绩点 {data.weightedGpa.toFixed(2)}</Badge>
            ) : null}
            <span className="text-xs text-slate-500">仅供参考，以教务处为准</span>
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
                <tbody>
                  {data.items.map((item, index) => (
                    <tr key={`${item.name}-${index}`} className="border-t border-white/5">
                      <td className="px-4 py-3 text-slate-100">{item.name}</td>
                      <td className="px-4 py-3 text-slate-300">{item.credit}</td>
                      <td className="px-4 py-3 text-slate-300">{item.score ?? '—'}</td>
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
          <div className="flex flex-col gap-3">
            {data.items.map((item, index) => (
              <Card key={`${item.course}-${index}`} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-medium text-slate-100">{item.course}</p>
                    <p className="mt-1 text-sm text-slate-400">
                      {item.time} · {item.location}
                      {item.seat ? ` · 座位 ${item.seat}` : ''}
                    </p>
                  </div>
                  {data.term ? <Badge>{data.term}</Badge> : null}
                </div>
              </Card>
            ))}
          </div>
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
