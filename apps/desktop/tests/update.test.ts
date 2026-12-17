import { execFileSync, spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createIpcHandlers, type DesktopServices } from '../src/main/ipc'
import type { DesktopUpdateReleasePayload, DesktopUpdateResponse } from '../src/main/backend/types'
import {
  canonicalUpdateManifest,
  compareSemver,
  verifyUpdateManifestSignature,
  verifyUpdateResponse
} from '../src/main/update'

const DESKTOP_ROOT = resolve(__dirname, '..')
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function makeKeys(): { privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']; publicKeyB64: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' }) as Buffer
  return { privateKey, publicKeyB64: der.subarray(der.length - 32).toString('base64') }
}

function makeRelease(
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  overrides: Partial<DesktopUpdateReleasePayload> = {}
): DesktopUpdateReleasePayload {
  const fields = {
    platform: overrides.platform ?? ('win32' as const),
    arch: overrides.arch ?? ('x64' as const),
    channel: overrides.channel ?? ('stable' as const),
    version: overrides.version ?? '0.2.0',
    sha256: overrides.sha256 ?? 'a'.repeat(64),
    downloadUrl:
      overrides.downloadUrl ??
      'https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe',
    releaseNotes: overrides.releaseNotes ?? '修复若干问题'
  }
  const signature = sign(
    null,
    Buffer.from(canonicalUpdateManifest(fields), 'utf8'),
    privateKey
  ).toString('base64')
  return {
    releaseId: '22222222-2222-4222-8222-222222222222',
    ...fields,
    publishedAt: overrides.publishedAt ?? '2026-12-17T10:00:00.000Z',
    signature,
    sizeBytes: 1024,
    direction: 'upgrade',
    rolloutPercent: 100,
    ...overrides
  }
}

const EXPECTED = {
  platform: 'win32' as const,
  arch: 'x64' as const,
  channel: 'stable' as const,
  currentVersion: '0.1.0'
}

describe('发布硬化：semver 与签名清单校验', () => {
  it('semver 比较遵循数值与 prerelease 规则', () => {
    expect(compareSemver('0.2.0', '0.1.9')).toBe(1)
    expect(compareSemver('0.2.0', '0.2.0')).toBe(0)
    expect(compareSemver('0.2.0-beta.1', '0.2.0')).toBe(-1)
    expect(compareSemver('0.2.0', '0.2.0-beta.1')).toBe(1)
    expect(compareSemver('0.2.0-beta.2', '0.2.0-beta.10')).toBe(-1)
    expect(compareSemver('0.2.0-beta.10', '0.2.0-beta.2')).toBe(1)
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1)
  })

  it('校验签名清单并裁剪切结果；篡改/未配置公钥/非法地址一律 fail closed', () => {
    const { privateKey, publicKeyB64 } = makeKeys()
    const release = makeRelease(privateKey)
    const response: DesktopUpdateResponse = {
      available: true,
      currentVersion: '0.1.0',
      channel: 'stable',
      release
    }
    expect(verifyUpdateManifestSignature(release, publicKeyB64)).toBe(true)

    const result = verifyUpdateResponse(response, publicKeyB64, EXPECTED)
    expect(result).toEqual({
      available: true,
      version: '0.2.0',
      channel: 'stable',
      direction: 'upgrade',
      downloadUrl: release.downloadUrl,
      sha256: release.sha256,
      releaseNotes: '修复若干问题',
      publishedAt: release.publishedAt
    })
    expect('signature' in result).toBe(false)

    // 未配置公钥 / 公钥非法
    expect(verifyUpdateResponse(response, '', EXPECTED)).toEqual({ available: false })
    expect(verifyUpdateResponse(response, 'not-a-key', EXPECTED)).toEqual({ available: false })

    // 篡改任一签名字段 → 签名不匹配
    expect(
      verifyUpdateResponse({ ...response, release: { ...release, version: '0.2.1' } }, publicKeyB64, {
        ...EXPECTED,
        currentVersion: '0.1.0'
      })
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(
        { ...response, release: { ...release, releaseNotes: '被篡改的说明' } },
        publicKeyB64,
        EXPECTED
      )
    ).toEqual({ available: false })

    // 非 https、非法 sha256、平台/渠道不匹配、方向与版本不一致
    expect(
      verifyUpdateResponse(
        { ...response, release: { ...release, downloadUrl: 'http://downloads.example.com/x.exe' } },
        publicKeyB64,
        EXPECTED
      )
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(
        { ...response, release: { ...release, sha256: 'XYZ' } },
        publicKeyB64,
        EXPECTED
      )
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(response, publicKeyB64, { ...EXPECTED, platform: 'darwin' })
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(response, publicKeyB64, { ...EXPECTED, channel: 'beta' })
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(response, publicKeyB64, { ...EXPECTED, currentVersion: '0.2.0' })
    ).toEqual({ available: false })
    expect(
      verifyUpdateResponse(
        { ...response, release: { ...release, direction: 'rollback' } },
        publicKeyB64,
        EXPECTED
      )
    ).toEqual({ available: false })

    // 回滚方向：目标版本低于当前版本
    const rollbackRelease = makeRelease(privateKey, { version: '0.1.5', direction: 'rollback' })
    const rollback = verifyUpdateResponse(
      { available: true, currentVersion: '0.2.0', channel: 'stable', release: rollbackRelease },
      publicKeyB64,
      { ...EXPECTED, currentVersion: '0.2.0' }
    )
    expect(rollback).toMatchObject({ available: true, version: '0.1.5', direction: 'rollback' })
  })

  it('IPC campus:update:check 校验签名并裁剪返回', async () => {
    const { privateKey, publicKeyB64 } = makeKeys()
    const release = makeRelease(privateKey)
    const previousKey = process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY
    process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY = publicKeyB64
    try {
      const services = {
        info: () => ({ version: '0.1.0', platform: 'win32', arch: 'x64', locale: 'zh-CN' }),
        controlPlane: {
          checkDesktopUpdate: async () => ({
            available: true,
            currentVersion: '0.1.0',
            channel: 'stable',
            release
          })
        },
        connector: {},
        chat: {},
        timetable: {}
      } as unknown as DesktopServices
      const handlers = createIpcHandlers(services, {
        openExternal: async () => undefined,
        isAllowedExternalUrl: () => false,
        emitChatEvent: () => undefined
      })
      const result = await handlers['campus:update:check']({})
      expect(result).toMatchObject({
        available: true,
        version: '0.2.0',
        channel: 'stable',
        direction: 'upgrade'
      })

      // beta 渠道下服务端仍返回 stable（或签名无效）→ fail closed
      const mismatched = await handlers['campus:update:check']({ channel: 'beta' })
      expect(mismatched).toEqual({ available: false })
    } finally {
      if (previousKey === undefined) delete process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY
      else process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY = previousKey
    }
  })
})

describe('发布脚本：签名清单与发布预检', () => {
  it('release-manifest.mjs 生成可校验的签名清单', () => {
    const { privateKey, publicKeyB64 } = makeKeys()
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer
    const seed = pkcs8.subarray(pkcs8.length - 32).toString('base64')
    const dir = mkdtempSync(join(tmpdir(), 'campus-release-manifest-'))
    tempDirs.push(dir)
    const out = join(dir, 'manifest.json')
    execFileSync(
      process.execPath,
      [
        join(DESKTOP_ROOT, 'scripts', 'release-manifest.mjs'),
        '--platform',
        'win32',
        '--arch',
        'x64',
        '--channel',
        'stable',
        '--version',
        '0.2.0',
        '--url',
        'https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe',
        '--sha256',
        'b'.repeat(64),
        '--published-at',
        '2026-12-17T10:00:00.000Z',
        '--out',
        out
      ],
      { env: { ...process.env, CAMPUS_RELEASE_SIGNING_KEY: seed } }
    )
    const manifest = JSON.parse(readFileSync(out, 'utf8')) as {
      platform: string
      arch: string
      channel: string
      version: string
      sha256: string
      downloadUrl: string
      publishedAt: string
      signature: string
    }
    expect(manifest).toMatchObject({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      version: '0.2.0',
      sha256: 'b'.repeat(64),
      publishedAt: '2026-12-17T10:00:00.000Z'
    })
    expect(verifyUpdateManifestSignature(manifest, publicKeyB64)).toBe(true)
  })

  it('release-preflight.mjs 要求 Windows 签名环境变量', () => {
    const cleanEnv = { ...process.env }
    delete cleanEnv.CSC_LINK
    delete cleanEnv.CSC_KEY_PASSWORD
    delete cleanEnv.WIN_CSC_LINK
    delete cleanEnv.WIN_CSC_KEY_PASSWORD
    const missing = spawnSync(
      process.execPath,
      [join(DESKTOP_ROOT, 'scripts', 'release-preflight.mjs'), '--require-signing'],
      { env: { ...cleanEnv, PATH: process.env.PATH }, cwd: DESKTOP_ROOT, encoding: 'utf8' }
    )
    expect(missing.status).not.toBe(0)
    expect(missing.stderr).toContain('缺少 Windows 代码签名环境变量')

    const ok = spawnSync(
      process.execPath,
      [join(DESKTOP_ROOT, 'scripts', 'release-preflight.mjs'), '--require-signing'],
      {
        env: {
          ...cleanEnv,
          PATH: process.env.PATH,
          CSC_LINK: 'base64-cert-placeholder',
          CSC_KEY_PASSWORD: 'password-placeholder'
        },
        cwd: DESKTOP_ROOT,
        encoding: 'utf8'
      }
    )
    expect(ok.status).toBe(0)
    expect(ok.stdout).toContain('release-preflight OK')
  })
})
