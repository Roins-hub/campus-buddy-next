/** P1-E 发布硬化：桌面端更新检查的 semver 比较与签名清单校验（见 ADR-0012）。 */

import { createPublicKey, verify } from 'node:crypto'

import type { UpdateCheckResult } from '../shared/ipc-types'
import type { DesktopUpdateResponse } from './backend/types'

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256_RE = /^[a-f0-9]{64}$/
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export interface UpdateManifestFields {
  platform: string
  arch: string
  channel: string
  version: string
  sha256: string
  downloadUrl: string
  releaseNotes?: string
}

/** 签名原文规范（与 apps/desktop/scripts/release-manifest.mjs 及 ADR-0012 保持一致）。 */
export function canonicalUpdateManifest(manifest: UpdateManifestFields): string {
  return [
    'campus-buddy-desktop-update-v1',
    manifest.platform,
    manifest.arch,
    manifest.channel,
    manifest.version,
    manifest.sha256,
    manifest.downloadUrl,
    manifest.releaseNotes ?? ''
  ].join('\n')
}

interface ParsedSemver {
  core: [number, number, number]
  pre: string[]
}

function parseSemver(value: string): ParsedSemver | null {
  if (!SEMVER_RE.test(value)) return null
  const [corePart, prePart] = value.split('-', 2)
  const numbers = corePart.split('.').map(Number)
  const core: [number, number, number] = [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0]
  return { core, pre: prePart ? prePart.split('.') : [] }
}

/** semver 比较：返回 -1/0/1；非法版本返回 0（由调用方先用正则校验）。 */
export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left)
  const b = parseSemver(right)
  if (!a || !b) return 0
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] > b.core[index] ? 1 : -1
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const length = Math.max(a.pre.length, b.pre.length)
  for (let index = 0; index < length; index += 1) {
    const leftId = a.pre[index]
    const rightId = b.pre[index]
    if (leftId === undefined) return -1
    if (rightId === undefined) return 1
    if (leftId === rightId) continue
    const leftNumeric = /^\d+$/.test(leftId)
    const rightNumeric = /^\d+$/.test(rightId)
    if (leftNumeric && rightNumeric) return Number(leftId) > Number(rightId) ? 1 : -1
    if (leftNumeric) return -1
    if (rightNumeric) return 1
    return leftId > rightId ? 1 : -1
  }
  return 0
}

export function isHttpsDownloadUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || !parsed.hostname) return false
    if (parsed.username || parsed.password) return false
    if (!parsed.pathname || parsed.pathname === '/') return false
    return true
  } catch {
    return false
  }
}

export function verifyUpdateManifestSignature(
  release: UpdateManifestFields & { signature: string },
  publicKeyBase64: string
): boolean {
  const trimmedKey = publicKeyBase64.trim()
  if (!trimmedKey) return false
  let rawKey: Buffer
  try {
    rawKey = Buffer.from(trimmedKey, 'base64')
  } catch {
    return false
  }
  if (rawKey.length !== 32) return false
  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey]),
      format: 'der',
      type: 'spki'
    })
    const canonical = canonicalUpdateManifest(release)
    const signature = Buffer.from(release.signature, 'base64')
    if (signature.length !== 64) return false
    return verify(null, Buffer.from(canonical, 'utf8'), key, signature)
  } catch {
    return false
  }
}

/**
 * 校验控制面返回的更新检查结果并裁剪为 IPC 结果；任何字段非法/签名不匹配/未配置公钥一律 fail closed。
 */
export function verifyUpdateResponse(
  response: DesktopUpdateResponse,
  publicKeyBase64: string,
  expected: {
    platform: 'win32' | 'darwin' | 'linux'
    arch: 'x64' | 'arm64'
    channel: 'stable' | 'beta'
    currentVersion: string
  }
): UpdateCheckResult {
  if (!response.available || !response.release) return { available: false }
  const release = response.release
  if (!SEMVER_RE.test(release.version)) return { available: false }
  if (!SHA256_RE.test(release.sha256)) return { available: false }
  if (!isHttpsDownloadUrl(release.downloadUrl)) return { available: false }
  if (Number.isNaN(Date.parse(release.publishedAt))) return { available: false }
  if (
    release.platform !== expected.platform ||
    release.arch !== expected.arch ||
    release.channel !== expected.channel
  ) {
    return { available: false }
  }
  const comparison = compareSemver(release.version, expected.currentVersion)
  if (comparison === 0) return { available: false }
  const direction: 'upgrade' | 'rollback' = comparison > 0 ? 'upgrade' : 'rollback'
  if (release.direction !== direction) return { available: false }
  if (!verifyUpdateManifestSignature(release, publicKeyBase64)) return { available: false }
  const result: UpdateCheckResult = {
    available: true,
    version: release.version,
    channel: release.channel,
    direction,
    downloadUrl: release.downloadUrl,
    sha256: release.sha256,
    publishedAt: release.publishedAt
  }
  if (release.releaseNotes) result.releaseNotes = release.releaseNotes
  return result
}
