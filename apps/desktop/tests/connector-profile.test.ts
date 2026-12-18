import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { resolveConnectorLaunch } from '../src/main/connector/launch'
import {
  resolveSchoolConnectorLaunch,
  writeSchoolProfile
} from '../src/main/connector/profile-files'

const cleanupList: Array<() => void> = []

afterEach(() => {
  while (cleanupList.length > 0) cleanupList.pop()?.()
})

const REPO_ROOT = resolve(__dirname, '..', '..', '..')

describe('P1-G 按学校动态配置连接器 profile', () => {
  it('example-univ 保持默认示例 profile 与 fixture 兼容', () => {
    const launch = resolveSchoolConnectorLaunch(REPO_ROOT, {}, 'linux', {
      slug: 'example-univ',
      adapterAvailable: false
    })
    expect(launch.env.CAMPUS_CONNECTOR_PROFILE).toBe(
      join(
        REPO_ROOT,
        'packages',
        'contracts',
        'school-profile',
        'examples',
        'example-univ.profile.yaml'
      )
    )
    expect(launch.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBe(
      join(REPO_ROOT, 'apps', 'campus-connector', 'tests', 'fixtures', 'example-univ')
    )
    expect(launch.cwd).toBe(join(REPO_ROOT, 'apps', 'campus-connector'))
  })

  it('用户自建学校有适配器时仅使用生成的 profile 且禁用 fixture', () => {
    const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-profile-'))
    cleanupList.push(() => rmSync(dir, { recursive: true, force: true }))
    const profilePath = writeSchoolProfile(dir, 'self-univ', {
      schemaVersion: 1,
      profileVersion: '2026.12.1',
      school: { id: 'self-univ', name: '自建大学', shortName: '自建大' },
      egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
    })
    const saved = JSON.parse(readFileSync(profilePath, 'utf8')) as Record<string, any>
    expect(saved).toMatchObject({
      schemaVersion: 1,
      profileVersion: '2026.12.1',
      school: { id: 'self-univ', name: '自建大学' }
    })
    expect(profilePath.endsWith(join('profiles', 'self-univ.profile.json'))).toBe(true)

    const launch = resolveSchoolConnectorLaunch(REPO_ROOT, {}, 'linux', {
      slug: 'self-univ',
      adapterAvailable: true,
      profilePath
    })
    expect(launch.env.CAMPUS_CONNECTOR_PROFILE).toBe(profilePath)
    expect(launch.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBeUndefined()
  })

  it('用户自建学校无适配器时不传 profile 与 fixture（连接器返回 NOT_CONFIGURED）', () => {
    const launch = resolveSchoolConnectorLaunch(REPO_ROOT, {}, 'linux', {
      slug: 'manual-univ',
      adapterAvailable: false
    })
    expect(launch.env.CAMPUS_CONNECTOR_PROFILE).toBeUndefined()
    expect(launch.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBeUndefined()
  })

  it('显式环境变量覆盖优先，默认 resolveConnectorLaunch 行为不变', () => {
    const base = resolveConnectorLaunch(
      REPO_ROOT,
      { CAMPUS_CONNECTOR_PROFILE: '/explicit/profile.yaml' },
      'linux'
    )
    expect(base.env.CAMPUS_CONNECTOR_PROFILE).toBe('/explicit/profile.yaml')
    expect(base.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBeUndefined()

    const override = resolveSchoolConnectorLaunch(
      REPO_ROOT,
      {
        CAMPUS_CONNECTOR_PROFILE: '/explicit/profile.yaml',
        CAMPUS_CONNECTOR_FIXTURE_DIR: '/explicit/fixtures'
      },
      'linux',
      { slug: 'self-univ', adapterAvailable: true, profilePath: '/generated/profile.json' }
    )
    expect(override.env.CAMPUS_CONNECTOR_PROFILE).toBe('/explicit/profile.yaml')
    expect(override.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBe('/explicit/fixtures')

    const configuredPython = resolveConnectorLaunch(
      REPO_ROOT,
      { CAMPUS_DESKTOP_CONNECTOR_PYTHON: '/custom/python' },
      'linux'
    )
    expect(configuredPython.command).toBe('/custom/python')
    expect(configuredPython.args).toEqual(['-m', 'campus_connector'])
  })

  it('非法 slug 写入 profile 时回退安全文件名', () => {
    const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-profile-'))
    cleanupList.push(() => rmSync(dir, { recursive: true, force: true }))
    const profilePath = writeSchoolProfile(dir, '../evil', { schemaVersion: 1 })
    expect(profilePath.endsWith(join('profiles', 'school.profile.json'))).toBe(true)
  })
})
