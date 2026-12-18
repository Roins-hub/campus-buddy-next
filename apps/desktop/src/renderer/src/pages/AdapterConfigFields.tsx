import type { JSX } from 'react'

import {
  ADAPTER_KITS,
  ADAPTER_KIT_LABELS,
  DEFAULT_FIELD_MAP,
  DEFAULT_TERM_ENCODING,
  FIELD_MAP_KEYS,
  FIELD_MAP_LABELS,
  TERM_KEYS,
  TERM_LABELS,
  type AdapterFieldMapKey,
  type AdapterKit,
  type AdapterTermKey
} from '../../../shared/adapter-config'
import type { AdapterFormState } from '../../../shared/adapter-form'
import { Select } from '../components/Select'
import { btnSecondary, inputCls } from '../ui'

interface AdapterConfigFieldsProps {
  form: AdapterFormState
  onChange: (next: AdapterFormState) => void
  disabled?: boolean
  idPrefix?: string
}

/** 自助适配器可视化配置：认证方式 / 协议族 kit / 路径 / 课表字段映射 / 学期编码。 */
export function AdapterConfigFields({
  form,
  onChange,
  disabled = false,
  idPrefix = 'adapter'
}: AdapterConfigFieldsProps): JSX.Element {
  const updateFieldMap = (key: AdapterFieldMapKey, value: string): void => {
    onChange({ ...form, fieldMap: { ...form.fieldMap, [key]: value } })
  }
  const updateTerm = (key: AdapterTermKey, value: string): void => {
    onChange({ ...form, termEncoding: { ...form.termEncoding, [key]: value } })
  }
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <p className="text-xs leading-relaxed text-slate-400">
        仅允许 https 公网域名（拒绝 IP、localhost、内网域与查询参数）；出站白名单只包含认证入口与教务根地址的主机；
        校园账号密码只在本机绑定页输入并保存在本机，不上云。保存后开通能力 = 所选认证方式 + 校历/课表/成绩/考试。
        支持正方 v9 两种协议族：HTML 页面模式与 JSON 接口模式；路径留空使用默认值，字段映射与学期编码留空回退默认。
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1 text-xs text-slate-300">
          <span>认证方式</span>
          <Select
            ariaLabel="认证方式"
            block
            disabled={disabled}
            value={form.authMode}
            options={[
              { value: 'cas', label: '统一身份认证（CAS）' },
              { value: 'jw_password', label: '教务账号密码' }
            ]}
            onChange={(value) =>
              onChange({ ...form, authMode: value as AdapterFormState['authMode'] })
            }
          />
        </div>
        <div className="flex flex-col gap-1 text-xs text-slate-300">
          <span>登录页验证码类型</span>
          <Select
            ariaLabel="验证码类型"
            block
            disabled={disabled}
            value={form.captchaType}
            options={[
              { value: 'none', label: '无需验证码' },
              { value: 'image', label: '图形验证码' },
              { value: 'slider', label: '滑块验证' },
              { value: 'sms', label: '短信验证码' }
            ]}
            onChange={(value) =>
              onChange({ ...form, captchaType: value as AdapterFormState['captchaType'] })
            }
          />
        </div>
        <div className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
          <span>教务协议族 kit</span>
          <Select
            ariaLabel="教务协议族 kit"
            block
            disabled={disabled}
            value={form.kit}
            options={ADAPTER_KITS.map((kit) => ({ value: kit, label: ADAPTER_KIT_LABELS[kit] }))}
            onChange={(value) => onChange({ ...form, kit: value as AdapterKit })}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
          认证入口地址 *
          <input
            aria-label="认证入口地址"
            className={inputCls}
            disabled={disabled}
            value={form.authEntryUrl}
            placeholder="https://ids.example.edu.cn/authserver"
            onChange={(event) => onChange({ ...form, authEntryUrl: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
          教务系统根地址 *
          <input
            aria-label="教务系统根地址"
            className={inputCls}
            disabled={disabled}
            value={form.academicBaseUrl}
            placeholder="https://jw.example.edu.cn"
            onChange={(event) => onChange({ ...form, academicBaseUrl: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300 md:col-span-2">
          课表页面/接口路径（可选，默认 /jwglxt/kbcx/xskbcx_cxXsKb.html）
          <input
            aria-label="课表页面路径"
            className={inputCls}
            disabled={disabled}
            value={form.schedulePath}
            placeholder="/jwglxt/kbcx/xskbcx_cxXsKb.html"
            onChange={(event) => onChange({ ...form, schedulePath: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          成绩页面/接口路径（可选）
          <input
            aria-label="成绩页面路径"
            className={inputCls}
            disabled={disabled}
            value={form.gradesPath}
            placeholder="/jwglxt/cjcx/cjcx_cxDgXscj.html"
            onChange={(event) => onChange({ ...form, gradesPath: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          考试页面/接口路径（可选）
          <input
            aria-label="考试页面路径"
            className={inputCls}
            disabled={disabled}
            value={form.examsPath}
            placeholder="/jwglxt/kwgl/kscx_cxXsksxxIndex.html"
            onChange={(event) => onChange({ ...form, examsPath: event.target.value })}
          />
        </label>
      </div>

      <div className="ds-reveal flex flex-col gap-2 rounded-xl border border-hairline bg-panel p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-200">课表字段映射</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              HTML 模式读取 data-&lt;字段名&gt; 属性（缺失回退逻辑名/列序）；JSON 模式读取同名字段；留空用默认。
            </p>
          </div>
          <button
            type="button"
            className={`${btnSecondary} px-2 py-1 text-xs`}
            disabled={disabled}
            onClick={() =>
              onChange({
                ...form,
                fieldMap: { ...DEFAULT_FIELD_MAP },
                termEncoding: { ...DEFAULT_TERM_ENCODING }
              })
            }
          >
            恢复默认映射与编码
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          {FIELD_MAP_KEYS.map((key) => (
            <label key={key} className="flex flex-col gap-1 text-xs text-slate-300">
              {FIELD_MAP_LABELS[key]}（{key}）
              <input
                id={`${idPrefix}-field-${key}`}
                aria-label={`字段映射-${FIELD_MAP_LABELS[key]}`}
                className={inputCls}
                disabled={disabled}
                value={form.fieldMap[key]}
                placeholder={DEFAULT_FIELD_MAP[key]}
                onChange={(event) => updateFieldMap(key, event.target.value)}
              />
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs font-medium text-slate-200">学期编码（学期 → 教务 xqm 代码）</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {TERM_KEYS.map((key) => (
            <label key={key} className="flex flex-col gap-1 text-xs text-slate-300">
              {TERM_LABELS[key]}（{key}）
              <input
                id={`${idPrefix}-term-${key}`}
                aria-label={`学期编码-${TERM_LABELS[key]}`}
                className={inputCls}
                disabled={disabled}
                inputMode="numeric"
                value={form.termEncoding[key]}
                placeholder={DEFAULT_TERM_ENCODING[key]}
                onChange={(event) => updateTerm(key, event.target.value)}
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}
