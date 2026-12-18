/** 用户自建学校 profile 落盘与按校连接器启动配置（P1-G，见 ADR-0014）。 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { resolveConnectorLaunch, type ConnectorLaunchConfig } from './launch'

export const EXAMPLE_SCHOOL_SLUG = 'example-univ'

export interface SchoolConnectorTarget {
  slug: string
  adapterAvailable: boolean
  profilePath?: string
}

/** 把控制面生成的自助适配器 profile 写入 userData/profiles/<slug>.profile.json，返回文件路径。 */
export function writeSchoolProfile(
  userDataDir: string,
  slug: string,
  profile: Record<string, unknown>
): string {
  const safeSlug = /^[a-z0-9][a-z0-9-]{1,62}$/.test(slug) ? slug : 'school'
  const dir = join(userDataDir, 'profiles')
  mkdirSync(dir, { recursive: true })
  const filePath = join(dir, `${safeSlug}.profile.json`)
  writeFileSync(filePath, `${JSON.stringify(profile, null, 2)}\n`, 'utf8')
  return filePath
}

/**
 * 按所选学校解析连接器启动配置：
 * - example-univ 保持既有默认 profile + fixture 兼容；
 * - 用户自建且有适配器 profile：仅使用写入的 profile（不带 fixture，按 egressAllowlist 访问真实学校系统）；
 * - 用户自建且无适配器：不传 profile/fixture，使连接器返回 NOT_CONFIGURED（回退手工导入与知识库/助手）。
 */
export function resolveSchoolConnectorLaunch(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  school: SchoolConnectorTarget
): ConnectorLaunchConfig {
  if (school.slug === EXAMPLE_SCHOOL_SLUG) {
    return resolveConnectorLaunch(repoRoot, env, platform)
  }
  if (school.adapterAvailable && school.profilePath) {
    return resolveConnectorLaunch(repoRoot, env, platform, {
      profilePath: school.profilePath,
      disableFixture: true
    })
  }
  return resolveConnectorLaunch(repoRoot, env, platform, {
    useDefaultExample: false,
    disableFixture: true
  })
}
