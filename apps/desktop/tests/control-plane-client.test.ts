import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicKey, randomUUID, verify, type KeyObject } from 'node:crypto'

import { afterEach, describe, expect, it } from 'vitest'

import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

interface FakeBinding {
  id: string
  schoolId: string
  adapterId: string
  subjectRef: string
  maskedSubject: string
  status: string
}

interface FakeDevice {
  id: string
  userId: string
  publicKey: Buffer
}

interface FakeUser {
  id: string
  emailMasked?: string
}

class FakeControlPlane {
  devices = new Map<string, FakeDevice>()
  users = new Map<string, FakeUser>()
  challenges = new Map<string, string>()
  accessTokens = new Map<string, { userId: string; deviceId: string }>()
  bindings: FakeBinding[] = []
  consents: Array<Record<string, any>> = []
  exports = new Map<string, Record<string, any>>()
  calendar: Record<string, any> | null = {
    schoolId: '11111111-1111-4111-8111-111111111111',
    calendarNote: '校历以学校官网公布为准；节假日仅用于课表推算。',
    terms: [
      {
        name: '2026-2027 学年第一学期',
        startDate: '2026-09-07',
        endDate: '2027-01-15',
        firstWeekMonday: '2026-09-07'
      },
      {
        name: '2026-2027 学年第二学期',
        startDate: '2027-03-01',
        endDate: '2027-07-09',
        firstWeekMonday: '2027-03-01'
      }
    ],
    holidays: ['2026-10-01', '2026-10-02', '2026-10-03'],
    updatedAt: '2026-12-17T00:00:00+00:00',
    updatedBy: 'admin'
  }
  registerCalls = 0
  updateResponse: Record<string, any> = {
    available: true,
    currentVersion: '0.1.0',
    channel: 'stable',
    release: {
      releaseId: '22222222-2222-4222-8222-222222222222',
      version: '0.2.0',
      channel: 'stable',
      platform: 'win32',
      arch: 'x64',
      downloadUrl: 'https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe',
      sha256: 'a'.repeat(64),
      signature: Buffer.alloc(64, 1).toString('base64'),
      sizeBytes: 1024,
      releaseNotes: '修复若干问题',
      publishedAt: '2026-12-17T10:00:00+00:00',
      direction: 'upgrade',
      rolloutPercent: 100
    }
  }
  lastEmailCode = '654321'
  createdSchools = new Map<string, { school: Record<string, any>; adapter: Record<string, any> | null }>()
  forbidAdapterUpdate = false
  adapterVersion = '2026.12.2'
  private server: Server
  private port = 0

  constructor() {
    this.server = createServer((req, res) => void this.handle(req, res))
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', () => resolve()))
    this.port = (this.server.address() as AddressInfo).port
    return `http://127.0.0.1:${this.port}`
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  private send(res: ServerResponse, status: number, body?: unknown): void {
    if (body === undefined) {
      res.writeHead(status)
      res.end()
      return
    }
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    res.writeHead(status, {
      'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json',
      'Content-Length': String(payload.length)
    })
    res.end(payload)
  }

  private problem(res: ServerResponse, status: number, kind: string, message: string): void {
    this.send(res, status, { code: kind, kind, message, retryable: status >= 500 })
  }

  private async readJson(req: IncomingMessage): Promise<Record<string, any>> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const text = Buffer.concat(chunks).toString('utf8')
    return text ? (JSON.parse(text) as Record<string, any>) : {}
  }

  private devicePublicKey(deviceId: string): KeyObject | undefined {
    const device = this.devices.get(deviceId)
    if (!device) return undefined
    return createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, device.publicKey]),
      format: 'der',
      type: 'spki'
    })
  }

  private verifySignature(deviceId: string, message: string, signatureB64: string): boolean {
    const key = this.devicePublicKey(deviceId)
    if (!key) return false
    try {
      return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signatureB64, 'base64'))
    } catch {
      return false
    }
  }

  private auth(req: IncomingMessage): { userId: string; deviceId: string } | null {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    return this.accessTokens.get(token) ?? null
  }

  private issueTokens(deviceId: string, userId: string) {
    const accessToken = `access-${randomUUID()}`
    this.accessTokens.set(accessToken, { deviceId, userId })
    return { accessToken, refreshToken: 'r'.repeat(32), expiresIn: 900, tokenType: 'Bearer' }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
    const method = req.method ?? 'GET'
    const path = url.pathname
    const body = method === 'POST' || method === 'PUT' ? await this.readJson(req) : {}

    if (method === 'POST' && path === '/v1/auth/device/register') {
      this.registerCalls += 1
      const publicKey = Buffer.from(String(body.publicKey ?? ''), 'base64')
      if (publicKey.length !== 32) return this.problem(res, 400, 'BAD_REQUEST', 'bad key')
      const userId = randomUUID()
      const deviceId = randomUUID()
      this.users.set(userId, { id: userId })
      this.devices.set(deviceId, { id: deviceId, userId, publicKey })
      return this.send(res, 201, {
        deviceId,
        registrationToken: 'reg-token-1234567890',
        expiresAt: new Date(Date.now() + 900_000).toISOString()
      })
    }
    if (method === 'POST' && path === '/v1/auth/device/challenge') {
      const deviceId = String(body.deviceId ?? '')
      if (!this.devices.has(deviceId)) return this.problem(res, 404, 'NOT_FOUND', 'device missing')
      const challenge = `challenge-${randomUUID()}`
      this.challenges.set(deviceId, challenge)
      return this.send(res, 200, {
        challenge,
        expiresAt: new Date(Date.now() + 300_000).toISOString()
      })
    }
    if (method === 'POST' && path === '/v1/auth/device/token') {
      const deviceId = String(body.deviceId ?? '')
      const device = this.devices.get(deviceId)
      if (!device) return this.problem(res, 401, 'UNAUTHORIZED', 'device missing')
      if (this.challenges.get(deviceId) !== body.challenge) {
        return this.problem(res, 401, 'UNAUTHORIZED', 'bad challenge')
      }
      if (!this.verifySignature(deviceId, String(body.challenge), String(body.signature))) {
        return this.problem(res, 401, 'UNAUTHORIZED', 'bad signature')
      }
      this.challenges.delete(deviceId)
      return this.send(res, 200, this.issueTokens(deviceId, device.userId))
    }
    if (method === 'GET' && path === '/v1/auth/me') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const user = this.users.get(auth.userId)
      return this.send(res, 200, {
        userId: auth.userId,
        emailMasked: user?.emailMasked,
        createdAt: '2026-12-17T00:00:00+00:00'
      })
    }
    if (method === 'POST' && path === '/v1/auth/logout') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      for (const [token, session] of this.accessTokens.entries()) {
        if (session.deviceId === auth.deviceId) this.accessTokens.delete(token)
      }
      return this.send(res, 204)
    }
    if (method === 'POST' && path === '/v1/auth/email/code') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 202, { expiresIn: 600 })
    }
    if (method === 'POST' && path === '/v1/auth/email/verify') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (body.code !== this.lastEmailCode) {
        return this.problem(res, 400, 'BAD_REQUEST', '验证码不正确')
      }
      const user = this.users.get(auth.userId)
      if (!user) return this.problem(res, 401, 'UNAUTHORIZED', 'user missing')
      const email = String(body.email ?? '')
      const masked = `${email[0] ?? '*'}***@${email.split('@')[1] ?? ''}`
      user.emailMasked = masked
      const tokens = body.purpose === 'login' ? this.issueTokens(auth.deviceId, user.id) : undefined
      return this.send(res, 200, { userId: user.id, emailMasked: masked, tokens })
    }
    if (method === 'GET' && path === '/v1/schools') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const school = {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'example-univ',
        name: '示例大学',
        shortName: '示例大',
        city: '示例市',
        domains: ['example.edu.cn'],
        status: 'pilot',
        campuses: [{ id: 'main', name: '主校区', code: '01' }],
        policy: { allowCloudOrchestration: false }
      }
      const match =
        !q ||
        [school.name, school.shortName, school.city, school.slug].some((item) =>
          item.toLowerCase().includes(q)
        ) ||
        school.domains.some((domain) => domain.includes(q))
      return this.send(res, 200, { items: match ? [school] : [], page: { hasMore: false } })
    }
    if (method === 'GET' && path === '/v1/schools/example-univ') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 200, {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'example-univ',
        name: '示例大学',
        shortName: '示例大',
        city: '示例市',
        domains: ['example.edu.cn'],
        status: 'pilot',
        campuses: [{ id: 'main', name: '主校区', code: '01' }],
        policy: {}
      })
    }
    if (method === 'GET' && path === '/v1/schools/example-univ/profile') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 200, {
        schoolId: '11111111-1111-4111-8111-111111111111',
        profileVersion: '2026.12.1',
        minClient: '1.0.0',
        capabilities: ['auth.cas', 'academic.calendar', 'academic.schedule'],
        signatureRequired: false
      })
    }
    if (method === 'GET' && path === '/v1/schools/example-univ/calendar') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!this.calendar) return this.problem(res, 404, 'NOT_FOUND', '校历未配置')
      return this.send(res, 200, this.calendar)
    }
    if (method === 'GET' && path === '/v1/releases/desktop') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const platform = url.searchParams.get('platform')
      const arch = url.searchParams.get('arch')
      const channel = url.searchParams.get('channel')
      const currentVersion = url.searchParams.get('currentVersion')
      if (!platform || !arch || !currentVersion) {
        return this.problem(res, 422, 'VALIDATION_FAILED', 'missing query')
      }
      const response = {
        ...this.updateResponse,
        channel: channel === 'beta' ? 'beta' : 'stable'
      }
      return this.send(res, 200, response)
    }
    if (method === 'POST' && path === '/v1/schools/adapter/preview') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const config = body.config && typeof body.config === 'object' ? (body.config as Record<string, any>) : null
      if (
        !config ||
        typeof config.authEntryUrl !== 'string' ||
        typeof config.academicBaseUrl !== 'string' ||
        !config.authEntryUrl.startsWith('https://') ||
        !config.academicBaseUrl.startsWith('https://')
      ) {
        return this.problem(res, 422, 'VALIDATION_FAILED', 'config invalid')
      }
      const capabilities = [`auth.${config.authMode}`, 'academic.calendar', 'academic.schedule']
      return this.send(res, 200, {
        available: true,
        profileVersion: '2026.12.0',
        capabilities,
        config,
        profile: {
          schemaVersion: 1,
          profileVersion: '2026.12.0',
          school: {
            id: 'preview-school',
            name: typeof body.name === 'string' ? body.name : '配置预览学校',
            shortName: typeof body.shortName === 'string' ? body.shortName : '配置预览'
          },
          adapter: { kit: 'jwglxt_v9', capabilities },
          egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
        }
      })
    }
    if (method === 'POST' && path === '/v1/schools') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!req.headers['idempotency-key']) return this.problem(res, 400, 'BAD_REQUEST', 'missing key')
      const slug = String(body.slug ?? 'self-univ')
      if (this.createdSchools.has(slug)) {
        return this.problem(res, 409, 'CONFLICT', 'slug 已被占用')
      }
      const school = {
        id: randomUUID(),
        slug,
        name: String(body.name ?? ''),
        shortName: String(body.shortName ?? ''),
        ...(typeof body.city === 'string' ? { city: body.city } : {}),
        domains: Array.isArray(body.domains) ? body.domains.map(String) : [],
        status: 'active',
        source: 'user',
        campuses: [{ id: 'main', name: '主校区' }],
        policy: {}
      }
      const adapter =
        body.adapter && typeof body.adapter === 'object'
          ? (body.adapter as Record<string, any>)
          : null
      this.createdSchools.set(slug, { school, adapter })
      return this.send(res, 201, {
        school,
        maintainer: {
          role: 'owner',
          userId: randomUUID(),
          consoleUsername: 'owner-1234abcd',
          consolePassword: 'init-pass-123456',
          displayName: `${school.name}维护员`
        }
      })
    }
    if (method === 'GET' && path === '/v1/schools/mine') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 200, {
        items: [...this.createdSchools.values()].map((entry) => entry.school)
      })
    }
    const createdMatch = /^\/v1\/schools\/([a-z0-9-]+)(\/profile|\/adapter)?$/.exec(path)
    if (
      method === 'PUT' &&
      createdMatch &&
      createdMatch[2] === '/adapter' &&
      this.createdSchools.has(createdMatch[1])
    ) {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!req.headers['idempotency-key']) return this.problem(res, 400, 'BAD_REQUEST', 'missing key')
      if (this.forbidAdapterUpdate) return this.problem(res, 403, 'FORBIDDEN', '仅维护者可更新')
      const config =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, any>)
          : null
      if (
        !config ||
        typeof config.authEntryUrl !== 'string' ||
        typeof config.academicBaseUrl !== 'string' ||
        !config.authEntryUrl.startsWith('https://') ||
        !config.academicBaseUrl.startsWith('https://')
      ) {
        return this.problem(res, 422, 'VALIDATION_FAILED', 'config invalid')
      }
      const slug = createdMatch[1]
      const entry = this.createdSchools.get(slug)!
      entry.adapter = config
      const capabilities = [
        `auth.${config.authMode}`,
        'academic.calendar',
        'academic.schedule',
        'academic.grades',
        'academic.exams'
      ]
      const kit = typeof config.kit === 'string' ? config.kit : 'jwglxt_v9'
      return this.send(res, 200, {
        available: true,
        profileVersion: this.adapterVersion,
        capabilities,
        config,
        profile: {
          schemaVersion: 1,
          profileVersion: this.adapterVersion,
          school: { id: slug, name: entry.school.name, shortName: entry.school.shortName },
          adapter: { kit, apiVersion: '1.2', minClient: '1.0.0', capabilities },
          systems: {
            academic: {
              baseUrl: config.academicBaseUrl,
              protocol: kit,
              fieldMap: {
                courseName: 'kcmc',
                teacher: 'xm',
                weekday: 'xqj',
                periods: 'jcs',
                weeks: 'zcd',
                location: 'cdmc',
                ...(config.fieldMap ?? {})
              },
              termEncoding: { '1': '3', '2': '12', '3': '16', ...(config.termEncoding ?? {}) }
            }
          },
          egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
        }
      })
    }
    if (method === 'GET' && createdMatch && this.createdSchools.has(createdMatch[1])) {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const slug = createdMatch[1]
      const entry = this.createdSchools.get(slug)!
      if (!createdMatch[2]) return this.send(res, 200, entry.school)
      if (createdMatch[2] === '/profile') {
        const capabilities = entry.adapter
          ? [`auth.${entry.adapter.authMode}`, 'academic.calendar', 'academic.schedule']
          : []
        return this.send(res, 200, {
          schoolId: entry.school.id,
          profileVersion: '2026.12.1',
          minClient: '1.0.0',
          capabilities,
          signatureRequired: false
        })
      }
      if (!entry.adapter) return this.send(res, 200, { available: false, capabilities: [] })
      const capabilities = [
        `auth.${entry.adapter.authMode}`,
        'academic.calendar',
        'academic.schedule'
      ]
      return this.send(res, 200, {
        available: true,
        profileVersion: '2026.12.1',
        capabilities,
        config: entry.adapter,
        profile: {
          schemaVersion: 1,
          profileVersion: '2026.12.1',
          school: {
            id: slug,
            name: entry.school.name,
            shortName: entry.school.shortName,
            campuses: entry.school.campuses,
            timezone: 'Asia/Shanghai',
            locale: 'zh-CN'
          },
          adapter: {
            kit: 'jwglxt_v9',
            apiVersion: '1.2',
            minClient: '1.0.0',
            capabilities
          },
          egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
        }
      })
    }
    if (method === 'GET' && path.startsWith('/v1/schools/') && path !== '/v1/schools/example-univ/profile') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.problem(res, 404, 'NOT_FOUND', '学校不存在')
    }
    if (method === 'POST' && path === '/v1/bindings/attest') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!req.headers['idempotency-key']) {
        return this.problem(res, 400, 'BAD_REQUEST', 'missing key')
      }
      const canonical = [
        'campus-buddy-binding-v1',
        String(body.schoolId ?? ''),
        String(body.adapterId ?? ''),
        String(body.subjectRef ?? ''),
        String(body.maskedSubject ?? ''),
        String(body.verifiedAt ?? '')
      ].join('\n')
      if (!this.verifySignature(auth.deviceId, canonical, String(body.deviceSignature ?? ''))) {
        return this.problem(res, 400, 'BAD_REQUEST', 'bad attest signature')
      }
      const binding: FakeBinding = {
        id: randomUUID(),
        schoolId: String(body.schoolId),
        adapterId: String(body.adapterId),
        subjectRef: String(body.subjectRef),
        maskedSubject: String(body.maskedSubject),
        status: 'active'
      }
      this.bindings.push(binding)
      return this.send(res, 201, {
        id: binding.id,
        schoolId: binding.schoolId,
        adapterId: binding.adapterId,
        subjectRef: binding.subjectRef,
        maskedSubject: binding.maskedSubject,
        verifiedAt: body.verifiedAt,
        status: 'active'
      })
    }
    if (method === 'GET' && path === '/v1/bindings') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 200, {
        items: this.bindings.map((binding) => ({
          id: binding.id,
          schoolId: binding.schoolId,
          adapterId: binding.adapterId,
          subjectRef: binding.subjectRef,
          maskedSubject: binding.maskedSubject,
          verifiedAt: '2026-12-17T10:00:00+00:00',
          status: binding.status
        }))
      })
    }
    const deleteMatch = /^\/v1\/bindings\/([0-9a-f-]+)$/.exec(path)
    if (method === 'DELETE' && deleteMatch) {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const binding = this.bindings.find((item) => item.id === deleteMatch[1])
      if (!binding) return this.problem(res, 404, 'NOT_FOUND', 'missing')
      binding.status = 'revoked'
      return this.send(res, 204)
    }
    if (method === 'GET' && path === '/v1/consents') {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      return this.send(res, 200, { items: this.consents })
    }
    if (method === 'POST' && path === '/v1/consents') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!req.headers['idempotency-key']) return this.problem(res, 400, 'BAD_REQUEST', 'missing key')
      const granted = Boolean(body.granted)
      const record: Record<string, any> = {
        id: randomUUID(),
        purpose: String(body.purpose ?? ''),
        policyVersion: String(body.policyVersion ?? ''),
        granted,
        ...(granted
          ? { grantedAt: '2026-12-17T10:00:00+00:00' }
          : { revokedAt: '2026-12-17T10:00:00+00:00' })
      }
      const index = this.consents.findIndex(
        (item) =>
          item.purpose === record.purpose && item.policyVersion === record.policyVersion
      )
      if (index >= 0) this.consents[index] = record
      else this.consents.push(record)
      return this.send(res, 201, record)
    }
    if (method === 'POST' && path === '/v1/privacy/export') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (!req.headers['idempotency-key']) return this.problem(res, 400, 'BAD_REQUEST', 'missing key')
      const requestId = randomUUID()
      const generatedAt = '2026-12-17T10:00:00+00:00'
      const expiresAt = '2026-12-18T10:00:00+00:00'
      const bundle = {
        requestId,
        formatVersion: '1.0',
        generatedAt,
        expiresAt,
        account: {
          userId: auth.userId,
          status: 'active',
          createdAt: '2026-12-17T00:00:00+00:00'
        },
        devices: [],
        consents: this.consents,
        bindings: [],
        posts: [],
        applications: [],
        notifications: [],
        reports: []
      }
      this.exports.set(requestId, bundle)
      return this.send(res, 201, {
        requestId,
        status: 'ready',
        downloadUrl: `/privacy/export/${requestId}/download`,
        expiresAt
      })
    }
    const exportMatch = /^\/v1\/privacy\/export\/([0-9a-f-]+)\/download$/.exec(path)
    if (method === 'GET' && exportMatch) {
      if (!this.auth(req)) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      const bundle = this.exports.get(exportMatch[1] ?? '')
      if (!bundle) return this.problem(res, 404, 'NOT_FOUND', 'missing')
      return this.send(res, 200, bundle)
    }
    if (method === 'POST' && path === '/v1/privacy/delete') {
      const auth = this.auth(req)
      if (!auth) return this.problem(res, 401, 'UNAUTHORIZED', 'no session')
      if (body.confirm !== true) return this.problem(res, 400, 'BAD_REQUEST', 'confirm required')
      return this.send(res, 202, {
        requestId: randomUUID(),
        status: 'processing',
        scheduledAt: '2027-01-16T10:00:00+00:00'
      })
    }
    this.problem(res, 404, 'NOT_FOUND', 'unknown route')
  }
}

const tempDirs: string[] = []
const servers: FakeControlPlane[] = []

afterEach(async () => {
  while (servers.length > 0) await servers.pop()?.stop()
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function makeTempStateFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-cp-client-'))
  tempDirs.push(dir)
  return join(dir, 'session.json')
}

describe('ControlPlaneClient 与控制面 HTTP 联调', () => {
  it('设备注册/挑战/签名换令牌、会话持久化复用、邮箱绑定/登录、学校与绑定证明', async () => {
    const server = new FakeControlPlane()
    servers.push(server)
    const baseUrl = await server.start()
    const stateFile = makeTempStateFile()
    const client = new ControlPlaneClient({
      baseUrl,
      stateFilePath: stateFile,
      appVersion: '0.1.0',
      codec: plainCodec
    })

    const status = await client.status()
    expect(status.signedIn).toBe(true)
    expect(status.userId).toBeTruthy()
    expect(server.registerCalls).toBe(1)

    // 新实例复用持久化的设备密钥，不会重复注册设备
    const secondClient = new ControlPlaneClient({
      baseUrl,
      stateFilePath: stateFile,
      appVersion: '0.1.0',
      codec: plainCodec
    })
    expect((await secondClient.status()).userId).toBe(status.userId)
    expect(server.registerCalls).toBe(1)
    const stored = JSON.parse(readFileSync(stateFile, 'utf8')) as { privateKeyEnc: string }
    expect(stored.privateKeyEnc.startsWith('plain:')).toBe(true)

    const codeResult = await client.requestEmailCode('alice@example.com', 'bind_email')
    expect(codeResult).toEqual({ ok: true, expiresIn: 600 })
    const wrong = await client.verifyEmail('alice@example.com', '000000', 'bind_email')
    expect(wrong.ok).toBe(false)
    expect(wrong.error?.kind).toBe('BAD_REQUEST')
    const bound = await client.verifyEmail('alice@example.com', '654321', 'bind_email')
    expect(bound).toMatchObject({ ok: true, emailMasked: 'a***@example.com' })
    expect((await client.status()).emailMasked).toBe('a***@example.com')

    const schools = await client.listSchools('示例')
    expect(schools).toHaveLength(1)
    expect(schools[0]).toMatchObject({ slug: 'example-univ', city: '示例市' })
    expect(schools[0].capabilities).toContain('academic.schedule')
    expect(schools[0].id).toBe('11111111-1111-4111-8111-111111111111')
    expect((await client.listSchools('example.edu.cn'))).toHaveLength(1)
    expect((await client.listSchools('不存在'))).toHaveLength(0)

    const selected = await client.selectSchool('example-univ')
    expect(selected).toMatchObject({ ok: true, profileVersion: '2026.12.1' })
    expect((await client.selectSchool('missing-univ')).ok).toBe(false)

    // P1-E1：读取控制面校历配置（未配置/404 返回 undefined 供调用方回退连接器）
    const calendar = await client.getSchoolCalendar('example-univ')
    expect(calendar).toMatchObject({
      schoolId: '11111111-1111-4111-8111-111111111111',
      calendarNote: '校历以学校官网公布为准；节假日仅用于课表推算。',
      holidays: ['2026-10-01', '2026-10-02', '2026-10-03'],
      updatedBy: 'admin'
    })
    expect(calendar?.terms).toHaveLength(2)
    expect(calendar?.terms[0]).toEqual({
      name: '2026-2027 学年第一学期',
      startDate: '2026-09-07',
      endDate: '2027-01-15',
      firstWeekMonday: '2026-09-07'
    })
    expect(await client.getSchoolCalendar('missing-univ')).toBeUndefined()
    server.calendar = null
    expect(await client.getSchoolCalendar('example-univ')).toBeUndefined()

    const attested = await client.attestBinding({
      schoolId: '11111111-1111-4111-8111-111111111111',
      adapterId: 'example-univ-jwglxt_v9',
      subjectRef: 'subj_0123456789abcdef',
      maskedSubject: '20****34'
    })
    expect(attested).toEqual({ ok: true })
    expect(server.bindings).toHaveLength(1)
    expect(server.bindings[0]).toMatchObject({
      subjectRef: 'subj_0123456789abcdef',
      maskedSubject: '20****34',
      status: 'active'
    })

    await client.deleteBindingsForSchool('11111111-1111-4111-8111-111111111111')
    expect(server.bindings[0].status).toBe('revoked')

    expect(await client.logout()).toEqual({ ok: true })
    expect((await client.status()).signedIn).toBe(false)
    const login = await client.login({
      provider: 'email',
      payload: { email: 'alice@example.com', code: '654321' }
    })
    expect(login.ok).toBe(true)
    expect((await client.status()).signedIn).toBe(true)

    // P1-D 隐私中心：同意记录、导出下载、删除账号与本机凭据重置
    expect(await client.privacyConsents()).toEqual({ ok: true, items: [] })
    const savedConsent = await client.privacySetConsent({
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    expect(savedConsent.ok).toBe(true)
    expect(savedConsent.consent).toMatchObject({
      purpose: 'privacy_summary',
      policyVersion: '2026-12-17',
      granted: true
    })
    const consentsAfter = await client.privacyConsents()
    expect(consentsAfter.items).toHaveLength(1)

    const exported = await client.privacyExport()
    expect(exported.ok).toBe(true)
    expect(exported.payload?.requestId).toBeTruthy()
    expect(exported.payload?.exportedAt).toBe('2026-12-17T10:00:00+00:00')
    expect(exported.payload?.content.endsWith('\n')).toBe(true)
    const bundle = JSON.parse(exported.payload?.content ?? '{}') as Record<string, any>
    expect(bundle.formatVersion).toBe('1.0')
    expect(bundle.account.userId).toBe(login.userId)
    expect(bundle.consents).toHaveLength(1)
    expect(bundle.consents[0].purpose).toBe('privacy_summary')

    const deleted = await client.privacyDelete('不再使用')
    expect(deleted.ok).toBe(true)
    expect(deleted.requestId).toBeTruthy()
    expect(deleted.scheduledAt).toBe('2027-01-16T10:00:00+00:00')

    await client.resetAfterDelete()
    expect((await client.status()).signedIn).toBe(false)
    const wiped = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>
    expect(wiped.loggedOut).toBe(true)
    expect(wiped.privateKeyEnc).toBeUndefined()
    expect(wiped.deviceId).toBeUndefined()

    await server.stop()
    servers.pop()
    const offline = await client.requestEmailCode('alice@example.com', 'bind_email')
    expect(offline.ok).toBe(false)
    expect(offline.error?.kind).toBe('UPSTREAM_DOWN')
  })

  it('P1-G 用户自建学校与自助适配器 profile 读取', async () => {
    const server = new FakeControlPlane()
    servers.push(server)
    const baseUrl = await server.start()
    const client = new ControlPlaneClient({
      baseUrl,
      stateFilePath: makeTempStateFile(),
      appVersion: '0.1.0',
      codec: plainCodec
    })
    const created = await client.createSchool({
      slug: 'my-univ',
      name: '我的大学',
      shortName: '我的大',
      city: '我的市',
      domains: ['my.edu.cn'],
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'https://ids.self.edu.cn/authserver',
        academicBaseUrl: 'https://jw.self.edu.cn',
        captchaType: 'slider'
      }
    })
    expect(created.ok).toBe(true)
    expect(created.school).toMatchObject({
      id: expect.any(String),
      slug: 'my-univ',
      name: '我的大学',
      source: 'user',
      status: 'active',
      capabilities: ['auth.cas', 'academic.calendar', 'academic.schedule']
    })
    expect(created.maintainer).toMatchObject({
      role: 'owner',
      consoleUsername: 'owner-1234abcd',
      consolePassword: 'init-pass-123456'
    })
    expect(created.maintainer?.userId).toBeTruthy()

    const adapter = await client.getSchoolAdapter('my-univ')
    expect(adapter).toMatchObject({
      available: true,
      profileVersion: '2026.12.1',
      capabilities: ['auth.cas', 'academic.calendar', 'academic.schedule'],
      config: { authMode: 'cas', authEntryUrl: 'https://ids.self.edu.cn/authserver' }
    })
    expect(adapter?.profile).toMatchObject({
      schemaVersion: 1,
      profileVersion: '2026.12.1',
      egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
    })

    const manual = await client.createSchool({ name: '手工导入大学', shortName: '手工大' })
    expect(manual.ok).toBe(true)
    expect(manual.school?.slug).toBe('self-univ')
    expect(manual.school?.capabilities).toEqual([])
    const manualAdapter = await client.getSchoolAdapter('self-univ')
    expect(manualAdapter).toEqual({ available: false, capabilities: [] })
    expect(await client.getSchoolAdapter('missing-univ')).toBeUndefined()

    // 服务端冲突（409）映射为 CONFLICT
    const duplicate = await client.createSchool({ slug: 'my-univ', name: '我的大学', shortName: '我的大' })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error?.kind).toBe('CONFLICT')

    // P1-H：预览适配器配置（不落库；校验失败映射 VALIDATION_FAILED）
    const preview = await client.previewSchoolAdapter({
      name: '预览大学',
      shortName: '预览大',
      adapter: {
        authMode: 'jw_password',
        authEntryUrl: 'https://cas.preview.edu.cn/login',
        academicBaseUrl: 'https://jw.preview.edu.cn'
      }
    })
    expect(preview.ok).toBe(true)
    expect(preview.adapter).toMatchObject({
      available: true,
      profileVersion: '2026.12.0',
      capabilities: ['auth.jw_password', 'academic.calendar', 'academic.schedule'],
      config: { authMode: 'jw_password', academicBaseUrl: 'https://jw.preview.edu.cn' }
    })
    expect(preview.adapter?.profile).toMatchObject({
      school: { id: 'preview-school', name: '预览大学', shortName: '预览大' },
      egressAllowlist: ['ids.self.edu.cn', 'jw.self.edu.cn']
    })
    const invalidPreview = await client.previewSchoolAdapter({
      adapter: {
        authMode: 'cas',
        authEntryUrl: 'http://ids.self.edu.cn/authserver',
        academicBaseUrl: 'https://jw.self.edu.cn'
      }
    })
    expect(invalidPreview.ok).toBe(false)
    expect(invalidPreview.error?.kind).toBe('VALIDATION_FAILED')

    // P1-I：维护学校列表、带错误语义的适配器读取与更新（含 kit/字段映射/学期编码）
    const mine = await client.listMySchools()
    expect(mine.ok).toBe(true)
    expect(mine.items.map((item) => item.slug).sort()).toEqual(['my-univ', 'self-univ'])
    expect(mine.items.find((item) => item.slug === 'my-univ')?.source).toBe('user')
    const detailed = await client.getSchoolAdapterResult('my-univ')
    expect(detailed.ok).toBe(true)
    expect(detailed.adapter?.config?.authMode).toBe('cas')
    expect(await client.getSchoolAdapterResult('missing-univ')).toMatchObject({
      ok: false,
      error: { kind: 'NOT_FOUND' }
    })

    const updated = await client.updateSchoolAdapter('my-univ', {
      authMode: 'jw_password',
      authEntryUrl: 'https://cas2.self.edu.cn/login',
      academicBaseUrl: 'https://jw2.self.edu.cn',
      kit: 'jwglxt_v9_json',
      fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
      termEncoding: { '2': '22' }
    })
    expect(updated.ok).toBe(true)
    expect(updated.adapter).toMatchObject({
      available: true,
      profileVersion: '2026.12.2',
      config: {
        authMode: 'jw_password',
        kit: 'jwglxt_v9_json',
        fieldMap: { courseName: 'kc_mc', location: 'cd_mc' },
        termEncoding: { '2': '22' }
      }
    })
    expect(updated.adapter?.profile).toMatchObject({
      adapter: { kit: 'jwglxt_v9_json' },
      systems: {
        academic: {
          protocol: 'jwglxt_v9_json',
          fieldMap: { courseName: 'kc_mc', teacher: 'xm', location: 'cd_mc' },
          termEncoding: { '1': '3', '2': '22', '3': '16' }
        }
      }
    })

    server.forbidAdapterUpdate = true
    const denied = await client.updateSchoolAdapter('my-univ', {
      authMode: 'cas',
      authEntryUrl: 'https://ids.self.edu.cn/authserver',
      academicBaseUrl: 'https://jw.self.edu.cn'
    })
    expect(denied).toMatchObject({ ok: false, error: { kind: 'FORBIDDEN' } })
    server.forbidAdapterUpdate = false
    const invalidUpdate = await client.updateSchoolAdapter('my-univ', {
      authMode: 'cas',
      authEntryUrl: 'http://ids.self.edu.cn/authserver',
      academicBaseUrl: 'https://jw.self.edu.cn'
    })
    expect(invalidUpdate).toMatchObject({ ok: false, error: { kind: 'VALIDATION_FAILED' } })
  })

  it('P1-E 更新检查：解析发布清单与不可用响应', async () => {
    const server = new FakeControlPlane()
    servers.push(server)
    const baseUrl = await server.start()
    const client = new ControlPlaneClient({
      baseUrl,
      stateFilePath: makeTempStateFile(),
      appVersion: '0.1.0',
      codec: plainCodec
    })
    const checked = await client.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.1.0'
    })
    expect(checked.available).toBe(true)
    expect(checked.currentVersion).toBe('0.1.0')
    expect(checked.channel).toBe('stable')
    expect(checked.release).toMatchObject({
      releaseId: '22222222-2222-4222-8222-222222222222',
      version: '0.2.0',
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      downloadUrl: 'https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe',
      sha256: 'a'.repeat(64),
      sizeBytes: 1024,
      releaseNotes: '修复若干问题',
      direction: 'upgrade',
      rolloutPercent: 100
    })
    expect(checked.release?.signature).toBe(Buffer.alloc(64, 1).toString('base64'))

    // beta 渠道透传
    const beta = await client.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'beta',
      currentVersion: '0.1.0'
    })
    expect(beta.channel).toBe('beta')

    // 服务端返回不可用
    server.updateResponse = {
      available: false,
      currentVersion: '0.2.0',
      channel: 'stable'
    }
    const none = await client.checkDesktopUpdate({
      platform: 'win32',
      arch: 'x64',
      channel: 'stable',
      currentVersion: '0.2.0'
    })
    expect(none).toEqual({ available: false, currentVersion: '0.2.0', channel: 'stable' })
  })

  it('并发启动只注册一次设备，退出后可用本机设备账号重新登录', async () => {
    const server = new FakeControlPlane()
    servers.push(server)
    const baseUrl = await server.start()
    const client = new ControlPlaneClient({
      baseUrl,
      stateFilePath: makeTempStateFile(),
      appVersion: '0.1.0',
      codec: plainCodec
    })
    // 模拟真实模式启动时 bootstrap / status / 学校列表并发取令牌
    const [status] = await Promise.all([
      client.status(),
      client.bootstrap(),
      client.listSchools('示例')
    ])
    expect(status.signedIn).toBe(true)
    expect(status.userId).toBeTruthy()
    expect(server.registerCalls).toBe(1)

    expect(await client.logout()).toEqual({ ok: true })
    expect((await client.status()).signedIn).toBe(false)

    const relogin = await client.login({ provider: 'device', payload: {} })
    expect(relogin.ok).toBe(true)
    expect(relogin.userId).toBe(status.userId)
    expect((await client.status()).signedIn).toBe(true)
    expect(server.registerCalls).toBe(1)
  })
})
