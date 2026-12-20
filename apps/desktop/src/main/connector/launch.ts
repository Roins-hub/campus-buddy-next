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

/**
 * 解析内置 Python 侧车目录（安装包 extraResources/sidecar）。
 * 优先级：环境变量 CAMPUS_DESKTOP_SIDECAR_DIR > Electron process.resourcesPath/sidecar；
 * 开发/测试环境两者都不存在时返回 undefined，走仓库内 venv / uv。
 */
export function resolveSidecarRoot(
  env: NodeJS.ProcessEnv = process.env,
  resourcesPath?: string
): string | undefined {
  if (env.CAMPUS_DESKTOP_SIDECAR_DIR) return resolve(env.CAMPUS_DESKTOP_SIDECAR_DIR)
  const fromProcess = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const base = resourcesPath ?? fromProcess
  return base ? join(base, 'sidecar') : undefined
}

export function resolveConnectorLaunch(
  repoRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: ConnectorLaunchOptions = {}
): ConnectorLaunchConfig {
  const sidecarRoot = resolveSidecarRoot(env)
  const bundledExeName = platform === 'win32' ? 'campus-connector.exe' : 'campus-connector'
  const bundledDir = sidecarRoot ? join(sidecarRoot, 'connector') : undefined
  const bundledExe = bundledDir ? join(bundledDir, bundledExeName) : undefined
  // 显式指定连接器目录/解释器时优先按源码运行；否则安装包内置侧车优先于 venv/uv
  const useBundled = Boolean(
    bundledExe && existsSync(bundledExe) && !env.CAMPUS_DESKTOP_CONNECTOR_DIR
  )
  const connectorDir =
    env.CAMPUS_DESKTOP_CONNECTOR_DIR ??
    (useBundled && bundledDir ? bundledDir : join(repoRoot, 'apps', 'campus-connector'))
  const childEnv: NodeJS.ProcessEnv = { ...env }
  const explicitProfile = Boolean(env.CAMPUS_CONNECTOR_PROFILE)
  const explicitFixture = Boolean(env.CAMPUS_CONNECTOR_FIXTURE_DIR)
  const useDefaultExample = options.useDefaultExample !== false

  if (!explicitProfile) {
    if (options.profilePath) {
      childEnv.CAMPUS_CONNECTOR_PROFILE = options.profilePath
    } else if (useDefaultExample) {
      childEnv.CAMPUS_CONNECTOR_PROFILE =
        useBundled && sidecarRoot
          ? join(sidecarRoot, 'contracts', 'example-univ.profile.yaml')
          : join(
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
      childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR =
        useBundled && sidecarRoot
          ? join(sidecarRoot, 'fixtures', 'example-univ')
          : join(connectorDir, 'tests', 'fixtures', 'example-univ')
    } else {
      delete childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR
    }
  }
  const configuredPython = env.CAMPUS_DESKTOP_CONNECTOR_PYTHON
  if (configuredPython) {
    return { command: configuredPython, args: ['-m', 'campus_connector'], cwd: connectorDir, env: childEnv }
  }
  if (useBundled && bundledExe) {
    return { command: bundledExe, args: [], cwd: connectorDir, env: childEnv }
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
