import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { resolveAgentRuntimeLaunch } from '../src/main/chat/runtime-process'
import { resolveConnectorLaunch, resolveSidecarRoot } from '../src/main/connector/launch'
import { resolveSchoolConnectorLaunch } from '../src/main/connector/profile-files'

const cleanupList: Array<() => void> = []
const REPO_ROOT = resolve(__dirname, '..', '..', '..')

afterEach(() => {
  while (cleanupList.length > 0) cleanupList.pop()?.()
})

function makeSidecar(): string {
  const dir = mkdtempSync(join(tmpdir(), 'campus-sidecar-'))
  cleanupList.push(() => rmSync(dir, { recursive: true, force: true }))
  const connectorDir = join(dir, 'connector')
  const runtimeDir = join(dir, 'agent-runtime')
  const contractsDir = join(dir, 'contracts')
  const fixturesDir = join(dir, 'fixtures', 'example-univ')
  mkdirSync(connectorDir, { recursive: true })
  mkdirSync(runtimeDir, { recursive: true })
  mkdirSync(contractsDir, { recursive: true })
  mkdirSync(fixturesDir, { recursive: true })
  writeFileSync(join(connectorDir, 'campus-connector.exe'), 'stub')
  writeFileSync(join(runtimeDir, 'campus-agent-runtime.exe'), 'stub')
  writeFileSync(join(contractsDir, 'example-univ.profile.yaml'), 'schemaVersion: 1')
  return dir
}

describe('内置 Python 侧车启动解析（安装包 resources/sidecar）', () => {
  it('存在内置侧车时优先使用可执行文件与随包 profile/fixture', () => {
    const sidecarDir = makeSidecar()
    const env = { CAMPUS_DESKTOP_SIDECAR_DIR: sidecarDir }
    expect(resolveSidecarRoot(env)).toBe(sidecarDir)

    const connector = resolveConnectorLaunch(REPO_ROOT, env, 'win32')
    expect(connector.command).toBe(join(sidecarDir, 'connector', 'campus-connector.exe'))
    expect(connector.args).toEqual([])
    expect(connector.cwd).toBe(join(sidecarDir, 'connector'))
    expect(connector.env.CAMPUS_CONNECTOR_PROFILE).toBe(
      join(sidecarDir, 'contracts', 'example-univ.profile.yaml')
    )
    expect(connector.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBe(
      join(sidecarDir, 'fixtures', 'example-univ')
    )

    const runtime = resolveAgentRuntimeLaunch(
      REPO_ROOT,
      'https://open.hhlai.xyz/campus-buddy-api',
      env,
      'win32'
    )
    expect(runtime.command).toBe(join(sidecarDir, 'agent-runtime', 'campus-agent-runtime.exe'))
    expect(runtime.args).toEqual([])
    expect(runtime.cwd).toBe(join(sidecarDir, 'agent-runtime'))
    expect(runtime.env.CAMPUS_AGENT_CONNECTOR_COMMAND).toBe('')
    expect(runtime.url).toBe('http://127.0.0.1:8765')
  })

  it('自建学校有适配器时侧车使用生成的 profile 并禁用 fixture', () => {
    const sidecarDir = makeSidecar()
    const env = { CAMPUS_DESKTOP_SIDECAR_DIR: sidecarDir }
    const launch = resolveSchoolConnectorLaunch(REPO_ROOT, env, 'win32', {
      slug: 'self-univ',
      adapterAvailable: true,
      profilePath: '/generated/self-univ.profile.json'
    })
    expect(launch.command).toBe(join(sidecarDir, 'connector', 'campus-connector.exe'))
    expect(launch.env.CAMPUS_CONNECTOR_PROFILE).toBe('/generated/self-univ.profile.json')
    expect(launch.env.CAMPUS_CONNECTOR_FIXTURE_DIR).toBeUndefined()
  })

  it('显式环境变量仍可覆盖侧车（自定义目录/解释器优先）', () => {
    const sidecarDir = makeSidecar()
    const customDir = resolveConnectorLaunch(
      REPO_ROOT,
      { CAMPUS_DESKTOP_SIDECAR_DIR: sidecarDir, CAMPUS_DESKTOP_CONNECTOR_DIR: '/custom/connector' },
      'win32'
    )
    expect(customDir.command).not.toContain('sidecar')

    const customPython = resolveConnectorLaunch(
      REPO_ROOT,
      { CAMPUS_DESKTOP_SIDECAR_DIR: sidecarDir, CAMPUS_DESKTOP_CONNECTOR_PYTHON: '/custom/python' },
      'win32'
    )
    expect(customPython.command).toBe('/custom/python')
    expect(customPython.args).toEqual(['-m', 'campus_connector'])

    const customRuntime = resolveAgentRuntimeLaunch(
      REPO_ROOT,
      'http://127.0.0.1:8000',
      { CAMPUS_DESKTOP_SIDECAR_DIR: sidecarDir, CAMPUS_DESKTOP_AGENT_RUNTIME_DIR: '/custom/runtime' },
      'win32'
    )
    expect(customRuntime.command).not.toContain('sidecar')
  })

  it('未内置侧车时保持原有仓库 venv/uv 逻辑', () => {
    const launch = resolveConnectorLaunch(REPO_ROOT, {}, 'win32')
    expect(launch.command).not.toContain('sidecar')
    const runtime = resolveAgentRuntimeLaunch(REPO_ROOT, 'http://127.0.0.1:8000', {}, 'win32')
    expect(runtime.command).not.toContain('sidecar')
  })
})
