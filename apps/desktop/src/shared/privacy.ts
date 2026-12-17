/** 隐私中心共享常量：用途标识、策略版本与导出格式版本（与 ADR-0010 / OpenAPI 0.4.0 对齐）。 */

export const PRIVACY_SUMMARY_PURPOSE = 'privacy_summary'
/** 隐私摘要策略版本；文案或范围变化时递增，用户需重新主动同意。 */
export const PRIVACY_SUMMARY_VERSION = '2026-12-17'
export const PRIVACY_EXPORT_FORMAT_VERSION = '1.0'
/** 注销后云端硬删残留数据的等待天数（控制面默认 30 天，仅用于界面说明）。 */
export const PRIVACY_DELETE_GRACE_DAYS = 30
