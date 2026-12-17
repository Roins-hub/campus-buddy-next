import { useEffect, useState, type JSX } from 'react'

import type { SchoolItem, WireError } from '../../../shared/ipc-types'
import {
  Badge,
  btnPrimary,
  btnSecondary,
  capabilityLabels,
  Card,
  ErrorNotice,
  inputCls
} from '../ui'

interface SchoolSelectProps {
  initialSchools: SchoolItem[]
  currentSlug?: string | null
  title?: string
  description?: string
  onSelect: (schoolSlug: string) => Promise<void>
  onCancel?: () => void
}

/** 学校选择 / 切换：按名称、城市、域名搜索，展示校区与可用能力标签。 */
export function SchoolSelect({
  initialSchools,
  currentSlug,
  title = '选择你的学校',
  description = '学校是独立的数据空间；切换学校会清空上一所学校的绑定与缓存。',
  onSelect,
  onCancel
}: SchoolSelectProps): JSX.Element {
  const api = window.campusBuddy
  const [query, setQuery] = useState('')
  const [schools, setSchools] = useState<SchoolItem[]>(initialSchools)
  const [error, setError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(false)
  const [selecting, setSelecting] = useState<string | null>(null)

  const load = async (keyword: string): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.school.list({ query: keyword.trim() || undefined })
      setSchools(result.items)
    } catch {
      setError({ kind: 'UPSTREAM_DOWN', message: '学校列表加载失败，请重试', retryable: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void load(query), 120)
    return () => clearTimeout(timer)
  }, [query])

  const choose = async (slug: string): Promise<void> => {
    setSelecting(slug)
    setError(null)
    try {
      await onSelect(slug)
    } catch {
      setError({ kind: 'INTERNAL', message: '切换学校失败，请重试', retryable: true })
    } finally {
      setSelecting(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-50">{title}</h1>
          <p className="mt-1 text-sm text-slate-400">{description}</p>
        </div>
        {onCancel ? (
          <button type="button" className={btnSecondary} onClick={onCancel}>
            取消
          </button>
        ) : null}
      </header>

      <div className="flex gap-2">
        <input
          className={inputCls}
          value={query}
          placeholder="搜索学校名称、城市或域名（如 示例 / example.edu.cn）"
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className={`${btnSecondary} shrink-0`}
          disabled={loading}
          onClick={() => void load(query)}
        >
          {loading ? '搜索中…' : '搜索'}
        </button>
      </div>

      {error ? <ErrorNotice error={error} /> : null}

      {!loading && schools.length === 0 ? (
        <Card className="text-center text-sm text-slate-400">
          没有找到匹配的学校。
          <button type="button" className={`${btnSecondary} ml-3`} onClick={() => void load(query)}>
            重试
          </button>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {schools.map((school) => {
          const isCurrent = school.slug === currentSlug
          return (
            <Card key={school.slug} className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-50">{school.name}</h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {school.shortName}
                    {school.city ? ` · ${school.city}` : ''}
                    {school.campuses.length > 0
                      ? ` · ${school.campuses.map((campus) => campus.name).join(' / ')}`
                      : ''}
                  </p>
                </div>
                {isCurrent ? <Badge tone="emerald">当前学校</Badge> : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {capabilityLabels(school.capabilities).map((label) => (
                  <Badge key={label}>{label}</Badge>
                ))}
                {school.capabilities.length === 0 ? (
                  <span className="text-xs text-slate-500">暂未开通自动查询，可用手工导入课表</span>
                ) : null}
              </div>
              {school.domains && school.domains.length > 0 ? (
                <p className="text-xs text-slate-500">{school.domains.join(' · ')}</p>
              ) : null}
              <div className="mt-auto pt-1">
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={isCurrent || selecting !== null}
                  onClick={() => void choose(school.slug)}
                >
                  {isCurrent ? '已选择' : selecting === school.slug ? '切换中…' : '确认选择'}
                </button>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
