/** 自助适配器表单状态与配置转换（纯函数，供桌面端表单与测试共用；见 ADR-0016）。 */

import type { SchoolSelfAdapterConfig } from './ipc-types'
import {
  DEFAULT_ADAPTER_KIT,
  DEFAULT_FIELD_MAP,
  DEFAULT_TERM_ENCODING,
  FIELD_MAP_KEYS,
  FIELD_MAP_LABELS,
  TERM_KEYS,
  TERM_LABELS,
  type AdapterFieldMapKey,
  type AdapterKit,
  type AdapterTermKey
} from './adapter-config'

export interface AdapterFormState {
  authMode: 'cas' | 'jw_password'
  captchaType: 'none' | 'image' | 'slider' | 'sms'
  authEntryUrl: string
  academicBaseUrl: string
  kit: AdapterKit
  schedulePath: string
  gradesPath: string
  examsPath: string
  fieldMap: Record<AdapterFieldMapKey, string>
  termEncoding: Record<AdapterTermKey, string>
}

export const EMPTY_ADAPTER_FORM: AdapterFormState = {
  authMode: 'cas',
  captchaType: 'none',
  authEntryUrl: '',
  academicBaseUrl: '',
  kit: DEFAULT_ADAPTER_KIT,
  schedulePath: '',
  gradesPath: '',
  examsPath: '',
  fieldMap: { ...DEFAULT_FIELD_MAP },
  termEncoding: { ...DEFAULT_TERM_ENCODING }
}

const FIELD_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/
const TERM_CODE_RE = /^[0-9]{1,3}$/

/** 将已保存的适配器配置转成表单状态（字段映射/学期编码未覆盖的键回填默认值）。 */
export function adapterFormFromConfig(config?: SchoolSelfAdapterConfig): AdapterFormState {
  if (!config) {
    return {
      ...EMPTY_ADAPTER_FORM,
      fieldMap: { ...DEFAULT_FIELD_MAP },
      termEncoding: { ...DEFAULT_TERM_ENCODING }
    }
  }
  return {
    authMode: config.authMode,
    captchaType: config.captchaType ?? 'none',
    authEntryUrl: config.authEntryUrl,
    academicBaseUrl: config.academicBaseUrl,
    kit: config.kit ?? DEFAULT_ADAPTER_KIT,
    schedulePath: config.schedulePath ?? '',
    gradesPath: config.gradesPath ?? '',
    examsPath: config.examsPath ?? '',
    fieldMap: { ...DEFAULT_FIELD_MAP, ...(config.fieldMap ?? {}) },
    termEncoding: { ...DEFAULT_TERM_ENCODING, ...(config.termEncoding ?? {}) }
  }
}

/** 表单转控制面配置：必填/格式前端预校验；字段映射与学期编码仅在与默认值不同时写入覆盖项。 */
export function buildAdapterFromForm(
  form: AdapterFormState
): { adapter?: SchoolSelfAdapterConfig; error?: string } {
  const authEntryUrl = form.authEntryUrl.trim()
  const academicBaseUrl = form.academicBaseUrl.trim()
  if (!authEntryUrl || !academicBaseUrl) {
    return { error: '填写适配器配置时，认证入口地址与教务系统根地址均为必填' }
  }
  if (!/^https:\/\//i.test(authEntryUrl) || !/^https:\/\//i.test(academicBaseUrl)) {
    return { error: '认证入口地址与教务系统根地址必须为 https:// 开头的公网域名' }
  }
  const adapter: SchoolSelfAdapterConfig = {
    authMode: form.authMode,
    authEntryUrl,
    academicBaseUrl,
    captchaType: form.captchaType,
    kit: form.kit
  }
  if (form.schedulePath.trim()) adapter.schedulePath = form.schedulePath.trim()
  if (form.gradesPath.trim()) adapter.gradesPath = form.gradesPath.trim()
  if (form.examsPath.trim()) adapter.examsPath = form.examsPath.trim()

  const fieldMap: Partial<Record<AdapterFieldMapKey, string>> = {}
  for (const key of FIELD_MAP_KEYS) {
    const raw = form.fieldMap[key].trim()
    if (!raw) continue
    if (!FIELD_NAME_RE.test(raw)) {
      return {
        error: `字段映射「${FIELD_MAP_LABELS[key]}」需为字母或下划线开头、仅含字母数字下划线的 1～32 位标识符`
      }
    }
    if (raw !== DEFAULT_FIELD_MAP[key]) fieldMap[key] = raw
  }
  if (Object.keys(fieldMap).length > 0) adapter.fieldMap = fieldMap

  const termEncoding: Partial<Record<AdapterTermKey, string>> = {}
  for (const key of TERM_KEYS) {
    const raw = form.termEncoding[key].trim()
    if (!raw) continue
    if (!TERM_CODE_RE.test(raw)) {
      return { error: `学期编码「${TERM_LABELS[key]}」需为 1～3 位数字` }
    }
    if (raw !== DEFAULT_TERM_ENCODING[key]) termEncoding[key] = raw
  }
  if (Object.keys(termEncoding).length > 0) adapter.termEncoding = termEncoding
  return { adapter }
}
