/**
 * 真实端到端集成（P1-E 发布硬化：发布通道 stable/beta、灰度、回滚、签名校验、审计与可观测性）。
 * 默认跳过；运行前提同其他集成测试（真实控制面已启动并 seed，CAMPUS_INTEGRATION=1）。
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { randomUUID, generateKeyPairSync, sign } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'
import { canonicalUpdateManifest, verifyUpdateResponse } from '../src/main/update'
import type { UpdateManifestFields } from '../src/main/update'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

const CONTROL_PLANE_URL = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
const ADMIN_TOKEN =
  process.env.CAMPUS_INTEGRATION_ADMIN_TOKEN ??
  process.env.CAMPUS_CP_ADMIN_TOKEN ??
  'ci-admin-token-0123456789'

interface AdminResponse {
  status: number
  body: Record<string, any>
  text: string
}

async function adminRequest(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options: { token?: string | null; body?: unknown } = {}
): Promise<AdminResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/admin${path}`, {
    method,
    headers,
    body: method !== 'GET' ? JSON.stringify(options.body ?? {}) : undefined
  })
  const text = await response.text()
  let body: Record<string, any> = {}
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, any>
    } catch {
      body = {}
    }
  }
  return { status: response.status, body, text }
}

function sha256Hex(value: string): string {
  // 仅用于测试构造合法格式；真实发布脚本用文件内容 sha256
  let hash = 0x811c9dc5
  let out = ''
  for (let index = 0; index < 64; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index % Math.max(1, value.length)), 16777619) >>> 0
    out += (hash % 16).toString(16)
  }
  return out
}

describeIntegration('真实端到端集成：发布硬化（P1-E）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-release-integration-'))
  const clients: ControlPlaneClient[] = []

  function makeClient(name: string): ControlPlaneClient {
    const client = new ControlPlaneClient({
      baseUrl: CONTROL_PLANE_URL,
      stateFilePath: join(tempDir, `${name}.json`),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    clients.push(client)
    return client
  }

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('发布→灰度→更新检查（签名校验）→回滚→审计→readyz/metrics', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const publicDer = publicKey.export({ format: 'der', type: 'spki' }) as Buffer
    const publicKeyB64 = publicDer.subarray(publicDer.length - 32).toString('base64')
    const device = makeClient('updater')
    expect((await device.status()).signedIn).toBe(true)
    const userToken = await device.getAccessToken()

    // 权限：未带令牌/普通用户令牌不能访问管理端
    const noToken = await fetch(`${CONTROL_PLANE_URL}/v1/admin/desktop-releases`)
    expect(noToken.status).toBe(401)
    const withUserToken = await fetch(`${CONTROL_PLANE_URL}/v1/admin/desktop-releases`, {
      headers: { Authorization: `Bearer ${userToken}` }
    })
    expect(withUserToken.status).toBe(401)
    const anonymousUpdate = await fetch(
      `${CONTROL_PLANE_URL}/v1/releases/desktop?platform=win32&arch=x64&currentVersion=0.1.0`
    )
    expect(anonymousUpdate.status).toBe(401)

    const minor = Math.floor(Date.now() / 1000) % 900000
    const buildRelease = (
      version: string,
      channel: 'stable' | 'beta',
      rolloutPercent: number,
      releaseNotes: string
    ): Record<string, unknown> => {
      const fields: UpdateManifestFields = {
        platform: 'win32',
        arch: 'x64',
        channel,
        version,
        sha256: sha256Hex(`${version}-${channel}`),
        downloadUrl: `https://downloads.example.com/campus-buddy-${version}-x64-setup.exe`,
        releaseNotes
      }
      const signature = sign(
        null,
        Buffer.from(canonicalUpdateManifest(fields), 'utf8'),
        privateKey
      ).toString('base64')
      return { ...fields, signature, sizeBytes: 123456789, rolloutPercent }
    }

    // 1. 发布灰度 0 的版本：不可见
    const v1 = `9.${minor}.0`
    const publishV1 = await adminRequest('POST', '/desktop-releases', {
      body: buildRelease(v1, 'stable', 0, '首个发布候选')
    })
    expect(publishV1.status).toBe(201)
    const v1Id = String(publishV1.body.id)
    expect(publishV1.body).toMatchObject({
      version: v1,
      channel: 'stable',
      platform: 'win32',
      arch: 'x64',
      rolloutPercent: 0,
      status: 'active'
    })
    const hiddenResponse = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.1.0'
    })
    expect(hiddenResponse.available).toBe(false)
    expect(
      verifyUpdateResponse(hiddenResponse, publicKeyB64, {
        platform: 'win32',
        arch: 'x64',
        channel: 'stable',
        currentVersion: '0.1.0'
      })
    ).toEqual({ available: false })

    // 2. 灰度调到 100：桌面 real 客户端拿到可用更新并通过签名校验
    const patchRollout = await adminRequest('PATCH', `/desktop-releases/${v1Id}`, {
      body: { rolloutPercent: 100 }
    })
    expect(patchRollout.status).toBe(200)
    expect(patchRollout.body.rolloutPercent).toBe(100)

    const availableResponse = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.1.0'
    })
    expect(availableResponse.available).toBe(true)
    expect(availableResponse.release?.version).toBe(v1)
    expect(availableResponse.release?.signature).toBeTruthy()
    const verified = verifyUpdateResponse(availableResponse, publicKeyB64, {
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.1.0'
    })
    expect(verified).toMatchObject({
      available: true,
      version: v1,
      channel: 'stable',
      direction: 'upgrade',
      sha256: sha256Hex(`${v1}-stable`),
      releaseNotes: '首个发布候选'
    })
    expect('signature' in verified).toBe(false)
    // 用错误公钥校验必须 fail closed
    expect(
      verifyUpdateResponse(availableResponse, publicKeyB64.replace(/./, 'A'), {
        platform: 'win32',
        arch: 'x64',
        channel: 'stable',
        currentVersion: '0.1.0'
      })
    ).toEqual({ available: false })

    // 3. 发布更高版本后回滚：当前 v2 收到 rollback 到 v1
    const v2 = `9.${minor + 1}.0`
    const publishV2 = await adminRequest('POST', '/desktop-releases', {
      body: buildRelease(v2, 'stable', 100, '第二版')
    })
    expect(publishV2.status).toBe(201)
    const v2Id = String(publishV2.body.id)
    const upgradeToV2 = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: v1
    })
    expect(upgradeToV2.release?.version).toBe(v2)
    expect(
      verifyUpdateResponse(upgradeToV2, publicKeyB64, {
        platform: 'win32',
        arch: 'x64',
        channel: 'stable',
        currentVersion: v1
      })
    ).toMatchObject({ available: true, version: v2, direction: 'upgrade' })

    const rollback = await adminRequest('POST', `/desktop-releases/${v2Id}/rollback`)
    expect(rollback.status).toBe(200)
    expect(rollback.body.status).toBe('revoked')
    const rollbackResponse = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: v2
    })
    expect(rollbackResponse.release?.version).toBe(v1)
    expect(rollbackResponse.release?.direction).toBe('rollback')
    expect(
      verifyUpdateResponse(rollbackResponse, publicKeyB64, {
        platform: 'win32',
        arch: 'x64',
        channel: 'stable',
        currentVersion: v2
      })
    ).toMatchObject({ available: true, version: v1, direction: 'rollback' })

    // 4. beta 渠道独立
    const betaVersion = `9.${minor + 2}.0-beta.1`
    const publishBeta = await adminRequest('POST', '/desktop-releases', {
      body: buildRelease(betaVersion, 'beta', 100, 'beta 测试版')
    })
    expect(publishBeta.status).toBe(201)
    const stableCheck = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.1.0'
    })
    expect(stableCheck.release?.version).toBe(v1)
    const betaResponse = await device.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'beta',
      currentVersion: '0.1.0'
    })
    expect(betaResponse.release?.version).toBe(betaVersion)
    expect(
      verifyUpdateResponse(betaResponse, publicKeyB64, {
        platform: 'win32',
        arch: 'x64',
        channel: 'beta',
        currentVersion: '0.1.0'
      })
    ).toMatchObject({ available: true, version: betaVersion, channel: 'beta' })

    // 5. 管理端列表筛选与审计
    const listing = await adminRequest(
      'GET',
      `/desktop-releases?channel=stable&status=revoked&limit=100`
    )
    expect(listing.status).toBe(200)
    expect((listing.body.items as Array<Record<string, any>>).some((item) => item.id === v2Id)).toBe(
      true
    )
    const publishAudit = await adminRequest('GET', '/audit-logs?action=release.desktop.publish&limit=100')
    expect(publishAudit.status).toBe(200)
    expect((publishAudit.body.items as Array<Record<string, any>>).length).toBeGreaterThanOrEqual(3)
    expect(JSON.stringify(publishAudit.body.items)).not.toContain('signature')
    const updateAudit = await adminRequest('GET', '/audit-logs?action=release.desktop.update&limit=100')
    expect(
      (updateAudit.body.items as Array<Record<string, any>>).some(
        (item) => item.detail.releaseId === v1Id && item.detail.changed.includes('rolloutPercent')
      )
    ).toBe(true)
    const rollbackAudit = await adminRequest('GET', '/audit-logs?action=release.desktop.rollback&limit=100')
    expect(
      (rollbackAudit.body.items as Array<Record<string, any>>).some(
        (item) => item.detail.releaseId === v2Id && item.detail.previousStatus === 'active'
      )
    ).toBe(true)

    // 6. 可观测性：/readyz 与 /metrics
    const ready = await fetch(`${CONTROL_PLANE_URL}/readyz`)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ status: 'ok', checks: { database: 'ok' } })
    const metricsResponse = await fetch(`${CONTROL_PLANE_URL}/metrics`)
    expect(metricsResponse.status).toBe(200)
    expect(metricsResponse.headers.get('content-type')).toContain('text/plain')
    const metricsText = await metricsResponse.text()
    expect(metricsText).toContain('campus_cp_build_info{')
    expect(metricsText).toContain('campus_cp_update_checks_total{result="available"}')
    expect(metricsText).toContain('campus_cp_update_checks_total{result="none"}')
    expect(metricsText).toContain(
      'campus_cp_http_requests_total{method="GET",route="/releases/desktop",status="200"}'
    )
  }, 60_000)
})
