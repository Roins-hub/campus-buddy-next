'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type { SchoolCalendar, SchoolTerm } from '@/lib/types'
import { useAdminSchools } from '@/components/useAdminSchools'

function parseHolidays(value: string): string[] {
  return value
    .split(/[\n,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function emptyTerm(): SchoolTerm {
  return { name: '', startDate: '', endDate: '', firstWeekMonday: '' }
}

export function CalendarPanel(): JSX.Element {
  const { schools, loading: schoolsLoading, error: schoolsError } = useAdminSchools()
  const [schoolId, setSchoolId] = useState('')
  const [note, setNote] = useState('')
  const [terms, setTerms] = useState<SchoolTerm[]>([])
  const [holidaysText, setHolidaysText] = useState('')
  const [updatedAt, setUpdatedAt] = useState<string | undefined>(undefined)
  const [updatedBy, setUpdatedBy] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!schoolId && schools.length > 0) {
      setSchoolId(schools[0].id)
    }
  }, [schoolId, schools])

  const loadCalendar = useCallback(async (id: string): Promise<void> => {
    if (!id) return
    setLoading(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${id}/calendar`, { cache: 'no-store' })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '加载校历失败')
        return
      }
      const body = (await response.json()) as SchoolCalendar
      setNote(body.calendarNote ?? '')
      setTerms(body.terms ?? [])
      setHolidaysText((body.holidays ?? []).join('\n'))
      setUpdatedAt(body.updatedAt)
      setUpdatedBy(body.updatedBy)
    } catch {
      setError('加载校历失败，请检查控制面是否可用')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCalendar(schoolId)
  }, [schoolId, loadCalendar])

  const updateTerm = (index: number, field: keyof SchoolTerm, value: string): void => {
    setTerms((previous) =>
      previous.map((term, current) =>
        current === index ? { ...term, [field]: value } : term
      )
    )
  }

  const removeTerm = (index: number): void => {
    setTerms((previous) => previous.filter((_, current) => current !== index))
  }

  const save = async (): Promise<void> => {
    if (!schoolId) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${schoolId}/calendar`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          calendarNote: note.trim(),
          terms: terms.map((term) => ({
            name: term.name.trim(),
            startDate: term.startDate.trim(),
            endDate: term.endDate.trim(),
            firstWeekMonday: term.firstWeekMonday.trim()
          })),
          holidays: parseHolidays(holidaysText)
        })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        const details = problem.details as { errors?: Array<{ msg?: string }> } | undefined
        const firstError = details?.errors?.[0]?.msg
        setError(
          firstError ? `${problem.message ?? '保存校历失败'}：${firstError}` : problem.message ?? '保存校历失败'
        )
        return
      }
      const body = (await response.json()) as SchoolCalendar
      setNote(body.calendarNote ?? '')
      setTerms(body.terms ?? [])
      setHolidaysText((body.holidays ?? []).join('\n'))
      setUpdatedAt(body.updatedAt)
      setUpdatedBy(body.updatedBy)
      setNotice('校历已保存；客户端下次刷新或次日生效')
    } catch {
      setError('保存校历失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const selectedSchool = schools.find((school) => school.id === schoolId)

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error || schoolsError ? <div className="error">{error ?? schoolsError}</div> : null}

      <section className="panel">
        <div className="filters">
          <div className="field" style={{ flex: '1 1 320px' }}>
            <label className="label" htmlFor="calendar-school">
              学校
            </label>
            <select
              id="calendar-school"
              className="select"
              value={schoolId}
              disabled={schoolsLoading}
              onChange={(event) => setSchoolId(event.target.value)}
            >
              {schools.length === 0 ? <option value="">暂无学校</option> : null}
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}（{school.slug}）
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn"
              disabled={loading || !schoolId}
              onClick={() => void loadCalendar(schoolId)}
            >
              {loading ? '加载中…' : '刷新校历'}
            </button>
          </div>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <span className="muted">
              {savedInfo(selectedSchool?.name, updatedAt, updatedBy)}
              保存后客户端刷新校历或次日生效（10-A2）。
            </span>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="field" style={{ marginBottom: 12 }}>
          <label className="label" htmlFor="calendar-note">
            校历备注（展示在客户端「今天」卡片，≤300 字）
          </label>
          <textarea
            id="calendar-note"
            className="textarea"
            maxLength={300}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        <div className="row between" style={{ marginBottom: 8 }}>
          <strong>学期与教学周（最多 30 个，日期格式 YYYY-MM-DD）</strong>
          <button
            type="button"
            className="btn"
            disabled={terms.length >= 30}
            onClick={() => setTerms((previous) => [...previous, emptyTerm()])}
          >
            添加学期
          </button>
        </div>
        {terms.length === 0 ? (
          <div className="empty">尚未配置学期（客户端将回退连接器校历）</div>
        ) : (
          terms.map((term, index) => (
            <article key={index} className="item">
              <div className="filters">
                <div className="field" style={{ flex: '2 1 240px' }}>
                  <label className="label" htmlFor={`term-name-${index}`}>
                    学期名称
                  </label>
                  <input
                    id={`term-name-${index}`}
                    className="input"
                    placeholder="如 2026-2027 学年第一学期"
                    value={term.name}
                    onChange={(event) => updateTerm(index, 'name', event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor={`term-start-${index}`}>
                    开始日期
                  </label>
                  <input
                    id={`term-start-${index}`}
                    className="input"
                    type="date"
                    value={term.startDate}
                    onChange={(event) => updateTerm(index, 'startDate', event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor={`term-end-${index}`}>
                    结束日期
                  </label>
                  <input
                    id={`term-end-${index}`}
                    className="input"
                    type="date"
                    value={term.endDate}
                    onChange={(event) => updateTerm(index, 'endDate', event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor={`term-monday-${index}`}>
                    第 1 周周一
                  </label>
                  <input
                    id={`term-monday-${index}`}
                    className="input"
                    type="date"
                    value={term.firstWeekMonday}
                    onChange={(event) =>
                      updateTerm(index, 'firstWeekMonday', event.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="label">&nbsp;</label>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => removeTerm(index)}
                  >
                    删除
                  </button>
                </div>
              </div>
            </article>
          ))
        )}

        <div className="field" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="calendar-holidays">
            假期日期（每行或逗号分隔，YYYY-MM-DD；保存时自动去重排序）
          </label>
          <textarea
            id="calendar-holidays"
            className="textarea"
            placeholder="2026-10-01"
            value={holidaysText}
            onChange={(event) => setHolidaysText(event.target.value)}
          />
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || loading || !schoolId}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存校历'}
          </button>
          <span className="muted">校验：学期名称唯一、startDate ≤ endDate、第 1 周周一 ≤ endDate、学期区间不重叠</span>
        </div>
      </section>
    </>
  )
}

function savedInfo(
  schoolName?: string,
  updatedAt?: string,
  updatedBy?: string
): string {
  if (!schoolName) return ''
  if (!updatedAt) return `「${schoolName}」尚未配置校历。`
  return `「${schoolName}」校历更新于 ${formatTime(updatedAt)}（${updatedBy ?? '-'}）。`
}
