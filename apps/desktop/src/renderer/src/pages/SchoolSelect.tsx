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
  authMode: 'cas' | 'jw_password'
  captchaType: 'none' | 'image' | 'slider' | 'sms'
  authEntryUrl: string
  academicBaseUrl: string
  schedulePath: string
  gradesPath: string
  examsPath: string
}

const EMPTY_FORM: CreateFormState = {
  name: '',
  shortName: '',
  city: '',
  domains: '',
  slug: '',
  advanced: false,
  authMode: 'cas',
  captchaType: 'none',
  authEntryUrl: '',
  academicBaseUrl: '',
  schedulePath: '',
  gradesPath: '',
  examsPath: ''
}

function buildAdapterFromForm(
  form: CreateFormState
): { adapter?: SchoolSelfAdapterConfig; error?: string } {
  const authEntryUrl = form.authEntryUrl.trim()
  const academicBaseUrl = form.academicBaseUrl.trim()
  if (!authEntryUrl || !academicBaseUrl) {
    return { error: '填写适配器配置时，认证入口地址与教务系统根地址均为必填' }
  }
  const adapter: SchoolSelfAdapterConfig = {
    authMode: form.authMode,
    authEntryUrl,
    academicBaseUrl,
    captchaType: form.captchaType
  }
  if (form.schedulePath.trim()) adapter.schedulePath = form.schedulePath.trim()
  if (form.gradesPath.trim()) adapter.gradesPath = form.gradesPath.trim()
  if (form.examsPath.trim()) adapter.examsPath = form.examsPath.trim()
  return { adapter }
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
      className={`flex flex-col gap-3 ${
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
      <ul className="flex flex-col gap-2">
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

/** 学校选择 / 切换：按名称、城市、域名搜索；支持用户自由添加自己的学校与可选的教务适配器配置。 */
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
    const built = buildAdapterFromForm(form)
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
      const built = buildAdapterFromForm(form)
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

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-50">{title}</h1>
          <p className="mt-1 text-sm text-slate-400">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={btnSecondary}
            onClick={() => {
              setShowForm((value) => !value)
              setFormError(null)
            }}
          >
            {showForm ? '收起添加表单' : '添加我的学校'}
          </button>
          {onCancel ? (
            <button type="button" className={btnSecondary} onClick={onCancel}>
              取消
            </button>
          ) : null}
        </div>
      </header>

      {created && createdSchool && createdMaintainer ? (
        <Card className="flex flex-col gap-3 border-emerald-400/30 bg-emerald-500/[0.06]">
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

      {showForm ? (
        <Card className="flex flex-col gap-4">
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
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <p className="text-xs leading-relaxed text-slate-400">
                  仅允许 https 公网域名（拒绝 IP、localhost、内网域与查询参数）；出站白名单只包含以下两个地址的主机；
                  校园账号密码只在本机绑定页输入并保存在本机，不上云。保存后开通能力 = 所选认证方式 + 校历/课表/成绩/考试；
                  页面路径留空时使用正方 v9 默认路径（见占位符），字段映射固定为正方 v9 默认字段（kcmc/xm/xqj/jcs/zcd/cdmc）。
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    认证方式
                    <select
                      className={inputCls}
                      value={form.authMode}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          authMode: event.target.value as CreateFormState['authMode']
                        })
                      }
                    >
                      <option value="cas">统一身份认证（CAS）</option>
                      <option value="jw_password">教务账号密码</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    登录页验证码类型
                    <select
                      className={inputCls}
                      value={form.captchaType}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          captchaType: event.target.value as CreateFormState['captchaType']
                        })
                      }
                    >
                      <option value="none">无需验证码</option>
                      <option value="image">图形验证码</option>
                      <option value="slider">滑块验证</option>
                      <option value="sms">短信验证码</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
                    认证入口地址 *
                    <input
                      className={inputCls}
                      value={form.authEntryUrl}
                      placeholder="https://ids.example.edu.cn/authserver"
                      onChange={(event) =>
                        setForm({ ...form, authEntryUrl: event.target.value })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
                    教务系统根地址 *
                    <input
                      className={inputCls}
                      value={form.academicBaseUrl}
                      placeholder="https://jw.example.edu.cn"
                      onChange={(event) =>
                        setForm({ ...form, academicBaseUrl: event.target.value })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
                    课表页面路径（可选，默认 /jwglxt/kbcx/xskbcx_cxXsKb.html）
                    <input
                      className={inputCls}
                      value={form.schedulePath}
                      placeholder="/jwglxt/kbcx/xskbcx_cxXsKb.html"
                      onChange={(event) =>
                        setForm({ ...form, schedulePath: event.target.value })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    成绩页面路径（可选）
                    <input
                      className={inputCls}
                      value={form.gradesPath}
                      placeholder="/jwglxt/cjcx/cjcx_cxDgXscj.html"
                      onChange={(event) => setForm({ ...form, gradesPath: event.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    考试页面路径（可选）
                    <input
                      className={inputCls}
                      value={form.examsPath}
                      placeholder="/jwglxt/kwgl/kscx_cxXsksxxIndex.html"
                      onChange={(event) => setForm({ ...form, examsPath: event.target.value })}
                    />
                  </label>
                </div>
              </div>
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

      {diagnosis && diagnosis.scope !== 'form' ? (
        <DiagnosisPanel
          label={diagnosis.label}
          report={diagnosis.report}
          onClose={() => setDiagnosis(null)}
        />
      ) : null}
      {diagnosisError && diagnosisError.scope !== 'form' ? (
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
                <div className="flex shrink-0 items-center gap-1.5">
                  {school.source === 'user' ? <Badge tone="amber">用户自建</Badge> : null}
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
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={isCurrent || selecting !== null}
                  onClick={() => void choose(school.slug)}
                >
                  {isCurrent ? '已选择' : selecting === school.slug ? '切换中…' : '确认选择'}
                </button>
                {school.source === 'user' &&
                school.capabilities.some((capability) => capability.startsWith('academic.')) ? (
                  <button
                    type="button"
                    className={btnSecondary}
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
