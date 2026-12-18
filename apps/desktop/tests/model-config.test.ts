import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { plainCodec } from '../src/main/control-plane/client'
import { ModelConfigService, normalizeModelBaseUrl } from '../src/main/model-config'
import type { ModelSettings, WireError } from '../src/shared/ipc-types'

const cleanupList: Array<() => void> = []

afterEach(() => {
  while (cleanupList.length > 0) cleanupList.pop()?.()
})

function makeService(
  fetchImpl?: typeof fetch
): { service: ModelConfigService; dir: string; secretPath: string; settingsPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-model-'))
  cleanupList.push(() => rmSync(dir, { recursive: true, force: true }))
  const service = new ModelConfigService(join(dir, 'model'), plainCodec, fetchImpl, 2000)
  return {
    service,
    dir,
    secretPath: join(dir, 'model', 'model-secret.json'),
    settingsPath: join(dir, 'model', 'model-settings.json')
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('BYOK 自定义模型配置存储与校验', () => {
  it('默认未启用，保存后只回传掩码且密钥经编码落盘', () => {
    const { service, secretPath, settingsPath } = makeService()
    const initial = service.get()
    expect(initial).toEqual({ enabled: false, baseUrl: '', model: '', apiKeySet: false })
    expect(service.getRuntimeConfig()).toBeUndefined()

    const saved = service.set({
      enabled: true,
      baseUrl: '  https://api.openai.com/v1/  ',
      model: ' gpt-4o-mini ',
      apiKey: 'sk-byok-secret-abcd1234'
    })
    expect(saved.ok).toBe(true)
    expect(saved.config).toEqual({
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKeySet: true,
      apiKeyMasked: '••••1234'
    })
    const serialized = JSON.stringify(saved.config)
    expect(serialized).not.toContain('sk-byok-secret-abcd1234')

    const settingsRaw = readFileSync(settingsPath, 'utf8')
    expect(settingsRaw).not.toContain('sk-byok-secret-abcd1234')
    expect(JSON.parse(settingsRaw)).toEqual({
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini'
    })
    const secretRaw = readFileSync(secretPath, 'utf8')
    expect(secretRaw).not.toContain('sk-byok-secret-abcd1234')
    expect(JSON.parse(secretRaw).apiKeyEnc.startsWith('plain:')).toBe(true)

    expect(service.getRuntimeConfig()).toEqual({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-byok-secret-abcd1234',
      model: 'gpt-4o-mini'
    })
  })

  it('留空 apiKey 保持已保存 Key；clearApiKey 可清除；关闭后不参与运行', () => {
    const { service, secretPath } = makeService()
    service.set({
      enabled: true,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-keep-me-0001'
    })
    const kept = service.set({ enabled: true, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })
    expect(kept.ok).toBe(true)
    expect(kept.config?.apiKeySet).toBe(true)
    expect(kept.config?.apiKeyMasked).toBe('••••0001')
    expect(service.getRuntimeConfig()?.apiKey).toBe('sk-keep-me-0001')

    const replaced = service.set({
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat'
    })
    expect(replaced.ok).toBe(true)
    expect(service.getRuntimeConfig()).toBeUndefined()
    expect(service.get().apiKeySet).toBe(true)

    const cleared = service.set({
      enabled: true,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b',
      clearApiKey: true
    })
    expect(cleared.ok).toBe(true)
    expect(cleared.config?.apiKeySet).toBe(false)
    expect(cleared.config?.apiKeyMasked).toBeUndefined()
    expect(existsSync(secretPath)).toBe(false)
    expect(service.getRuntimeConfig()).toEqual({
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen2.5:7b'
    })
  })

  it('校验 Base URL 协议/凭据/查询参数与启用必填项', () => {
    const { service } = makeService()
    expect(normalizeModelBaseUrl('https://api.example.com/v1/chat/completions/')).toEqual({
      ok: true,
      value: 'https://api.example.com/v1'
    })
    expect(normalizeModelBaseUrl('ftp://example.com/v1').ok).toBe(false)
    expect(normalizeModelBaseUrl('https://u:p@example.com/v1').ok).toBe(false)
    expect(normalizeModelBaseUrl('https://example.com/v1?a=1').ok).toBe(false)

    const emptyUrl = service.set({ enabled: true, baseUrl: '', model: 'm' })
    expect(emptyUrl.ok).toBe(false)
    expect(emptyUrl.error?.kind).toBe('BAD_REQUEST')
    const badScheme = service.set({ enabled: true, baseUrl: 'file:///etc/passwd', model: 'm' })
    expect(badScheme.ok).toBe(false)
    const noModel = service.set({ enabled: true, baseUrl: 'https://api.example.com/v1', model: '  ' })
    expect(noModel.ok).toBe(false)
    // 未启用时允许保留空配置
    expect(service.set({ enabled: false, baseUrl: '', model: '' }).ok).toBe(true)
    expect(service.get().enabled).toBe(false)
  })

  it('测试连接：/models 成功返回模型列表；401 映射认证失败；404 回退最小对话请求', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body?: string }> = []
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      calls.push({
        url,
        method: init?.method ?? 'GET',
        auth: headers.get('authorization'),
        body: typeof init?.body === 'string' ? init.body : undefined
      })
      if (url.endsWith('/models')) {
        return jsonResponse(200, { data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }] })
      }
      return jsonResponse(200, { choices: [] })
    }) as typeof fetch

    const { service } = makeService(fetchImpl)
    service.set({
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-saved-key-9999'
    })
    const ok = await service.test({ baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini' })
    expect(ok.ok).toBe(true)
    expect(ok.models).toEqual(['gpt-4o-mini', 'gpt-4o'])
    expect(calls[0].url).toBe('https://api.openai.com/v1/models')
    expect(calls[0].auth).toBe('Bearer sk-saved-key-9999')

    const unauthorized = makeService((async () => jsonResponse(401, { error: 'bad key' })) as typeof fetch)
    unauthorized.service.set({
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-bad-key'
    })
    const failed = await unauthorized.service.test({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini'
    })
    expect(failed.ok).toBe(false)
    expect((failed.error as WireError).kind).toBe('MODEL_AUTH_FAILED')

    const fallbackCalls: string[] = []
    const fallback = makeService((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      fallbackCalls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.endsWith('/models')) return jsonResponse(404, { error: 'not found' })
      return jsonResponse(200, { choices: [{ message: { content: 'ok' } }] })
    }) as typeof fetch)
    const local = await fallback.service.test({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b'
    })
    expect(local.ok).toBe(true)
    expect(fallbackCalls).toEqual([
      'GET http://127.0.0.1:11434/v1/models',
      'POST http://127.0.0.1:11434/v1/chat/completions'
    ])

    const unreachable = makeService((async () => {
      throw new TypeError('network down')
    }) as typeof fetch)
    const down = await unreachable.service.test({
      baseUrl: 'http://127.0.0.1:19999/v1',
      model: 'local'
    })
    expect(down.ok).toBe(false)
    expect((down.error as WireError).kind).toBe('MODEL_UNAVAILABLE')
  })

  it('保存后 get 不包含 apiKey 明文字段', () => {
    const { service } = makeService()
    const config: ModelSettings = service.set({
      enabled: true,
      baseUrl: 'https://api.example.com/v1',
      model: 'm',
      apiKey: 'sk-very-secret'
    }).config as ModelSettings
    expect(Object.keys(config).sort()).toEqual([
      'apiKeyMasked',
      'apiKeySet',
      'baseUrl',
      'enabled',
      'model'
    ])
  })
})
