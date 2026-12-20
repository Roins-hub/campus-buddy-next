'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, problemText, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type {
  DesktopRelease,
  DesktopReleaseListResponse,
  PageMeta,
  ReleaseArch,
  ReleaseChannel,
  ReleasePlatform,
  ReleaseStatus
} from '@/lib/types'

const PLATFORMS: ReleasePlatform[] = ['win32', 'darwin', 'linux']
const ARCHES: ReleaseArch[] = ['x64', 'arm64']
const CHANNELS: ReleaseChannel[] = ['stable', 'beta']
const STATUSES: ReleaseStatus[] = ['active', 'revoked']

interface ReleaseForm {
  platform: ReleasePlatform
  arch: ReleaseArch
  channel: ReleaseChannel
  version: string
  downloadUrl: string
  sha256: string
  signature: string
  sizeBytes: string
  rolloutPercent: string
  releaseNotes: string
}

function emptyForm(): ReleaseForm {
  return {
    platform: 'win32',
    arch: 'x64',
    channel: 'stable',
    version: '',
    downloadUrl: '',
    sha256: '',
    signature: '',
    sizeBytes: '',
    rolloutPercent: '100',
    releaseNotes: ''
  }
}

export function ReleasePanel(): JSX.Element {
  const [filters, setFilters] = useState({
    platform: '',
    arch: '',
    channel: '',
    status: ''
  })
  const [releases, setReleases] = useState<DesktopRelease[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<ReleaseForm>(emptyForm())
  const [showForm, setShowForm] = useState(false)

  const loadReleases = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('limit', '20')
        if (filters.platform) params.set('platform', filters.platform)
        if (filters.arch) params.set('arch', filters.arch)
        if (filters.channel) params.set('channel', filters.channel)
        if (filters.status) params.set('status', filters.status)
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(`/api/admin/desktop-releases?${params.toString()}`, {
          cache: 'no-store'
        })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载发布记录失败')
          return
        }
        const body = (await response.json()) as DesktopReleaseListResponse
        setReleases(body.items)
        setPage(body.page ?? {})
      } catch {
        setError('加载发布记录失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [filters]
  )

  useEffect(() => {
    void loadReleases()
  }, [loadReleases])

  const publish = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    const rollout = Number(form.rolloutPercent.trim())
    if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) {
      setError('灰度比例需为 0～100 的整数')
      return
    }
    const payload: Record<string, unknown> = {
      platform: form.platform,
      arch: form.arch,
      channel: form.channel,
      version: form.version.trim(),
      downloadUrl: form.downloadUrl.trim(),
      sha256: form.sha256.trim(),
      signature: form.signature.trim(),
      rolloutPercent: rollout
    }
    if (form.sizeBytes.trim()) {
      const size = Number(form.sizeBytes.trim())
      if (!Number.isInteger(size) || size < 1) {
        setError('安装包大小需为正整数（字节）')
        return
      }
      payload.sizeBytes = size
    }
    if (form.releaseNotes.trim()) payload.releaseNotes = form.releaseNotes.trim()
    setBusy(true)
    try {
      const response = await apiFetch('/api/admin/desktop-releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '发布失败'))
        return
      }
      const saved = (await response.json()) as DesktopRelease
      setNotice(`已发布 ${saved.platform}/${saved.arch} ${saved.version}（${saved.channel}）`)
      setForm(emptyForm())
      setShowForm(false)
      await loadReleases()
    } catch {
      setError('发布失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const patchRelease = async (release: DesktopRelease, body: Record<string, unknown>): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/desktop-releases/${release.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '更新发布记录失败'))
        return
      }
      setNotice(`已更新 ${release.version}（${release.channel}）`)
      await loadReleases()
    } catch {
      setError('更新发布记录失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const adjustRollout = (release: DesktopRelease): void => {
    const input = window.prompt('输入灰度比例（0～100）', String(release.rolloutPercent))
    if (input === null) return
    const value = Number(input.trim())
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      setError('灰度比例需为 0～100 的整数')
      return
    }
    void patchRelease(release, { rolloutPercent: value })
  }

  const toggleStatus = (release: DesktopRelease): void => {
    const next: ReleaseStatus = release.status === 'active' ? 'revoked' : 'active'
    if (next === 'revoked' && !window.confirm(`确认撤销发布 ${release.version}？`)) return
    void patchRelease(release, { status: next })
  }

  const rollback = async (release: DesktopRelease): Promise<void> => {
    if (!window.confirm(`确认回滚 ${release.version}（${release.channel}）？客户端下次检查更新将回退到较低有效版本。`)) {
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/desktop-releases/${release.id}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '回滚失败'))
        return
      }
      setNotice(`已回滚 ${release.version}（${release.channel}）`)
      await loadReleases()
    } catch {
      setError('回滚失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="error">{error}</div> : null}

      <section className="panel">
        <div className="filters">
          <div className="field">
            <label className="label" htmlFor="release-platform">
              平台
            </label>
            <select
              id="release-platform"
              className="select"
              value={filters.platform}
              onChange={(event) => setFilters({ ...filters, platform: event.target.value })}
            >
              <option value="">全部</option>
              {PLATFORMS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="release-arch">
              架构
            </label>
            <select
              id="release-arch"
              className="select"
              value={filters.arch}
              onChange={(event) => setFilters({ ...filters, arch: event.target.value })}
            >
              <option value="">全部</option>
              {ARCHES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="release-channel">
              渠道
            </label>
            <select
              id="release-channel"
              className="select"
              value={filters.channel}
              onChange={(event) => setFilters({ ...filters, channel: event.target.value })}
            >
              <option value="">全部</option>
              {CHANNELS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="release-status">
              状态
            </label>
            <select
              id="release-status"
              className="select"
              value={filters.status}
              onChange={(event) => setFilters({ ...filters, status: event.target.value })}
            >
              <option value="">全部</option>
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item === 'active' ? '生效中' : '已撤销'}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={loading}
                onClick={() => void loadReleases()}
              >
                {loading ? '加载中…' : '查询'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setShowForm((previous) => !previous)
                  setForm(emptyForm())
                }}
              >
                {showForm ? '收起发布表单' : '发布新版本'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {showForm ? (
        <section className="panel">
          <strong>发布桌面端版本（需先通过签名脚本生成签名清单）</strong>
          <div className="filters" style={{ marginTop: 10 }}>
            <div className="field">
              <label className="label" htmlFor="release-form-platform">
                平台
              </label>
              <select
                id="release-form-platform"
                className="select"
                value={form.platform}
                onChange={(event) =>
                  setForm({ ...form, platform: event.target.value as ReleasePlatform })
                }
              >
                {PLATFORMS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="release-form-arch">
                架构
              </label>
              <select
                id="release-form-arch"
                className="select"
                value={form.arch}
                onChange={(event) => setForm({ ...form, arch: event.target.value as ReleaseArch })}
              >
                {ARCHES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="release-form-channel">
                渠道
              </label>
              <select
                id="release-form-channel"
                className="select"
                value={form.channel}
                onChange={(event) =>
                  setForm({ ...form, channel: event.target.value as ReleaseChannel })
                }
              >
                {CHANNELS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="release-form-version">
                版本（semver）
              </label>
              <input
                id="release-form-version"
                className="input"
                placeholder="如 0.2.0 或 0.2.0-beta.1"
                value={form.version}
                onChange={(event) => setForm({ ...form, version: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 280px' }}>
              <label className="label" htmlFor="release-form-url">
                下载地址（https）
              </label>
              <input
                id="release-form-url"
                className="input"
                placeholder="https://downloads.example.com/..."
                value={form.downloadUrl}
                onChange={(event) => setForm({ ...form, downloadUrl: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 280px' }}>
              <label className="label" htmlFor="release-form-sha">
                sha256（64 位小写十六进制）
              </label>
              <input
                id="release-form-sha"
                className="input"
                value={form.sha256}
                onChange={(event) => setForm({ ...form, sha256: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 320px' }}>
              <label className="label" htmlFor="release-form-signature">
                Ed25519 签名（base64）
              </label>
              <input
                id="release-form-signature"
                className="input"
                value={form.signature}
                onChange={(event) => setForm({ ...form, signature: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="release-form-size">
                安装包大小（字节，可空）
              </label>
              <input
                id="release-form-size"
                className="input"
                type="number"
                min={1}
                value={form.sizeBytes}
                onChange={(event) => setForm({ ...form, sizeBytes: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="release-form-rollout">
                灰度比例（0～100）
              </label>
              <input
                id="release-form-rollout"
                className="input"
                type="number"
                min={0}
                max={100}
                value={form.rolloutPercent}
                onChange={(event) => setForm({ ...form, rolloutPercent: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 320px' }}>
              <label className="label" htmlFor="release-form-notes">
                更新说明（可空）
              </label>
              <input
                id="release-form-notes"
                className="input"
                maxLength={500}
                value={form.releaseNotes}
                onChange={(event) => setForm({ ...form, releaseNotes: event.target.value })}
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void publish()}
            >
              {busy ? '发布中…' : '确认发布'}
            </button>
            <span className="muted">
              签名原文规范见 ADR-0012；未配置公钥或签名不匹配时桌面端不会提示更新。
            </span>
          </div>
        </section>
      ) : null}

      <section className="panel">
        {releases.length === 0 ? (
          <div className="empty">
            {loading ? '正在加载发布记录…' : '当前筛选条件下没有发布记录'}
          </div>
        ) : (
          releases.map((release) => (
            <article key={release.id} className="item">
              <div className="item-head">
                <div>
                  <div className="item-title">
                    {release.version} · {release.channel} · {release.platform}/{release.arch}
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span
                      className={
                        release.status === 'active' ? 'badge badge-low' : 'badge badge-risk'
                      }
                    >
                      {release.status === 'active' ? '生效中' : '已撤销'}
                    </span>
                    <span className="badge">灰度 {release.rolloutPercent}%</span>
                    {typeof release.sizeBytes === 'number' ? (
                      <span className="badge">{release.sizeBytes} 字节</span>
                    ) : null}
                    <span className="muted">
                      发布于 {formatTime(release.publishedAt)}
                      {release.publishedBy ? `（${release.publishedBy}）` : ''}
                    </span>
                  </div>
                  <div className="muted" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                    下载地址：{release.downloadUrl}
                  </div>
                  <div className="muted" style={{ marginTop: 2, wordBreak: 'break-all' }}>
                    sha256：{release.sha256}
                  </div>
                  {release.releaseNotes ? (
                    <p className="item-preview">更新说明：{release.releaseNotes}</p>
                  ) : null}
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => adjustRollout(release)}
                  >
                    调整灰度
                  </button>
                  <button
                    type="button"
                    className={release.status === 'active' ? 'btn btn-warn' : 'btn btn-primary'}
                    disabled={busy}
                    onClick={() => toggleStatus(release)}
                  >
                    {release.status === 'active' ? '撤销发布' : '重新启用'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy || release.status === 'revoked'}
                    onClick={() => void rollback(release)}
                  >
                    回滚
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
        <div className="pagination">
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadReleases()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadReleases(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
