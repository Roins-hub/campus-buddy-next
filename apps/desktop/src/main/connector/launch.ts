/** 连接器子进程启动配置解析（优先使用连接器目录的 venv Python，退回 uv run）。 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface ConnectorLaunchConfig {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

export function resolveRepoRoot(appPath: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.CAMPUS_DESKTOP_REPO_ROOT) return resolve(env.CAMPUS_DESKTOP_REPO_ROOT)
  // 开发模式：appPath = <repo>/apps/desktop
  return resolve(appPath, '..', '..')
}

export function resolveConnectorLaunch(
  repoRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): ConnectorLaunchConfig {
  const connectorDir =
    env.CAMPUS_DESKTOP_CONNECTOR_DIR ?? join(repoRoot, 'apps', 'campus-connector')
  const childEnv: NodeJS.ProcessEnv = { ...env }
  if (!childEnv.CAMPUS_CONNECTOR_PROFILE) {
    childEnv.CAMPUS_CONNECTOR_PROFILE = join(
      repoRoot,
      'packages',
      'contracts',
      'school-profile',
      'examples',
      'example-univ.profile.yaml'
    )
  }
  if (!childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR) {
    childEnv.CAMPUS_CONNECTOR_FIXTURE_DIR = join(
      connectorDir,
      'tests',
      'fixtures',
      'example-univ'
    )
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
