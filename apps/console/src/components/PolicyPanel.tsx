'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type { ReviewMode, SchoolModerationPolicy } from '@/lib/types'
import { useAdminSchools } from '@/components/useAdminSchools'

function parseWords(value: string): string[] {
  const result: string[] = []
  for (const raw of value.split(/[\n,，]+/)) {
    const word = raw.trim()
    if (!word) continue
    if (!result.includes(word)) result.push(word)
  }
  return result
}

export function PolicyPanel(): JSX.Element {
  const { schools, loading: schoolsLoading, error: schoolsError } = useAdminSchools()
  const [schoolId, setSchoolId] = useState('')
  const [reviewMode, setReviewMode] = useState<ReviewMode>('pre')
  const [wordsText, setWordsText] = useState('')
  const [limitText, setLimitText] = useState('')
  const [effectiveLimit, setEffectiveLimit] = useState<number | null>(null)
  const [hasOverride, setHasOverride] = useState(false)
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

  const applyPolicy = (policy: SchoolModerationPolicy): void => {
    setReviewMode(policy.reviewMode)
    setWordsText((policy.sensitiveWords ?? []).join('\n'))
    setLimitText(typeof policy.postDailyLimit === 'number' ? String(policy.postDailyLimit) : '')
    setEffectiveLimit(policy.effectivePostDailyLimit)
    setHasOverride(typeof policy.postDailyLimit === 'number')
    setUpdatedAt(policy.updatedAt)
    setUpdatedBy(policy.updatedBy)
  }

  const loadPolicy = useCallback(async (id: string): Promise<void> => {
    if (!id) return
    setLoading(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${id}/moderation-policy`, {
        cache: 'no-store'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '加载审核策略失败')
        return
      }
      const body = (await response.json()) as SchoolModerationPolicy
      applyPolicy(body)
    } catch {
      setError('加载审核策略失败，请检查控制面是否可用')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPolicy(schoolId)
  }, [schoolId, loadPolicy])

  const save = async (): Promise<void> => {
    if (!schoolId) return
    let limitValue: number | null = null
    if (limitText.trim()) {
      const parsed = Number(limitText.trim())
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
        setError('单用户发布上限需为 0～100 的整数（0 表示不限，留空表示跟随全局）')
        return
      }
      limitValue = parsed
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${schoolId}/moderation-policy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewMode,
          sensitiveWords: parseWords(wordsText),
          postDailyLimit: limitValue
        })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        const details = problem.details as { errors?: Array<{ msg?: string }> } | undefined
        const firstError = details?.errors?.[0]?.msg
        setError(
          firstError
            ? `${problem.message ?? '保存审核策略失败'}：${firstError}`
            : problem.message ?? '保存审核策略失败'
        )
        return
      }
      const body = (await response.json()) as SchoolModerationPolicy
      applyPolicy(body)
      setNotice('审核策略已保存并立即生效')
    } catch {
      setError('保存审核策略失败，请稍后重试')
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
            <label className="label" htmlFor="policy-school">
              学校
            </label>
            <select
              id="policy-school"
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
              onClick={() => void loadPolicy(schoolId)}
            >
              {loading ? '加载中…' : '刷新策略'}
            </button>
          </div>
          <div className="field" style={{ flex: '1 1 280px' }}>
            <span className="muted">
              {selectedSchool ? `「${selectedSchool.name}」` : ''}
              {updatedAt
                ? `策略更新于 ${formatTime(updatedAt)}（${updatedBy ?? '-'}）。`
                : '尚未配置学校策略，当前使用默认值。'}
            </span>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="filters">
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label className="label" htmlFor="policy-mode">
              审核模式（10-A4）
            </label>
            <select
              id="policy-mode"
              className="select"
              value={reviewMode}
              onChange={(event) => setReviewMode(event.target.value as ReviewMode)}
            >
              <option value="pre">先审后发（默认）</option>
              <option value="post">先发后审</option>
            </select>
            <span className="muted">
              {reviewMode === 'pre'
                ? '新帖与修改重提进入待审核，人工通过后发布。'
                : '新帖机审打码后立即可见，同时进入待复核队列；复核通过关闭队列项，驳回则转 rejected 并通知作者。'}
            </span>
          </div>
          <div className="field" style={{ flex: '0 1 260px' }}>
            <label className="label" htmlFor="policy-limit">
              单用户 24 小时发布上限
            </label>
            <input
              id="policy-limit"
              className="input"
              type="number"
              min={0}
              max={100}
              step={1}
              placeholder="留空 = 跟随全局默认"
              value={limitText}
              onChange={(event) => setLimitText(event.target.value)}
            />
            <span className="muted">
              0 表示不限；留空表示使用全局默认。当前生效上限：
              {effectiveLimit === null
                ? '-'
                : effectiveLimit === 0
                  ? '不限'
                  : `${effectiveLimit} 条 / 24 小时`}
              {hasOverride ? '（学校覆盖值）' : '（全局默认）'}
            </span>
          </div>
        </div>

        <div className="field" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="policy-words">
            学校自定义敏感词（每行或逗号分隔；每个 1～24 字，最多 200 个，自动去重）
          </label>
          <textarea
            id="policy-words"
            className="textarea"
            placeholder="如：校园贷"
            value={wordsText}
            onChange={(event) => setWordsText(event.target.value)}
          />
          <span className="muted">
            学校敏感词追加到内置与全局词库（权重 0.7），仅管理端可见，不通过公开学校目录返回。
          </span>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || loading || !schoolId}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存审核策略'}
          </button>
          <span className="muted">保存后立即对所选学校生效；审计记录模式、词数量与覆盖值，不记录词表全文。</span>
        </div>
      </section>
    </>
  )
}
