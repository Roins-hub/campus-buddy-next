'use client'

import { useCallback, useEffect, useRef, useState, type JSX } from 'react'

import { formatTime, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type { KnowledgeDocListResponse, KnowledgeDocSummary, PageMeta } from '@/lib/types'
import { useAdminSchools } from '@/components/useAdminSchools'

const MAX_BYTES = 2_000_000

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export function KnowledgePanel(): JSX.Element {
  const { schools, loading: schoolsLoading, error: schoolsError } = useAdminSchools()
  const [schoolId, setSchoolId] = useState('')
  const [q, setQ] = useState('')
  const [docs, setDocs] = useState<KnowledgeDocSummary[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [title, setTitle] = useState('')
  const [filename, setFilename] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [license, setLicense] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileInputKey, setFileInputKey] = useState(0)

  useEffect(() => {
    if (!schoolId && schools.length > 0) {
      setSchoolId(schools[0].id)
    }
  }, [schoolId, schools])

  const loadDocs = useCallback(
    async (cursor?: string): Promise<void> => {
      if (!schoolId) return
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('limit', '20')
        if (q.trim()) params.set('q', q.trim())
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(
          `/api/admin/schools/${schoolId}/knowledge/docs?${params.toString()}`,
          { cache: 'no-store' }
        )
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载知识库文档失败')
          return
        }
        const body = (await response.json()) as KnowledgeDocListResponse
        setDocs(body.items)
        setPage(body.page ?? {})
      } catch {
        setError('加载知识库文档失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [q, schoolId]
  )

  useEffect(() => {
    void loadDocs()
  }, [loadDocs])

  const selectFile = (selected: File | null): void => {
    setFile(selected)
    if (selected) {
      setFilename(selected.name)
      if (!title.trim()) {
        setTitle(selected.name.replace(/\.[^.]+$/, ''))
      }
    }
  }

  const upload = async (): Promise<void> => {
    if (!schoolId) return
    if (!file) {
      setError('请先选择文件（支持 .txt/.md/.csv/.pdf）')
      return
    }
    if (!title.trim()) {
      setError('请填写文档标题')
      return
    }
    if (file.size === 0) {
      setError('文件内容为空')
      return
    }
    if (file.size > MAX_BYTES) {
      setError(`文件大小超过上限（${MAX_BYTES} 字节）`)
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const contentBase64 = arrayBufferToBase64(await file.arrayBuffer())
      const payload: Record<string, unknown> = {
        title: title.trim(),
        filename: (filename || file.name).trim(),
        contentBase64
      }
      if (sourceUrl.trim()) payload.sourceUrl = sourceUrl.trim()
      if (license.trim()) payload.license = license.trim()
      const response = await apiFetch(`/api/admin/schools/${schoolId}/knowledge/docs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '上传文档失败')
        return
      }
      const saved = (await response.json()) as KnowledgeDocSummary
      setNotice(`已上传「${saved.title}」（${saved.chunkCount} 个切片），立即可被助手检索`)
      setTitle('')
      setFilename('')
      setSourceUrl('')
      setLicense('')
      setFile(null)
      setFileInputKey((previous) => previous + 1)
      await loadDocs()
    } catch {
      setError('上传文档失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const deleteDoc = async (doc: KnowledgeDocSummary): Promise<void> => {
    if (!schoolId) return
    if (!window.confirm(`确认删除「${doc.title}」？删除后该文档将不可被检索。`)) {
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${schoolId}/knowledge/docs/${doc.id}`, {
        method: 'DELETE'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problem.message ?? '删除文档失败')
        return
      }
      setNotice(`已删除「${doc.title}」，切片已同步移除`)
      await loadDocs()
    } catch {
      setError('删除文档失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {notice ? <div className="notice">{notice}</div> : null}
      {error || schoolsError ? <div className="error">{error ?? schoolsError}</div> : null}

      <section className="panel">
        <div className="filters">
          <div className="field" style={{ flex: '1 1 320px' }}>
            <label className="label" htmlFor="knowledge-school">
              学校
            </label>
            <select
              id="knowledge-school"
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
            <label className="label" htmlFor="knowledge-q">
              搜索标题 / 文件名
            </label>
            <input
              id="knowledge-q"
              className="input"
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn"
              disabled={loading || !schoolId}
              onClick={() => void loadDocs()}
            >
              {loading ? '加载中…' : '查询'}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <strong>上传学校规章 / 办事指南</strong>
        <div className="filters" style={{ marginTop: 10 }}>
          <div className="field" style={{ flex: '1 1 220px' }}>
            <label className="label" htmlFor="knowledge-file">
              文件（.txt / .md / .csv / .pdf，≤2MB）
            </label>
            <input
              key={fileInputKey}
              id="knowledge-file"
              className="input"
              type="file"
              accept=".txt,.md,.csv,.pdf"
              onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
            />
          </div>
          <div className="field" style={{ flex: '1 1 200px' }}>
            <label className="label" htmlFor="knowledge-title">
              文档标题
            </label>
            <input
              id="knowledge-title"
              className="input"
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="field" style={{ flex: '1 1 200px' }}>
            <label className="label" htmlFor="knowledge-filename">
              文件名（用于解析扩展名）
            </label>
            <input
              id="knowledge-filename"
              className="input"
              maxLength={120}
              value={filename}
              onChange={(event) => setFilename(event.target.value)}
            />
          </div>
          <div className="field" style={{ flex: '1 1 220px' }}>
            <label className="label" htmlFor="knowledge-source">
              来源链接（可空，默认 upload://文件名）
            </label>
            <input
              id="knowledge-source"
              className="input"
              placeholder="https://..."
              value={sourceUrl}
              onChange={(event) => setSourceUrl(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="knowledge-license">
              授权说明（可空）
            </label>
            <input
              id="knowledge-license"
              className="input"
              maxLength={64}
              value={license}
              onChange={(event) => setLicense(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label">&nbsp;</label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !schoolId}
              onClick={() => void upload()}
            >
              {busy ? '处理中…' : '上传并入库'}
            </button>
          </div>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          PDF 仅支持文本型（纯标准库解析文本流与 ToUnicode）；扫描件无文本将返回 422。同校相同内容 sha256 会拒绝重复上传。
        </p>
      </section>

      <section className="panel">
        {docs.length === 0 ? (
          <div className="empty">
            {loading ? '正在加载知识库文档…' : '当前学校暂无知识库文档'}
          </div>
        ) : (
          docs.map((doc) => (
            <article key={doc.id} className="item">
              <div className="item-head">
                <div>
                  <div className="item-title">{doc.title}</div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className="badge">{doc.status === 'active' ? '生效中' : doc.status}</span>
                    <span className="badge">{doc.chunkCount} 个切片</span>
                    {doc.filename ? <span className="badge">文件：{doc.filename}</span> : null}
                    {doc.contentType ? (
                      <span className="badge">类型：{doc.contentType}</span>
                    ) : null}
                    <span className="muted">{formatTime(doc.createdAt)}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                    出处：{doc.sourceUrl}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => void deleteDoc(doc)}
                >
                  删除
                </button>
              </div>
            </article>
          ))
        )}
        <div className="pagination">
          <button
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => void loadDocs()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadDocs(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
