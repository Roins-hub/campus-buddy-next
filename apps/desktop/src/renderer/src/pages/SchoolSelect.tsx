import { useEffect, useState, type FormEvent, type JSX } from 'react'

import type {
  AdapterDiagnosisInput,
  AdapterDiagnosisReport,
  SchoolCreateInput,
  SchoolCreateResult,
  SchoolItem,
  SchoolSelfAdapterConfig,
  WireError
} from '../../../shared/ipc-types'
import { AdapterConfigFields } from './AdapterConfigFields'
import {
  EMPTY_ADAPTER_FORM,
  adapterFormFromConfig,
  buildAdapterFromForm,
  type AdapterFormState
} from '../../../shared/adapter-form'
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
  /** 创建新学校后通知上层刷新学校列表（保证新学校先进入列表再被选择） */
  onSchoolsChanged?: () => Promise<void> | void
}

interface CreateFormState {
  name: string
  shortName: string
  city: string
  domains: string
  slug: string
  advanced: boolean
  adapter: AdapterFormState
}

const EMPTY_FORM: CreateFormState = {
  name: '',
  shortName: '',
  city: '',
  domains: '',
  slug: '',
  advanced: false,
  adapter: EMPTY_ADAPTER_FORM
}

function DiagnosisPanel({
  label,
  report,
  onClose
}: {
  label: string
  report: AdapterDiagnosisReport
  onClose: () => void
}): JSX.Element {
  const tone =
    report.overall === 'pass' ? 'emerald' : report.overall === 'warn' ? 'amber' : 'rose'
  const overallLabel =
    report.overall === 'pass' ? '诊断通过' : report.overall === 'warn' ? '有提醒' : '未通过'
  return (
    <Card
      className={`ds-reveal flex flex-col gap-3 ${
        report.overall === 'pass'
          ? 'border-emerald-400/30 bg-emerald-500/[0.05]'
          : report.overall === 'warn'
            ? 'border-amber-400/30 bg-amber-500/[0.05]'
            : 'border-rose-400/30 bg-rose-500/[0.05]'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-50">适配器诊断结果</h2>
            <Badge tone={tone}>{overallLabel}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{label}</p>
        </div>
        <button type="button" className="text-xs text-slate-300 hover:text-white" onClick={onClose}>
          关闭
        </button>
      </div>
      {report.capabilities && report.capabilities.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-400">将开通能力：</span>
          {capabilityLabels(report.capabilities).map((item) => (
            <Badge key={item}>{item}</Badge>
          ))}
        </div>
      ) : null}
      {report.hosts && report.hosts.length > 0 ? (
        <p className="text-xs text-slate-400">
          出站白名单：<span className="text-slate-200">{report.hosts.join(' · ')}</span>
        </p>
      ) : null}
      {report.profileVersion ? (
        <p className="text-xs text-slate-500">profile 版本：{report.profileVersion}</p>
      ) : null}
      <ul className="ds-stagger flex flex-col gap-2">
        {report.checks.map((check) => (
          <li
            key={check.id}
            className="flex items-start gap-2 rounded-lg border border-white/10 bg-slate-950/40 px-3 py-2 text-xs"
          >
            <Badge
              tone={check.status === 'pass' ? 'emerald' : check.status === 'warn' ? 'amber' : 'rose'}
            >
              {check.status === 'pass' ? '通过' : check.status === 'warn' ? '提醒' : '失败'}
            </Badge>
            <div>
              <p className="font-medium text-slate-200">{check.label}</p>
              <p className="mt-0.5 leading-relaxed text-slate-400">{check.message}</p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** 学校选择 / 切换：按名称、城市、域名搜索；支持用户自由添加自己的学校、编辑已保存的自助适配器并诊断连接。 */
export function SchoolSelect({
  initialSchools,
  currentSlug,
  title = '选择你的学校',
  description = '学校是独立的数据空间；切换学校会清空上一所学校的绑定与缓存。',
  onSelect,
  onCancel,
  onSchoolsChanged
}: SchoolSelectProps): JSX.Element {
  const api = window.campusBuddy
  const [query, setQuery] = useState('')
  const [schools, setSchools] = useState<SchoolItem[]>(initialSchools)
  const [error, setError] = useState<WireError | null>(null)
  const [loading, setLoading] = useState(false)
  const [selecting, setSelecting] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<CreateFormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<WireError | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [created, setCreated] = useState<SchoolCreateResult | null>(null)
  const [diagnosingKey, setDiagnosingKey] = useState<string | null>(null)
  const [diagnosis, setDiagnosis] = useState<{
    scope: 'form' | string
    label: string
    report: AdapterDiagnosisReport
  } | null>(null)
  const [diagnosisError, setDiagnosisError] = useState<{
    scope: 'form' | string
    error: WireError
  } | null>(null)
  // P1-I：我维护的学校与已保存适配器编辑
  const [maintainedSlugs, setMaintainedSlugs] = useState<Set<string>>(new Set())
  const [editSlug, setEditSlug] = useState<string | null>(null)
  const [editSchool, setEditSchool] = useState<SchoolItem | null>(null)
  const [editForm, setEditForm] = useState<AdapterFormState>(EMPTY_ADAPTER_FORM)
  const [editLoading, setEditLoading] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<WireError | null>(null)
  const [editNotice, setEditNotice] = useState<string | null>(null)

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

  const refreshMine = async (): Promise<void> => {
    try {
      const result = await api.school.mine()
      if (result.ok) setMaintainedSlugs(new Set(result.items.map((item) => item.slug)))
    } catch {
      // 维护学校列表加载失败不阻塞选择学校；校卡不显示编辑入口
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void load(query), 120)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    void refreshMine()
  }, [])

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

  const diagnoseForm = async (): Promise<void> => {
    setFormError(null)
    setDiagnosisError(null)
    setDiagnosis(null)
    if (!form.advanced) {
      setFormError({
        kind: 'BAD_REQUEST',
        message: '请先勾选并填写高级教务适配器配置后再诊断',
        retryable: false
      })
      return
    }
    const built = buildAdapterFromForm(form.adapter)
    if (!built.adapter) {
      setFormError({
        kind: 'BAD_REQUEST',
        message: built.error ?? '适配器配置不完整',
        retryable: false
      })
      return
    }
    const payload: AdapterDiagnosisInput = { adapter: built.adapter }
    const name = form.name.trim()
    const shortName = form.shortName.trim()
    if (name.length >= 2) payload.name = name
    if (shortName.length >= 2) payload.shortName = shortName
    setDiagnosingKey('form')
    try {
      const result = await api.school.diagnoseAdapter(payload)
      if (!result.ok || !result.report) {
        setDiagnosisError({
          scope: 'form',
          error: result.error ?? {
            kind: 'INTERNAL',
            message: '诊断失败，请稍后重试',
            retryable: true
          }
        })
        return
      }
      setDiagnosis({
        scope: 'form',
        label: name ? `添加学校配置预览：${name}` : '添加学校配置预览',
        report: result.report
      })
    } catch {
      setDiagnosisError({
        scope: 'form',
        error: { kind: 'INTERNAL', message: '诊断失败，请稍后重试', retryable: true }
      })
    } finally {
      setDiagnosingKey(null)
    }
  }

  const diagnoseSchool = async (school: SchoolItem): Promise<void> => {
    setDiagnosisError(null)
    setDiagnosis(null)
    setDiagnosingKey(school.slug)
    try {
      const result = await api.school.diagnoseAdapter({ schoolSlug: school.slug })
      if (!result.ok || !result.report) {
        setDiagnosisError({
          scope: school.slug,
          error: result.error ?? {
            kind: 'INTERNAL',
            message: '诊断失败，请稍后重试',
            retryable: true
          }
        })
        return
      }
      setDiagnosis({
        scope: school.slug,
        label: `已保存学校：${school.name}`,
        report: result.report
      })
    } catch {
      setDiagnosisError({
        scope: school.slug,
        error: { kind: 'INTERNAL', message: '诊断失败，请稍后重试', retryable: true }
      })
    } finally {
      setDiagnosingKey(null)
    }
  }

  const openEdit = async (school: SchoolItem): Promise<void> => {
    setError(null)
    setEditSlug(school.slug)
    setEditSchool(school)
    setEditNotice(null)
    setEditError(null)
    setEditForm(EMPTY_ADAPTER_FORM)
    setEditLoading(true)
    try {
      const result = await api.school.getAdapter({ schoolSlug: school.slug })
      if (!result.ok) {
        setEditError(
          result.error ?? { kind: 'INTERNAL', message: '读取适配器配置失败，请重试', retryable: true }
        )
        return
      }
      const config = result.adapter?.available ? result.adapter.config : undefined
      setEditForm(adapterFormFromConfig(config))
    } catch {
      setEditError({ kind: 'INTERNAL', message: '读取适配器配置失败，请重试', retryable: true })
    } finally {
      setEditLoading(false)
    }
  }

  const closeEdit = (): void => {
    setEditSlug(null)
    setEditSchool(null)
    setEditError(null)
    setEditNotice(null)
    setDiagnosis((current) => (current?.scope.startsWith('edit:') ? null : current))
    setDiagnosisError((current) => (current?.scope.startsWith('edit:') ? null : current))
  }

  const validateEditAdapter = (): SchoolSelfAdapterConfig | null => {
    const built = buildAdapterFromForm(editForm)
    if (!built.adapter) {
      setEditError({
        kind: 'BAD_REQUEST',
        message: built.error ?? '适配器配置不完整',
        retryable: false
      })
      return null
    }
    return built.adapter
  }

  const saveEdit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!editSlug) return
    setEditNotice(null)
    setEditError(null)
    setDiagnosis((current) => (current?.scope.startsWith('edit:') ? null : current))
    setDiagnosisError((current) => (current?.scope.startsWith('edit:') ? null : current))
    const adapter = validateEditAdapter()
    if (!adapter) return
    setEditSaving(true)
    try {
      const result = await api.school.updateAdapter({ schoolSlug: editSlug, adapter })
      if (!result.ok || !result.adapter) {
        setEditError(
          result.error ?? { kind: 'INTERNAL', message: '保存适配器配置失败，请重试', retryable: true }
        )
        return
      }
      setEditNotice(
        `已保存适配器配置（profile 版本 ${result.adapter.profileVersion ?? '—'}）；下次绑定或查询将自动使用新配置。`
      )
      await load(query)
      await refreshMine()
    } catch {
      setEditError({ kind: 'INTERNAL', message: '保存适配器配置失败，请重试', retryable: true })
    } finally {
      setEditSaving(false)
    }
  }

  const diagnoseEdit = async (): Promise<void> => {
    if (!editSlug || !editSchool) return
    const scope = `edit:${editSlug}`
    setEditNotice(null)
    setEditError(null)
    setDiagnosis((current) => (current?.scope === scope ? null : current))
    setDiagnosisError((current) => (current?.scope === scope ? null : current))
    const adapter = validateEditAdapter()
    if (!adapter) return
    setDiagnosingKey(scope)
    try {
      const payload: AdapterDiagnosisInput = {
        adapter,
        name: editSchool.name,
        shortName: editSchool.shortName
      }
      const result = await api.school.diagnoseAdapter(payload)
      if (!result.ok || !result.report) {
        setDiagnosisError({
          scope,
          error: result.error ?? {
            kind: 'INTERNAL',
            message: '诊断失败，请稍后重试',
            retryable: true
          }
        })
        return
      }
      setDiagnosis({
        scope,
        label: `编辑中的草稿配置：${editSchool.name}`,
        report: result.report
      })
    } catch {
      setDiagnosisError({
        scope,
        error: { kind: 'INTERNAL', message: '诊断失败，请稍后重试', retryable: true }
      })
    } finally {
      setDiagnosingKey(null)
    }
  }

  const submitCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setFormError(null)
    setDiagnosis(null)
    setDiagnosisError(null)
    const name = form.name.trim()
    const shortName = form.shortName.trim()
    if (name.length < 2 || shortName.length < 2) {
      setFormError({
        kind: 'BAD_REQUEST',
        message: '学校名称与简称至少 2 个字符',
        retryable: false
      })
      return
    }
    const payload: SchoolCreateInput = { name, shortName }
    if (form.city.trim()) payload.city = form.city.trim()
    if (form.slug.trim()) payload.slug = form.slug.trim().toLowerCase()
    const domains = form.domains
      .split(/[\n,，]+/)
      .map((item) => item.trim())
      .filter(Boolean)
    if (domains.length > 0) payload.domains = domains
    if (form.advanced) {
      const built = buildAdapterFromForm(form.adapter)
      if (!built.adapter) {
        setFormError({
          kind: 'BAD_REQUEST',
          message: built.error ?? '适配器配置不完整',
          retryable: false
        })
        return
      }
      payload.adapter = built.adapter
    }
    setSubmitting(true)
    try {
      const result = await api.school.create(payload)
      if (!result.ok || !result.school || !result.maintainer) {
        setFormError(
          result.error ?? {
            kind: 'INTERNAL',
            message: '创建学校失败，请稍后重试',
            retryable: true
          }
        )
        return
      }
      setCreated(result)
      setForm(EMPTY_FORM)
      setShowForm(false)
      setQuery('')
      await load('')
      await refreshMine()
      await onSchoolsChanged?.()
    } catch {
      setFormError({
        kind: 'INTERNAL',
        message: '创建学校失败，请稍后重试',
        retryable: true
      })
    } finally {
      setSubmitting(false)
    }
  }

  const createdSchool = created?.school
  const createdMaintainer = created?.maintainer
  const editScope = editSlug ? `edit:${editSlug}` : null

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold tracking-[0.18em] text-muted uppercase">
            SCHOOL DIRECTORY
          </p>
          <h1 className="mt-1.5 text-[22px] leading-7 font-semibold tracking-[-0.03em] text-ink">
            {title}
          </h1>
          <p className="mt-1 max-w-[720px] text-[12.5px] leading-relaxed text-muted">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={`${btnSecondary} h-8 px-3 text-[12px]`}
            onClick={() => {
              setShowForm((value) => !value)
              setFormError(null)
            }}
          >
            {showForm ? '收起添加表单' : '添加我的学校'}
          </button>
          {onCancel ? (
            <button
              type="button"
              className={`${btnSecondary} h-8 px-3 text-[12px]`}
              onClick={onCancel}
            >
              取消
            </button>
          ) : null}
        </div>
      </header>

      {created && createdSchool && createdMaintainer ? (
        <Card className="ds-reveal flex flex-col gap-3 border-success-border bg-success-bg">
          <div>
            <h2 className="text-base font-semibold text-emerald-200">
              已添加学校：{createdSchool.name}（{createdSchool.slug}）
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">
              学校已提交即生效进入公共目录，你已成为该校维护者。系统已自动创建绑定本校的管理台账号，
              <span className="font-medium text-amber-200">初始密码仅显示这一次，请立即保存</span>
              ；该账号可维护本校校历、知识库、审核策略与审核队列。
            </p>
          </div>
          <div className="grid gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-3 text-sm md:grid-cols-2">
            <div>
              <p className="text-xs text-slate-400">控制台登录用户名</p>
              <p className="mt-0.5 font-mono text-slate-100">{createdMaintainer.consoleUsername}</p>
            </div>
            <div>
              <p className="text-xs text-slate-400">控制台初始密码</p>
              <p className="mt-0.5 font-mono text-slate-100">
                {createdMaintainer.consolePassword}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={btnPrimary}
              disabled={selecting !== null}
              onClick={() => void choose(createdSchool.slug)}
            >
              {selecting === createdSchool.slug ? '进入中…' : '我已保存，进入学校'}
            </button>
            <span className="text-xs text-slate-400">
              进入后可继续配置校园账号绑定、手工导入课表或使用助手。
            </span>
          </div>
        </Card>
      ) : null}

      {editSlug && editSchool ? (
        <Card className="ds-reveal flex flex-col gap-4 border-info-border bg-info-bg">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-50">
                编辑适配器配置：{editSchool.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                仅本校维护者可保存；保存后 profile 版本递增，连接器下次绑定/查询自动使用新配置。
              </p>
            </div>
            <button
              type="button"
              className="text-xs text-slate-300 hover:text-white"
              onClick={closeEdit}
            >
              关闭
            </button>
          </div>
          {editLoading ? (
            <p className="text-sm text-slate-400">正在读取已保存配置…</p>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={(event) => void saveEdit(event)}>
              <AdapterConfigFields
                form={editForm}
                onChange={setEditForm}
                disabled={editSaving}
                idPrefix={`edit-${editSlug}`}
              />
              {editNotice ? (
                <p
                  role="status"
                  className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                >
                  {editNotice}
                </p>
              ) : null}
              {editError ? <ErrorNotice error={editError} /> : null}
              {diagnosis && editScope && diagnosis.scope === editScope ? (
                <DiagnosisPanel
                  label={diagnosis.label}
                  report={diagnosis.report}
                  onClose={() => setDiagnosis(null)}
                />
              ) : null}
              {diagnosisError && editScope && diagnosisError.scope === editScope ? (
                <ErrorNotice error={diagnosisError.error} />
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className={btnPrimary} disabled={editSaving}>
                  {editSaving ? '正在保存…' : '保存适配器'}
                </button>
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={editSaving || diagnosingKey !== null}
                  onClick={() => void diagnoseEdit()}
                >
                  {editScope && diagnosingKey === editScope
                    ? '正在诊断…'
                    : '测试配置并诊断连接'}
                </button>
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={editSaving}
                  onClick={closeEdit}
                >
                  取消
                </button>
                <span className="text-xs text-slate-500">
                  诊断使用当前表单草稿（未保存也可测试），不登录、不上云
                </span>
              </div>
            </form>
          )}
        </Card>
      ) : null}

      {showForm ? (
        <Card className="ds-reveal flex flex-col gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-50">添加我的学校</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              填写学校基础信息即可提交（无需平台预审）；如本校有统一身份认证/教务系统，可展开高级配置生成只读查询连接器，
              否则可先添加学校再使用 ICS/CSV 手工导入课表与知识库/助手。
            </p>
          </div>
          <form className="flex flex-col gap-4" onSubmit={(event) => void submitCreate(event)}>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                学校名称 *
                <input
                  className={inputCls}
                  value={form.name}
                  placeholder="如 示例理工大学"
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                简称 *
                <input
                  className={inputCls}
                  value={form.shortName}
                  placeholder="如 示例理工"
                  onChange={(event) => setForm({ ...form, shortName: event.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                所在城市
                <input
                  className={inputCls}
                  value={form.city}
                  placeholder="如 示例市"
                  onChange={(event) => setForm({ ...form, city: event.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                学校域名（多个用逗号分隔，可选）
                <input
                  className={inputCls}
                  value={form.domains}
                  placeholder="如 example.edu.cn"
                  onChange={(event) => setForm({ ...form, domains: event.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                自定义标识 slug（可选，小写字母/数字/连字符）
                <input
                  className={inputCls}
                  value={form.slug}
                  placeholder="留空自动生成，如 my-univ"
                  onChange={(event) => setForm({ ...form, slug: event.target.value })}
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={form.advanced}
                onChange={(event) => setForm({ ...form, advanced: event.target.checked })}
              />
              高级：配置教务适配器（可选，生成只读连接器 profile）
            </label>

            {form.advanced ? (
              <AdapterConfigFields
                form={form.adapter}
                onChange={(adapter) => setForm({ ...form, adapter })}
                disabled={submitting}
                idPrefix="create-adapter"
              />
            ) : null}

            {form.advanced ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={diagnosingKey !== null}
                  onClick={() => void diagnoseForm()}
                >
                  {diagnosingKey === 'form' ? '正在诊断…' : '测试配置并诊断连接'}
                </button>
                <span className="text-xs text-slate-500">
                  从本机只读探测登录页与教务页面，不登录、不提交凭据、不上云
                </span>
              </div>
            ) : null}

            {diagnosis && diagnosis.scope === 'form' ? (
              <DiagnosisPanel
                label={diagnosis.label}
                report={diagnosis.report}
                onClose={() => setDiagnosis(null)}
              />
            ) : null}
            {diagnosisError && diagnosisError.scope === 'form' ? (
              <ErrorNotice error={diagnosisError.error} />
            ) : null}

            {formError ? <ErrorNotice error={formError} /> : null}

            <div className="flex flex-wrap gap-2">
              <button type="submit" className={btnPrimary} disabled={submitting}>
                {submitting ? '正在创建…' : '提交并创建学校'}
              </button>
              <button
                type="button"
                className={btnSecondary}
                disabled={submitting}
                onClick={() => {
                  setShowForm(false)
                  setFormError(null)
                }}
              >
                取消
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="flex items-center gap-2 rounded-[18px] border border-hairline bg-surface p-2 shadow-ds-elevated">
        <input
          className={`${inputCls} border-transparent bg-panel shadow-none hover:border-transparent focus:border-hairline-strong`}
          value={query}
          placeholder="搜索学校名称、城市或域名（如 示例 / example.edu.cn）"
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className={`${btnSecondary} h-9 shrink-0 px-4`}
          disabled={loading}
          onClick={() => void load(query)}
        >
          {loading ? '搜索中…' : '搜索'}
        </button>
      </div>

      {error ? <ErrorNotice error={error} /> : null}

      {diagnosis && diagnosis.scope !== 'form' && !diagnosis.scope.startsWith('edit:') ? (
        <DiagnosisPanel
          label={diagnosis.label}
          report={diagnosis.report}
          onClose={() => setDiagnosis(null)}
        />
      ) : null}
      {diagnosisError &&
      diagnosisError.scope !== 'form' &&
      !diagnosisError.scope.startsWith('edit:') ? (
        <ErrorNotice error={diagnosisError.error} />
      ) : null}

      {!loading && schools.length === 0 ? (
        <Card className="text-center text-sm text-slate-400">
          没有找到匹配的学校。
          <button type="button" className={`${btnSecondary} ml-3`} onClick={() => void load(query)}>
            重试
          </button>
          <button
            type="button"
            className={`${btnSecondary} ml-2`}
            onClick={() => {
              setShowForm(true)
              setFormError(null)
            }}
          >
            添加我的学校
          </button>
        </Card>
      ) : null}

      <div className="ds-stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {schools.map((school) => {
          const isCurrent = school.slug === currentSlug
          const maintained = maintainedSlugs.has(school.slug)
          return (
            <Card
              key={school.slug}
              className="ds-lift flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-accent text-[15px] font-semibold text-accent-ink">
                    {(school.shortName || school.name).slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold tracking-tight text-ink">
                      {school.name}
                    </h2>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                      {school.shortName}
                      {school.city ? ` · ${school.city}` : ''}
                      {school.campuses.length > 0
                        ? ` · ${school.campuses.map((campus) => campus.name).join(' / ')}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {school.source === 'user' ? <Badge tone="amber">用户自建</Badge> : null}
                  {maintained ? <Badge tone="sky">我维护的</Badge> : null}
                  {isCurrent ? <Badge tone="emerald">当前学校</Badge> : null}
                </div>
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
              <div className="mt-auto flex flex-wrap gap-2 border-t border-hairline pt-3">
                <button
                  type="button"
                  className={`${btnPrimary} h-8 px-3.5 text-[12px]`}
                  disabled={isCurrent || selecting !== null}
                  onClick={() => void choose(school.slug)}
                >
                  {isCurrent ? '已选择' : selecting === school.slug ? '切换中…' : '确认选择'}
                </button>
                {maintained ? (
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    disabled={editLoading || editSaving}
                    onClick={() => void openEdit(school)}
                  >
                    {editSlug === school.slug ? '正在编辑' : '编辑适配器'}
                  </button>
                ) : null}
                {school.source === 'user' &&
                school.capabilities.some((capability) => capability.startsWith('academic.')) ? (
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    disabled={diagnosingKey !== null}
                    onClick={() => void diagnoseSchool(school)}
                  >
                    {diagnosingKey === school.slug ? '诊断中…' : '诊断适配器'}
                  </button>
                ) : null}
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
