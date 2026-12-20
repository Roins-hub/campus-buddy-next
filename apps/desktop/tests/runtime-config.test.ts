import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_CONTROL_PLANE_URL,
  normalizeControlPlaneUrl,
  RuntimeConfigService
} from '../src/main/runtime-config'

const dirs: string[] = []

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'campus-runtime-config-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function fakeFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch
}

describe('运行模式与服务器地址校验', () => {
  it('仅接受 http/https 地址，支持路径前缀，远程服务器强制 https', () => {
    expect(normalizeControlPlaneUrl(' https://campus.example.com/ ')).toEqual({
      ok: true,
      url: 'https://campus.example.com'
    })
    expect(normalizeControlPlaneUrl('http://127.0.0.1:8000')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8000'
    })
    expect(normalizeControlPlaneUrl('http://localhost:8000/')).toEqual({
      ok: true,
      url: 'http://localhost:8000'
    })
    expect(normalizeControlPlaneUrl('https://campus.example.com/campus-buddy-api/')).toEqual({
      ok: true,
      url: 'https://campus.example.com/campus-buddy-api'
    })
    expect(normalizeControlPlaneUrl('https://campus.example.com/api/v1')).toEqual({
      ok: true,
      url: 'https://campus.example.com/api/v1'
    })
    expect(normalizeControlPlaneUrl('http://127.0.0.1:8000/campus-buddy-api')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8000/campus-buddy-api'
    })
    expect(normalizeControlPlaneUrl('http://campus.example.com').ok).toBe(false)
    expect(normalizeControlPlaneUrl('http://campus.example.com/campus-buddy-api').ok).toBe(false)
    expect(normalizeControlPlaneUrl('https://u:p@campus.example.com').ok).toBe(false)
    expect(normalizeControlPlaneUrl('https://campus.example.com/a//b').ok).toBe(false)
    expect(normalizeControlPlaneUrl('https://campus.example.com/a b').ok).toBe(false)
    expect(normalizeControlPlaneUrl('https://campus.example.com?x=1').ok).toBe(false)
    expect(normalizeControlPlaneUrl('https://campus.example.com#hash').ok).toBe(false)
    expect(normalizeControlPlaneUrl('ftp://campus.example.com').ok).toBe(false)
    expect(normalizeControlPlaneUrl('   ').ok).toBe(false)
  })
})

describe('RuntimeConfigService', () => {
  it('环境变量优先且应用内只读', () => {
    const service = new RuntimeConfigService(makeDir(), {
      CAMPUS_DESKTOP_BACKEND: 'real',
      CAMPUS_DESKTOP_CONTROL_PLANE_URL: 'https://campus.example.com/'
    })
    const info = service.get()
    expect(info).toMatchObject({
      mode: 'real',
      controlPlaneUrl: 'https://campus.example.com',
      source: 'env',
      editable: false,
      envLocked: true
    })
    const result = service.set({ mode: 'mock', controlPlaneUrl: 'http://127.0.0.1:8000' })
    expect(result.ok).toBe(false)
    expect(result.error?.kind).toBe('FORBIDDEN')
  })

  it('默认离线演示，可保存真实服务地址并在下次读取生效', () => {
    const dir = makeDir()
    const service = new RuntimeConfigService(dir, {})
    expect(service.get()).toMatchObject({
      mode: 'mock',
      controlPlaneUrl: DEFAULT_CONTROL_PLANE_URL,
      source: 'default',
      editable: true
    })

    const rejected = service.set({ mode: 'real', controlPlaneUrl: 'http://campus.example.com' })
    expect(rejected.ok).toBe(false)
    expect(rejected.error?.kind).toBe('BAD_REQUEST')

    const saved = service.set({ mode: 'real', controlPlaneUrl: 'https://campus.example.com/' })
    expect(saved.ok).toBe(true)
    expect(saved.restartRequired).toBe(true)
    expect(saved.info).toMatchObject({
      mode: 'real',
      controlPlaneUrl: 'https://campus.example.com',
      source: 'config',
      editable: true
    })

    const reread = new RuntimeConfigService(dir, {}).get()
    expect(reread).toMatchObject({
      mode: 'real',
      controlPlaneUrl: 'https://campus.example.com',
      source: 'config'
    })
  })

  it('配置文件损坏时回退到默认离线演示', () => {
    const dir = makeDir()
    writeFileSync(join(dir, 'runtime-config.json'), '{bad json', 'utf8')
    expect(new RuntimeConfigService(dir, {}).get()).toMatchObject({
      mode: 'mock',
      source: 'default'
    })
  })

  it('测试连接只访问 /healthz 并校验控制面身份', async () => {
    const calls: string[] = []
    const service = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async (url) => {
        calls.push(url)
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'control-plane',
            version: '1.2.3',
            environment: 'dev'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      })
    )
    const result = await service.test('https://campus.example.com/')
    expect(result).toMatchObject({
      ok: true,
      serverVersion: '1.2.3',
      environment: 'dev'
    })
    expect(typeof result.latencyMs).toBe('number')
    expect(calls).toEqual(['https://campus.example.com/healthz'])

    calls.length = 0
    const prefixed = await service.test('https://campus.example.com/campus-buddy-api/')
    expect(prefixed.ok).toBe(true)
    expect(calls).toEqual(['https://campus.example.com/campus-buddy-api/healthz'])
  })

  it('测试连接对非控制面响应、HTTP 错误与网络异常给出明确错误', async () => {
    const notControlPlane = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async () => new Response('<html>hello</html>', { status: 200 }))
    )
    expect((await notControlPlane.test('https://campus.example.com')).error?.kind).toBe(
      'BAD_REQUEST'
    )

    const wrongService = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async () => new Response(JSON.stringify({ status: 'ok', service: 'other' })))
    )
    expect((await wrongService.test('https://campus.example.com')).error?.kind).toBe(
      'BAD_REQUEST'
    )

    const httpError = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async () => new Response('bad', { status: 502 }))
    )
    const httpResult = await httpError.test('https://campus.example.com')
    expect(httpResult.ok).toBe(false)
    expect(httpResult.error?.kind).toBe('UPSTREAM_DOWN')
    expect(httpResult.error?.message).toContain('HTTP 502')

    const timeout = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      })
    )
    const timeoutResult = await timeout.test('https://campus.example.com')
    expect(timeoutResult.error?.kind).toBe('UPSTREAM_DOWN')
    expect(timeoutResult.error?.message).toContain('超时')

    let called = false
    const invalid = new RuntimeConfigService(
      makeDir(),
      {},
      fakeFetch(async () => {
        called = true
        return new Response('{}')
      })
    )
    const invalidResult = await invalid.test('http://campus.example.com')
    expect(invalidResult.error?.kind).toBe('BAD_REQUEST')
    expect(called).toBe(false)
  })
})
