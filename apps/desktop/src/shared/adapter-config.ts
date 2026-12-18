/** 自助适配器协议族 kit、默认字段映射与学期编码（与 packages/contracts/openapi 0.10.0 对齐）。 */

export const ADAPTER_KITS = ['jwglxt_v9', 'jwglxt_v9_json'] as const
export type AdapterKit = (typeof ADAPTER_KITS)[number]
export const DEFAULT_ADAPTER_KIT: AdapterKit = 'jwglxt_v9'

export const FIELD_MAP_KEYS = [
  'courseName',
  'teacher',
  'weekday',
  'periods',
  'weeks',
  'location'
] as const
export type AdapterFieldMapKey = (typeof FIELD_MAP_KEYS)[number]
export type AdapterFieldMap = Partial<Record<AdapterFieldMapKey, string>>
export const DEFAULT_FIELD_MAP: Record<AdapterFieldMapKey, string> = {
  courseName: 'kcmc',
  teacher: 'xm',
  weekday: 'xqj',
  periods: 'jcs',
  weeks: 'zcd',
  location: 'cdmc'
}
export const FIELD_MAP_LABELS: Record<AdapterFieldMapKey, string> = {
  courseName: '课程名称',
  teacher: '教师',
  weekday: '星期',
  periods: '节次',
  weeks: '周次',
  location: '上课地点'
}

export const TERM_KEYS = ['1', '2', '3'] as const
export type AdapterTermKey = (typeof TERM_KEYS)[number]
export type AdapterTermEncoding = Partial<Record<AdapterTermKey, string>>
export const DEFAULT_TERM_ENCODING: Record<AdapterTermKey, string> = {
  '1': '3',
  '2': '12',
  '3': '16'
}
export const TERM_LABELS: Record<AdapterTermKey, string> = {
  '1': '第一学期',
  '2': '第二学期',
  '3': '短学期/小学期'
}

export const ADAPTER_KIT_LABELS: Record<AdapterKit, string> = {
  jwglxt_v9: '正方 v9 · HTML 页面模式',
  jwglxt_v9_json: '正方 v9 · JSON 接口模式'
}

export const DEFAULT_ADAPTER_PATHS = {
  schedule: '/jwglxt/kbcx/xskbcx_cxXsKb.html',
  grades: '/jwglxt/cjcx/cjcx_cxDgXscj.html',
  exams: '/jwglxt/kwgl/kscx_cxXsksxxIndex.html'
} as const

export function mergeFieldMap(overrides?: AdapterFieldMap): Record<AdapterFieldMapKey, string> {
  const merged = { ...DEFAULT_FIELD_MAP }
  if (!overrides) return merged
  for (const key of FIELD_MAP_KEYS) {
    const value = overrides[key]?.trim()
    if (value) merged[key] = value
  }
  return merged
}

export function mergeTermEncoding(
  overrides?: AdapterTermEncoding
): Record<AdapterTermKey, string> {
  const merged = { ...DEFAULT_TERM_ENCODING }
  if (!overrides) return merged
  for (const key of TERM_KEYS) {
    const value = overrides[key]?.trim()
    if (value) merged[key] = value
  }
  return merged
}

/** 自助适配器固定开通能力：所选认证方式 + 校历/课表/成绩/考试。 */
export function adapterCapabilities(config: {
  authMode: 'cas' | 'jw_password'
}): string[] {
  return [
    `auth.${config.authMode}`,
    'academic.calendar',
    'academic.schedule',
    'academic.grades',
    'academic.exams'
  ]
}
