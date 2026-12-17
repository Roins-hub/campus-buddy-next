import { describe, expect, it } from 'vitest'

import {
  findConsent,
  formatDateTime,
  isConsentGranted,
  PRIVACY_PURPOSES,
  PRIVACY_SUMMARY_SECTIONS,
  PRIVACY_SUMMARY_VERSION
} from '../src/renderer/src/privacy-model'
import type { ConsentItem } from '../src/shared/ipc-types'

describe('隐私中心模型', () => {
  it('隐私摘要覆盖采集什么/存在哪/给谁看/怎么删四个口径', () => {
    expect(PRIVACY_SUMMARY_SECTIONS.map((section) => section.title)).toEqual([
      '采集什么',
      '存在哪',
      '给谁看',
      '怎么删'
    ])
    for (const section of PRIVACY_SUMMARY_SECTIONS) {
      expect(section.points.length).toBeGreaterThan(0)
    }
    const required = PRIVACY_PURPOSES.find((item) => item.purpose === 'privacy_summary')
    expect(required).toMatchObject({
      policyVersion: PRIVACY_SUMMARY_VERSION,
      required: true
    })
  })

  it('按用途与策略版本匹配同意记录，仅 granted=true 视为已同意', () => {
    const items: ConsentItem[] = [
      {
        id: 'c1',
        purpose: 'privacy_summary',
        policyVersion: PRIVACY_SUMMARY_VERSION,
        granted: true,
        grantedAt: '2026-12-17T10:00:00.000Z'
      },
      {
        id: 'c2',
        purpose: 'analytics_telemetry',
        policyVersion: PRIVACY_SUMMARY_VERSION,
        granted: false,
        revokedAt: '2026-12-17T10:05:00.000Z'
      }
    ]
    expect(isConsentGranted(items, 'privacy_summary', PRIVACY_SUMMARY_VERSION)).toBe(true)
    expect(isConsentGranted(items, 'privacy_summary', '2025-01-01')).toBe(false)
    expect(isConsentGranted(items, 'analytics_telemetry', PRIVACY_SUMMARY_VERSION)).toBe(false)
    expect(findConsent(items, 'analytics_telemetry', PRIVACY_SUMMARY_VERSION)?.revokedAt).toBe(
      '2026-12-17T10:05:00.000Z'
    )
  })

  it('时间格式化对空值与非法值稳定回落', () => {
    expect(formatDateTime(undefined)).toBe('—')
    expect(formatDateTime('not-a-date')).toBe('not-a-date')
    expect(formatDateTime('2026-12-17T10:00:00.000Z')).not.toBe('—')
  })
})
