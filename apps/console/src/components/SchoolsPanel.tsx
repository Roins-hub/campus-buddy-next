'use client'

import { useCallback, useEffect, useState, type JSX } from 'react'

import { formatTime, problemText, readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type {
  AdapterAuthMode,
  AdapterCaptchaType,
  AdapterFieldMap,
  AdapterKit,
  AdapterTermEncoding,
  AdminPrincipal,
  AdminSchool,
  AdminSchoolListResponse,
  Campus,
  PageMeta,
  SchoolAdapterInfo,
  SchoolSelfAdapterConfig,
  SchoolStatus
} from '@/lib/types'

const STATUS_LABELS: Record<SchoolStatus, string> = {
  draft: '草稿',
  pilot: '试点',
  active: '启用',
  suspended: '已停用'
}

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'pilot', label: '试点' },
  { value: 'active', label: '启用' },
  { value: 'suspended', label: '已停用' }
]

interface SchoolForm {
  slug: string
  name: string
  shortName: string
  city: string
  domains: string
  campuses: string
  allowCloudOrchestration: boolean
  allowTelemetry: boolean
  allowOfflineCache: boolean
  contentRetentionDays: string
  modelAllowlist: string
  profileVersion: string
  minClient: string
  capabilities: string
  signatureRequired: boolean
  downloadUrl: string
  status: SchoolStatus
}

function splitList(value: string): string[] {
  return value
    .split(/[\n,，]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseCampuses(value: string): Campus[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[,，]/).map((part) => part.trim())
      const campus: Campus = { id: parts[0] ?? '', name: parts[1] ?? '' }
      if (parts[2]) campus.code = parts[2]
      return campus
    })
}

function emptyForm(): SchoolForm {
  return {
    slug: '',
    name: '',
    shortName: '',
    city: '',
    domains: '',
    campuses: '',
    allowCloudOrchestration: false,
    allowTelemetry: false,
    allowOfflineCache: false,
    contentRetentionDays: '',
    modelAllowlist: '',
    profileVersion: '',
    minClient: '',
    capabilities: '',
    signatureRequired: true,
    downloadUrl: '',
    status: 'draft'
  }
}

function formFromSchool(school: AdminSchool): SchoolForm {
  return {
    slug: school.slug,
    name: school.name,
    shortName: school.shortName,
    city: school.city ?? '',
    domains: (school.domains ?? []).join('\n'),
    campuses: (school.campuses ?? [])
      .map((campus) => [campus.id, campus.name, campus.code ?? ''].filter(Boolean).join(','))
      .join('\n'),
    allowCloudOrchestration: school.policy?.allowCloudOrchestration === true,
    allowTelemetry: school.policy?.allowTelemetry === true,
    allowOfflineCache: school.policy?.allowOfflineCache === true,
    contentRetentionDays:
      typeof school.policy?.contentRetentionDays === 'number'
        ? String(school.policy.contentRetentionDays)
        : '',
    modelAllowlist: (school.policy?.modelAllowlist ?? []).join(','),
    profileVersion: school.profileVersion ?? '',
    minClient: school.minClient ?? '',
    capabilities: (school.capabilities ?? []).join(','),
    signatureRequired: school.signatureRequired !== false,
    downloadUrl: '',
    status: school.status
  }
}

function policyPayload(form: SchoolForm): Record<string, unknown> | null {
  const policy: Record<string, unknown> = {
    allowCloudOrchestration: form.allowCloudOrchestration,
    allowTelemetry: form.allowTelemetry,
    allowOfflineCache: form.allowOfflineCache
  }
  if (form.contentRetentionDays.trim()) {
    policy.contentRetentionDays = Number(form.contentRetentionDays.trim())
  }
  const models = splitList(form.modelAllowlist)
  if (models.length > 0) policy.modelAllowlist = models
  return policy
}

function buildCreatePayload(form: SchoolForm): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    slug: form.slug.trim(),
    name: form.name.trim(),
    shortName: form.shortName.trim(),
    status: form.status,
    signatureRequired: form.signatureRequired
  }
  if (form.city.trim()) payload.city = form.city.trim()
  const domains = splitList(form.domains)
  if (domains.length > 0) payload.domains = domains
  const campuses = parseCampuses(form.campuses)
  if (campuses.length > 0) payload.campuses = campuses
  const policy = policyPayload(form)
  if (policy) payload.policy = policy
  if (form.profileVersion.trim()) payload.profileVersion = form.profileVersion.trim()
  if (form.minClient.trim()) payload.minClient = form.minClient.trim()
  const capabilities = splitList(form.capabilities)
  if (capabilities.length > 0) payload.capabilities = capabilities
  if (form.downloadUrl.trim()) payload.downloadUrl = form.downloadUrl.trim()
  return payload
}

function buildUpdatePayload(form: SchoolForm): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: form.name.trim(),
    shortName: form.shortName.trim(),
    city: form.city.trim(),
    domains: splitList(form.domains),
    campuses: parseCampuses(form.campuses),
    policy: policyPayload(form),
    status: form.status,
    capabilities: splitList(form.capabilities),
    signatureRequired: form.signatureRequired,
    downloadUrl: form.downloadUrl.trim()
  }
  if (form.profileVersion.trim()) payload.profileVersion = form.profileVersion.trim()
  if (form.minClient.trim()) payload.minClient = form.minClient.trim()
  return payload
}

function validateForm(form: SchoolForm, mode: 'create' | 'edit'): string | null {
  if (mode === 'create' && !/^[a-z0-9][a-z0-9-]{1,62}$/.test(form.slug.trim().toLowerCase())) {
    return 'slug 只能包含小写字母、数字与连字符（2～63 位）'
  }
  if (!form.name.trim()) return '请填写学校名称'
  if (!form.shortName.trim()) return '请填写学校简称'
  if (form.contentRetentionDays.trim()) {
    const days = Number(form.contentRetentionDays.trim())
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      return '内容保留天数需为 0～365 的整数'
    }
  }
  const campusLines = parseCampuses(form.campuses)
  if (campusLines.some((campus) => !campus.id || !campus.name)) {
    return '校区每行格式为「id,名称,编码（可选）」，id 与名称必填'
  }
  return null
}

function statusBadgeClass(status: SchoolStatus): string {
  if (status === 'suspended') return 'badge badge-risk'
  if (status === 'active') return 'badge badge-low'
  if (status === 'pilot') return 'badge badge-mid'
  return 'badge'
}

// ---------------------------------------------------------------------------
// P1-J：自建学校适配器配置（管理台维护者编辑）
// ---------------------------------------------------------------------------
interface AdapterFormState {
  authMode: AdapterAuthMode
  authEntryUrl: string
  academicBaseUrl: string
  captchaType: AdapterCaptchaType
  kit: AdapterKit
  schedulePath: string
  gradesPath: string
  examsPath: string
  fieldMap: Required<AdapterFieldMap>
  termEncoding: Required<AdapterTermEncoding>
}

const FIELD_MAP_PLACEHOLDERS: Record<keyof AdapterFieldMap, string> = {
  courseName: 'kcmc',
  teacher: 'xm',
  weekday: 'xqj',
  periods: 'jcs',
  weeks: 'zcd',
  location: 'cdmc'
}

function emptyAdapterForm(): AdapterFormState {
  return {
    authMode: 'cas',
    authEntryUrl: '',
    academicBaseUrl: '',
    captchaType: 'none',
    kit: 'jwglxt_v9',
    schedulePath: '',
    gradesPath: '',
    examsPath: '',
    fieldMap: { courseName: '', teacher: '', weekday: '', periods: '', weeks: '', location: '' },
    termEncoding: { '1': '', '2': '', '3': '' }
  }
}

function adapterFormFromConfig(config?: SchoolSelfAdapterConfig): AdapterFormState {
  if (!config) return emptyAdapterForm()
  return {
    authMode: config.authMode,
    authEntryUrl: config.authEntryUrl,
    academicBaseUrl: config.academicBaseUrl,
    captchaType: config.captchaType ?? 'none',
    kit: config.kit ?? 'jwglxt_v9',
    schedulePath: config.schedulePath ?? '',
    gradesPath: config.gradesPath ?? '',
    examsPath: config.examsPath ?? '',
    fieldMap: {
      courseName: config.fieldMap?.courseName ?? '',
      teacher: config.fieldMap?.teacher ?? '',
      weekday: config.fieldMap?.weekday ?? '',
      periods: config.fieldMap?.periods ?? '',
      weeks: config.fieldMap?.weeks ?? '',
      location: config.fieldMap?.location ?? ''
    },
    termEncoding: {
      '1': config.termEncoding?.['1'] ?? '',
      '2': config.termEncoding?.['2'] ?? '',
      '3': config.termEncoding?.['3'] ?? ''
    }
  }
}

function validateAdapterForm(form: AdapterFormState): string | null {
  if (!form.authEntryUrl.trim()) return '请填写认证入口地址（authEntryUrl）'
  if (!form.academicBaseUrl.trim()) return '请填写教务系统根地址（academicBaseUrl）'
  for (const [label, value] of [
    ['认证入口地址', form.authEntryUrl],
    ['教务系统根地址', form.academicBaseUrl]
  ] as const) {
    try {
      const parsed = new URL(value.trim())
      if (parsed.protocol !== 'https:') return `${label}必须为 https 公网地址`
      if (parsed.username || parsed.password) return `${label}不能包含用户名或密码`
    } catch {
      return `${label}格式不正确`
    }
  }
  for (const [label, value] of [
    ['课表路径', form.schedulePath],
    ['成绩路径', form.gradesPath],
    ['考试路径', form.examsPath]
  ] as const) {
    const trimmed = value.trim()
    if (!trimmed) continue
    if (!trimmed.startsWith('/') || trimmed.includes('..') || trimmed.includes('//')) {
      return `${label}必须以 / 开头且不能包含 .. 或 //`
    }
  }
  for (const [key, value] of Object.entries(form.fieldMap) as Array<[keyof AdapterFieldMap, string]>) {
    const trimmed = value.trim()
    if (trimmed && !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(trimmed)) {
      return `字段映射 ${key} 需为字母或下划线开头的 1～32 位标识符`
    }
  }
  for (const [key, value] of Object.entries(form.termEncoding) as Array<[string, string]>) {
    const trimmed = value.trim()
    if (trimmed && !/^[0-9]{1,3}$/.test(trimmed)) {
      return `学期编码 ${key} 需为 1～3 位数字`
    }
  }
  return null
}

function buildAdapterPayload(form: AdapterFormState): SchoolSelfAdapterConfig {
  const payload: SchoolSelfAdapterConfig = {
    authMode: form.authMode,
    authEntryUrl: form.authEntryUrl.trim(),
    academicBaseUrl: form.academicBaseUrl.trim(),
    captchaType: form.captchaType,
    kit: form.kit
  }
  const schedulePath = form.schedulePath.trim()
  const gradesPath = form.gradesPath.trim()
  const examsPath = form.examsPath.trim()
  if (schedulePath) payload.schedulePath = schedulePath
  if (gradesPath) payload.gradesPath = gradesPath
  if (examsPath) payload.examsPath = examsPath
  const fieldMap: AdapterFieldMap = {}
  for (const [key, value] of Object.entries(form.fieldMap) as Array<[keyof AdapterFieldMap, string]>) {
    if (value.trim()) fieldMap[key] = value.trim()
  }
  if (Object.keys(fieldMap).length > 0) payload.fieldMap = fieldMap
  const termEncoding: AdapterTermEncoding = {}
  for (const [key, value] of Object.entries(form.termEncoding) as Array<[string, string]>) {
    if (value.trim() && (key === '1' || key === '2' || key === '3')) {
      termEncoding[key] = value.trim()
    }
  }
  if (Object.keys(termEncoding).length > 0) payload.termEncoding = termEncoding
  return payload
}

export function SchoolsPanel({
  principal
}: {
  principal?: AdminPrincipal | null
}): JSX.Element {
  const canManagePlatform = principal?.role === 'platform_admin'
  const [filters, setFilters] = useState({ q: '', city: '', status: '' })
  const [schools, setSchools] = useState<AdminSchool[]>([])
  const [page, setPage] = useState<PageMeta>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<SchoolForm>(emptyForm())
  // P1-J 适配器配置编辑
  const [adapterSchool, setAdapterSchool] = useState<AdminSchool | null>(null)
  const [adapterInfo, setAdapterInfo] = useState<SchoolAdapterInfo | null>(null)
  const [adapterForm, setAdapterForm] = useState<AdapterFormState>(emptyAdapterForm())
  const [adapterLoading, setAdapterLoading] = useState(false)
  const [adapterBusy, setAdapterBusy] = useState(false)
  const [adapterError, setAdapterError] = useState<string | null>(null)
  const [adapterNotice, setAdapterNotice] = useState<string | null>(null)

  const loadSchools = useCallback(
    async (cursor?: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('limit', '20')
        if (filters.q.trim()) params.set('q', filters.q.trim())
        if (filters.city.trim()) params.set('city', filters.city.trim())
        if (filters.status) params.set('status', filters.status)
        if (cursor) params.set('cursor', cursor)
        const response = await apiFetch(`/api/admin/schools?${params.toString()}`, {
          cache: 'no-store'
        })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          setError(problem.message ?? '加载学校列表失败')
          return
        }
        const body = (await response.json()) as AdminSchoolListResponse
        setSchools(body.items)
        setPage(body.page ?? {})
      } catch {
        setError('加载学校列表失败，请检查控制面是否可用')
      } finally {
        setLoading(false)
      }
    },
    [filters]
  )

  useEffect(() => {
    void loadSchools()
  }, [loadSchools])

  const openCreate = (): void => {
    setForm(emptyForm())
    setEditingId(null)
    setEditorMode('create')
    setError(null)
    setNotice(null)
  }

  const openEdit = (school: AdminSchool): void => {
    setForm(formFromSchool(school))
    setEditingId(school.id)
    setEditorMode('edit')
    setError(null)
    setNotice(null)
  }

  const closeEditor = (): void => {
    setEditorMode('closed')
    setEditingId(null)
  }

  const submitForm = async (): Promise<void> => {
    const validation = validateForm(form, editorMode === 'create' ? 'create' : 'edit')
    if (validation) {
      setError(validation)
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const creating = editorMode === 'create'
      const response = await apiFetch(
        creating ? '/api/admin/schools' : `/api/admin/schools/${editingId}`,
        {
          method: creating ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            creating ? buildCreatePayload(form) : buildUpdatePayload(form)
          )
        }
      )
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, creating ? '新建学校失败' : '保存学校失败'))
        return
      }
      const saved = (await response.json()) as AdminSchool
      setNotice(creating ? `已新建学校「${saved.name}」` : `已保存学校「${saved.name}」`)
      closeEditor()
      await loadSchools()
    } catch {
      setError('保存学校失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const openAdapter = async (school: AdminSchool): Promise<void> => {
    setAdapterSchool(school)
    setAdapterInfo(null)
    setAdapterForm(emptyAdapterForm())
    setAdapterError(null)
    setAdapterNotice(null)
    setAdapterLoading(true)
    try {
      const response = await apiFetch(`/api/admin/schools/${school.id}/adapter`, {
        cache: 'no-store'
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setAdapterError(problemText(problem, '加载适配器配置失败'))
        return
      }
      const info = (await response.json()) as SchoolAdapterInfo
      setAdapterInfo(info)
      setAdapterForm(adapterFormFromConfig(info.config))
    } catch {
      setAdapterError('加载适配器配置失败，请检查控制面是否可用')
    } finally {
      setAdapterLoading(false)
    }
  }

  const closeAdapter = (): void => {
    setAdapterSchool(null)
    setAdapterInfo(null)
    setAdapterError(null)
    setAdapterNotice(null)
  }

  const submitAdapter = async (): Promise<void> => {
    if (!adapterSchool) return
    const validation = validateAdapterForm(adapterForm)
    if (validation) {
      setAdapterError(validation)
      return
    }
    setAdapterBusy(true)
    setAdapterError(null)
    setAdapterNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${adapterSchool.id}/adapter`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildAdapterPayload(adapterForm))
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setAdapterError(problemText(problem, '保存适配器配置失败'))
        return
      }
      const saved = (await response.json()) as SchoolAdapterInfo
      setAdapterInfo(saved)
      setAdapterForm(adapterFormFromConfig(saved.config))
      setAdapterNotice(
        `已保存「${adapterSchool.name}」适配器配置（profile ${
          saved.profileVersion ?? '未发布'
        }）；桌面端下次重新选择学校或重新诊断时生效。`
      )
      await loadSchools()
    } catch {
      setAdapterError('保存适配器配置失败，请稍后重试')
    } finally {
      setAdapterBusy(false)
    }
  }

  const toggleStatus = async (school: AdminSchool): Promise<void> => {
    const nextStatus: SchoolStatus = school.status === 'suspended' ? 'active' : 'suspended'
    if (
      nextStatus === 'suspended' &&
      !window.confirm(`确认停用「${school.name}」？停用后该校社区接口将返回 403。`)
    ) {
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await apiFetch(`/api/admin/schools/${school.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      })
      if (redirectIfUnauthorized(response)) return
      if (!response.ok) {
        const problem = await readProblem(response)
        setError(problemText(problem, '更新学校状态失败'))
        return
      }
      setNotice(
        nextStatus === 'suspended'
          ? `已停用「${school.name}」`
          : `已启用「${school.name}」`
      )
      await loadSchools()
    } catch {
      setError('更新学校状态失败，请稍后重试')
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
            <label className="label" htmlFor="schools-q">
              关键字（名称 / 简称 / slug / 城市 / 域名）
            </label>
            <input
              id="schools-q"
              className="input"
              value={filters.q}
              onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="schools-city">
              城市
            </label>
            <input
              id="schools-city"
              className="input"
              value={filters.city}
              onChange={(event) => setFilters({ ...filters, city: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="schools-status">
              状态
            </label>
            <select
              id="schools-status"
              className="select"
              value={filters.status}
              onChange={(event) => setFilters({ ...filters, status: event.target.value })}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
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
                onClick={() => void loadSchools()}
              >
                {loading ? '加载中…' : '查询'}
              </button>
              {canManagePlatform ? (
                <button type="button" className="btn btn-primary" onClick={openCreate}>
                  新建学校
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {editorMode !== 'closed' ? (
        <section className="panel">
          <div className="row between" style={{ marginBottom: 10 }}>
            <strong>{editorMode === 'create' ? '新建学校' : '编辑学校'}</strong>
            <span className="muted">
              {editorMode === 'edit'
                ? '修改 profileVersion 会新增一条 profile 记录；否则原地更新最新 profile 能力'
                : 'slug 创建后不可修改；未填写 profileVersion 时默认 0.1.0'}
            </span>
          </div>
          <div className="filters">
            {editorMode === 'create' ? (
              <div className="field">
                <label className="label" htmlFor="school-slug">
                  slug（小写字母/数字/连字符）
                </label>
                <input
                  id="school-slug"
                  className="input"
                  placeholder="如 north-tech"
                  value={form.slug}
                  onChange={(event) => setForm({ ...form, slug: event.target.value })}
                />
              </div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="school-name">
                学校名称
              </label>
              <input
                id="school-name"
                className="input"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-short">
                简称
              </label>
              <input
                id="school-short"
                className="input"
                value={form.shortName}
                onChange={(event) => setForm({ ...form, shortName: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-city">
                城市
              </label>
              <input
                id="school-city"
                className="input"
                value={form.city}
                onChange={(event) => setForm({ ...form, city: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-status">
                状态
              </label>
              <select
                id="school-status"
                className="select"
                disabled={!canManagePlatform}
                value={form.status}
                onChange={(event) =>
                  setForm({ ...form, status: event.target.value as SchoolStatus })
                }
              >
                <option value="draft">草稿</option>
                <option value="pilot">试点</option>
                <option value="active">启用</option>
                <option value="suspended">已停用</option>
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="school-profile-version">
                profile 版本
              </label>
              <input
                id="school-profile-version"
                className="input"
                placeholder="如 2027.1.0"
                value={form.profileVersion}
                onChange={(event) => setForm({ ...form, profileVersion: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-min-client">
                最低客户端版本
              </label>
              <input
                id="school-min-client"
                className="input"
                placeholder="如 1.2.0"
                value={form.minClient}
                onChange={(event) => setForm({ ...form, minClient: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-retention">
                内容保留天数（0～365，可空）
              </label>
              <input
                id="school-retention"
                className="input"
                type="number"
                min={0}
                max={365}
                value={form.contentRetentionDays}
                onChange={(event) =>
                  setForm({ ...form, contentRetentionDays: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-models">
                模型白名单（逗号分隔，可空）
              </label>
              <input
                id="school-models"
                className="input"
                value={form.modelAllowlist}
                onChange={(event) => setForm({ ...form, modelAllowlist: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="school-download-url">
                profile 下载地址（可空）
              </label>
              <input
                id="school-download-url"
                className="input"
                placeholder="https://..."
                value={form.downloadUrl}
                onChange={(event) => setForm({ ...form, downloadUrl: event.target.value })}
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label className="label" htmlFor="school-domains">
                域名（每行一个）
              </label>
              <textarea
                id="school-domains"
                className="textarea"
                value={form.domains}
                onChange={(event) => setForm({ ...form, domains: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label className="label" htmlFor="school-campuses">
                校区（每行：id,名称,编码可选）
              </label>
              <textarea
                id="school-campuses"
                className="textarea"
                placeholder="main,主校区,01"
                value={form.campuses}
                onChange={(event) => setForm({ ...form, campuses: event.target.value })}
              />
            </div>
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label className="label" htmlFor="school-capabilities">
                能力列表（逗号或换行分隔）
              </label>
              <textarea
                id="school-capabilities"
                className="textarea"
                placeholder="auth.cas,academic.schedule"
                value={form.capabilities}
                onChange={(event) => setForm({ ...form, capabilities: event.target.value })}
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <label className="row muted" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={form.allowCloudOrchestration}
                onChange={(event) =>
                  setForm({ ...form, allowCloudOrchestration: event.target.checked })
                }
              />
              允许云端模型编排
            </label>
            <label className="row muted" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={form.allowTelemetry}
                onChange={(event) => setForm({ ...form, allowTelemetry: event.target.checked })}
              />
              允许匿名遥测
            </label>
            <label className="row muted" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={form.allowOfflineCache}
                onChange={(event) =>
                  setForm({ ...form, allowOfflineCache: event.target.checked })
                }
              />
              允许离线缓存
            </label>
            <label className="row muted" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={form.signatureRequired}
                onChange={(event) =>
                  setForm({ ...form, signatureRequired: event.target.checked })
                }
              />
              要求 profile 签名
            </label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void submitForm()}
            >
              {busy ? '保存中…' : editorMode === 'create' ? '创建学校' : '保存修改'}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={closeEditor}>
              取消
            </button>
          </div>
        </section>
      ) : null}

      {adapterSchool ? (
        <section className="panel">
          <div className="row between" style={{ marginBottom: 10 }}>
            <strong>适配器配置：{adapterSchool.name}（{adapterSchool.slug}）</strong>
            <span className="muted">
              {adapterInfo?.available
                ? `当前 profile ${adapterInfo.profileVersion ?? '—'} · 能力：${
                    adapterInfo.capabilities.join('、') || '无'
                  }`
                : '尚未配置适配器'}
            </span>
          </div>
          <p className="muted" style={{ marginTop: 0, marginBottom: 12, lineHeight: 1.7 }}>
            仅支持只读查询：认证入口与教务根地址必须为 https 公网域名（egressAllowlist 由两者主机自动派生）；
            保存后能力与 profile 版本自动重新生成并写审计，桌面端维护者与连接器下次诊断/重新选校时生效。
            请确认已获得学校授权并只配置账号本人可访问的只读入口。
          </p>
          {adapterError ? (
            <div className="error" style={{ marginBottom: 12 }}>
              {adapterError}
            </div>
          ) : null}
          {adapterNotice ? (
            <div className="notice" style={{ marginBottom: 12 }}>
              {adapterNotice}
            </div>
          ) : null}
          {adapterLoading ? (
            <div className="empty">正在加载适配器配置…</div>
          ) : (
            <>
              <div className="filters">
                <div className="field">
                  <label className="label" htmlFor="adapter-auth-mode">
                    认证方式
                  </label>
                  <select
                    id="adapter-auth-mode"
                    className="select"
                    value={adapterForm.authMode}
                    onChange={(event) =>
                      setAdapterForm({
                        ...adapterForm,
                        authMode: event.target.value as AdapterAuthMode
                      })
                    }
                  >
                    <option value="cas">统一身份认证（CAS）</option>
                    <option value="jw_password">教务账号密码</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-captcha">
                    登录页验证码类型
                  </label>
                  <select
                    id="adapter-captcha"
                    className="select"
                    value={adapterForm.captchaType}
                    onChange={(event) =>
                      setAdapterForm({
                        ...adapterForm,
                        captchaType: event.target.value as AdapterCaptchaType
                      })
                    }
                  >
                    <option value="none">无需验证码</option>
                    <option value="image">图形验证码</option>
                    <option value="slider">滑块验证</option>
                    <option value="sms">短信验证码</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-kit">
                    教务协议族 kit
                  </label>
                  <select
                    id="adapter-kit"
                    className="select"
                    value={adapterForm.kit}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, kit: event.target.value as AdapterKit })
                    }
                  >
                    <option value="jwglxt_v9">正方 v9 HTML 页面解析</option>
                    <option value="jwglxt_v9_json">正方 v9 JSON 接口解析（POST 表单）</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-entry-url">
                    认证入口地址（https）
                  </label>
                  <input
                    id="adapter-entry-url"
                    className="input"
                    placeholder="https://ids.example.edu.cn/authserver"
                    value={adapterForm.authEntryUrl}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, authEntryUrl: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-academic-url">
                    教务系统根地址（https）
                  </label>
                  <input
                    id="adapter-academic-url"
                    className="input"
                    placeholder="https://jw.example.edu.cn"
                    value={adapterForm.academicBaseUrl}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, academicBaseUrl: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-schedule-path">
                    课表路径（可空，默认 /jwglxt/kbcx/xskbcx_cxXsKb.html）
                  </label>
                  <input
                    id="adapter-schedule-path"
                    className="input"
                    value={adapterForm.schedulePath}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, schedulePath: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-grades-path">
                    成绩路径（可空，默认 /jwglxt/cjcx/cjcx_cxDgXscj.html）
                  </label>
                  <input
                    id="adapter-grades-path"
                    className="input"
                    value={adapterForm.gradesPath}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, gradesPath: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="adapter-exams-path">
                    考试路径（可空，默认 /jwglxt/kwgl/kscx_cxXsksxxIndex.html）
                  </label>
                  <input
                    id="adapter-exams-path"
                    className="input"
                    value={adapterForm.examsPath}
                    onChange={(event) =>
                      setAdapterForm({ ...adapterForm, examsPath: event.target.value })
                    }
                  />
                </div>
              </div>

              <div className="row between" style={{ marginTop: 14, marginBottom: 6 }}>
                <strong>课表字段映射（可空，留空使用默认值）</strong>
                <span className="muted">
                  标准字段 → 目标字段/data 属性名（字母或下划线开头，1～32 位）
                </span>
              </div>
              <div className="filters">
                {(Object.keys(FIELD_MAP_PLACEHOLDERS) as Array<keyof AdapterFieldMap>).map(
                  (key) => (
                    <div className="field" key={key}>
                      <label className="label" htmlFor={`adapter-field-${key}`}>
                        {key}（默认 {FIELD_MAP_PLACEHOLDERS[key]}）
                      </label>
                      <input
                        id={`adapter-field-${key}`}
                        className="input"
                        placeholder={FIELD_MAP_PLACEHOLDERS[key]}
                        value={adapterForm.fieldMap[key]}
                        onChange={(event) =>
                          setAdapterForm({
                            ...adapterForm,
                            fieldMap: { ...adapterForm.fieldMap, [key]: event.target.value }
                          })
                        }
                      />
                    </div>
                  )
                )}
              </div>

              <div className="row between" style={{ marginTop: 14, marginBottom: 6 }}>
                <strong>学期编码（可空，留空使用默认值 1→3、2→12、3→16）</strong>
                <span className="muted">学期 1/2/3 → 学校系统 xqm 参数（1～3 位数字）</span>
              </div>
              <div className="filters">
                {(
                  [
                    ['1', '学期 1（默认 3）'],
                    ['2', '学期 2（默认 12）'],
                    ['3', '学期 3（默认 16）']
                  ] as Array<['1' | '2' | '3', string]>
                ).map(([key, label]) => (
                  <div className="field" key={key}>
                    <label className="label" htmlFor={`adapter-term-${key}`}>
                      {label}
                    </label>
                    <input
                      id={`adapter-term-${key}`}
                      className="input"
                      inputMode="numeric"
                      placeholder={key === '1' ? '3' : key === '2' ? '12' : '16'}
                      value={adapterForm.termEncoding[key]}
                      onChange={(event) =>
                        setAdapterForm({
                          ...adapterForm,
                          termEncoding: {
                            ...adapterForm.termEncoding,
                            [key]: event.target.value
                          }
                        })
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="row" style={{ marginTop: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={adapterBusy}
                  onClick={() => void submitAdapter()}
                >
                  {adapterBusy ? '保存中…' : '保存适配器配置'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={adapterBusy}
                  onClick={closeAdapter}
                >
                  关闭
                </button>
              </div>
            </>
          )}
        </section>
      ) : null}

      <section className="panel">
        {schools.length === 0 ? (
          <div className="empty">
            {loading ? '正在加载学校列表…' : '当前筛选条件下没有学校'}
          </div>
        ) : (
          schools.map((school) => (
            <article key={school.id} className="item">
              <div className="item-head">
                <div>
                  <div className="item-title">
                    {school.name}（{school.shortName}）{' '}
                    <span className="muted">slug: {school.slug}</span>
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className={statusBadgeClass(school.status)}>
                      {STATUS_LABELS[school.status] ?? school.status}
                    </span>
                    <span className="badge">
                      {school.source === 'user' ? '用户自建' : '平台预置'}
                    </span>
                    {school.city ? <span className="badge">{school.city}</span> : null}
                    <span className="badge">
                      profile {school.profileVersion ?? '未发布'}
                      {school.minClient ? ` / 最低客户端 ${school.minClient}` : ''}
                    </span>
                    <span className="badge">
                      {school.signatureRequired ? '要求签名' : '示例未签名'}
                    </span>
                    <span className="muted">更新于 {formatTime(school.updatedAt)}</span>
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>
                    学校 ID：{school.id}
                  </div>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || adapterBusy}
                    onClick={() => void openAdapter(school)}
                  >
                    适配器配置
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => openEdit(school)}
                  >
                    编辑
                  </button>
                  {canManagePlatform ? (
                    <button
                      type="button"
                      className={school.status === 'suspended' ? 'btn btn-primary' : 'btn btn-warn'}
                      disabled={busy}
                      onClick={() => void toggleStatus(school)}
                    >
                      {school.status === 'suspended' ? '启用' : '停用'}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="item-body">
                <div className="row">
                  <span className="badge">
                    云端编排：{school.policy?.allowCloudOrchestration ? '开' : '关'}
                  </span>
                  <span className="badge">遥测：{school.policy?.allowTelemetry ? '开' : '关'}</span>
                  <span className="badge">
                    离线缓存：{school.policy?.allowOfflineCache ? '开' : '关'}
                  </span>
                  {typeof school.policy?.contentRetentionDays === 'number' ? (
                    <span className="badge">
                      内容保留 {school.policy.contentRetentionDays} 天
                    </span>
                  ) : null}
                  {school.policy?.modelAllowlist && school.policy.modelAllowlist.length > 0 ? (
                    <span className="badge">
                      模型白名单：{school.policy.modelAllowlist.join(', ')}
                    </span>
                  ) : null}
                </div>
                <div className="muted">
                  域名：{school.domains.length > 0 ? school.domains.join('、') : '未配置'}｜校区：
                  {school.campuses.length > 0
                    ? school.campuses
                        .map(
                          (campus) =>
                            `${campus.name}（${campus.id}${campus.code ? `/${campus.code}` : ''}）`
                        )
                        .join('、')
                    : '未配置'}
                </div>
                <div className="chips">
                  {school.capabilities.length > 0 ? (
                    school.capabilities.map((item) => (
                      <span key={item} className="chip">
                        {item}
                      </span>
                    ))
                  ) : (
                    <span className="muted">尚未配置能力列表</span>
                  )}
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
            onClick={() => void loadSchools()}
          >
            刷新 / 第一页
          </button>
          <button
            type="button"
            className="btn"
            disabled={loading || !page.hasMore || !page.nextCursor}
            onClick={() => void loadSchools(page.nextCursor)}
          >
            下一页
          </button>
        </div>
      </section>
    </>
  )
}
