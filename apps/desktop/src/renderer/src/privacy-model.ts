/** 隐私中心的文案与纯函数：隐私摘要口径、用途定义、同意状态判断（与 ADR-0010 对齐）。 */

import {
  PRIVACY_DELETE_GRACE_DAYS,
  PRIVACY_SUMMARY_PURPOSE,
  PRIVACY_SUMMARY_VERSION
} from '../../shared/privacy'
import type { ConsentItem } from '../../shared/ipc-types'

export {
  PRIVACY_DELETE_GRACE_DAYS,
  PRIVACY_SUMMARY_PURPOSE,
  PRIVACY_SUMMARY_VERSION
}

export const PRIVACY_POLICY_VERSION = PRIVACY_SUMMARY_VERSION

export interface PurposeDefinition {
  purpose: string
  policyVersion: string
  title: string
  description: string
  required?: boolean
}

export const PRIVACY_PURPOSES: PurposeDefinition[] = [
  {
    purpose: PRIVACY_SUMMARY_PURPOSE,
    policyVersion: PRIVACY_SUMMARY_VERSION,
    title: '隐私摘要与数据处理说明',
    description:
      '首次绑定校园账号前必须阅读并主动同意；记录你对当前版本隐私摘要的同意状态，撤回后再次绑定需重新同意。',
    required: true
  },
  {
    purpose: 'analytics_telemetry',
    policyVersion: PRIVACY_POLICY_VERSION,
    title: '匿名遥测（可选）',
    description:
      '匿名统计功能使用情况以改进产品；不包含学号、密码、成绩或课表内容，可随时撤回。',
    required: false
  },
  {
    purpose: 'cloud_orchestration',
    policyVersion: PRIVACY_POLICY_VERSION,
    title: '云端模型编排（可选）',
    description: '允许助手在需要时调用学校策略许可的云端模型；可随时撤回。',
    required: false
  }
]

export interface PrivacySummarySection {
  title: string
  points: string[]
}

/** 09-A1 隐私摘要口径：采集什么、存在哪、给谁看、怎么删。 */
export const PRIVACY_SUMMARY_SECTIONS: PrivacySummarySection[] = [
  {
    title: '采集什么',
    points: [
      '设备随机生成的设备公钥与匿名账号标识；可选绑定邮箱仅保存掩码与不可逆摘要。',
      '校园绑定仅上传随机绑定标识与掩码账号（如 20****34），不上传密码、Cookie 或完整学号。',
      '搭子广场内容与报名申请仅包含你主动填写并提交的字段。'
    ]
  },
  {
    title: '存在哪',
    points: [
      '教务数据（课表/成绩/考试）默认只保存在本机，手工导入课表按学校分文件存储，服务端不落库。',
      '本地凭据保存在操作系统钥匙串或受保护的本机会话文件中；云端只保存运行所必需的最小化数据。'
    ]
  },
  {
    title: '给谁看',
    points: [
      '其他同学仅能看到你公开的匿名昵称、自填学院与已发布搭子帖；联系方式严格按你选择的可见范围展示。',
      '管理台仅用于内容审核与审计，审计日志不记录正文全文与联系方式。'
    ]
  },
  {
    title: '怎么删',
    points: [
      '在「隐私」页可一键导出数据（JSON 文件保存到本机）或删除账号。',
      `删除账号会立即清除本机凭据与缓存、撤销云端全部会话与设备并匿名化云端内容；${PRIVACY_DELETE_GRACE_DAYS} 天后由云端清理任务硬删残留数据。`
    ]
  }
]

export function findConsent(
  items: ConsentItem[],
  purpose: string,
  policyVersion: string
): ConsentItem | undefined {
  return items.find(
    (item) => item.purpose === purpose && item.policyVersion === policyVersion
  )
}

export function isConsentGranted(
  items: ConsentItem[],
  purpose: string,
  policyVersion: string
): boolean {
  return findConsent(items, purpose, policyVersion)?.granted === true
}

export function formatDateTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}
