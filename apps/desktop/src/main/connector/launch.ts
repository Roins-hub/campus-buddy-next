/** 连接器子进程启动配置解析（优先使用连接器目录的 venv Python，退回 uv run）。 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface ConnectorLaunchConfig {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

export interface ConnectorLaunchOptions {
  /** 指定学校 profile 文件路径（用户自建学校生成的 profile）；外部显式设置的 CAMPUS_CONNECTOR_PROFILE 优先。 */
  profilePath?: string
  /** 是否使用默认 example-univ profile + fixture；仅 false 时不注入默认示例 profile/fixture。 */
  useDefaultExample?: boolean
  /** 是否禁用默认 example-univ fixture（用户自建学校走真实网络/适配器时使用）。 */
  disableFixture?: boolean
}

export function resolveRepoRoot(appPath: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.CAMPUS_DESKTOP_REPO_ROOT) return resolve(env.CAMPUS_DESKTOP_REPO_ROOT)
  // 开发模式：appPath = <repo>/apps/desktop
  return resolve(appPath, '..', '..')
}

export function resolveConnectorLaunch(
  repoRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: ConnectorLaunchOptions = {}
): ConnectorLaunchConfig {
  const connectorDir =
    env.CAMPUS_DESKTOP_CONNECTOR_DIR ?? join(repoRoot, 'apps', 'campus-connector')
  const childEnv: NodeJS.ProcessEnv = { ...env }
  const explicitProfile = Boolean(env.CAMPUS_CONNECTOR_PROFILE)
  const explicitFixture = Boolean(env.CAMPUS_CONNECTOR_FIXTURE_DIR)
  const useDefaultExample = options.useDefaultExample !== false

  if (!explicitProfile) {
    if (options.profilePath) {
      childEnv.CAMPUS_CONNECTOR_PROFILE = options.profilePath
    } else if (useDefaultExample) {
      childEnv.CAMPUS_CONNECTOR_PROFILE = join(
        repoRoot,
        'packages',
        'contracts',
        'school-profile',
        'examples',
        'example-univ.profile.yaml'
      )
    } else {
      delete childEnv.CAMPUS_CONNECTOR_PROFILE
    }
  }
  if (!explicitFixture) {
    if (options.disableFixture) {
      delete childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR
    } else if (useDefaultExample && !options.profilePath && !explicitProfile) {
      childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR = join(
        connectorDir,
        'tests',
        'fixtures',
        'example-univ'
      )
    } else {
      delete childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR
    }
  }
  const configuredPython = env.CAMPUS_DESKTOP_CONNECTOR_PYTHON
  if (configuredPython) {
    return { command: configuredPython, args: ['-m', 'campus_connector'], cwd: connectorDir, env: childEnv }
  }
  const venvPython =
    platform === 'win32'
      ? join(connectorDir, '.venv', 'Scripts', 'python.exe')
      : join(connectorDir, '.venv', 'bin', 'python')
  if (existsSync(venvPython)) {
    return { command: venvPython, args: ['-m', 'campus_connector'], cwd: connectorDir, env: childEnv }
  }
  return { command: 'uv', args: ['run', 'python', '-m', 'campus_connector'], cwd: connectorDir, env: childEnv }
}
