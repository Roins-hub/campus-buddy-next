import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { McpConnectorClient } from '../src/main/connector/mcp-client'
import { RealConnectorAdapter } from '../src/main/connector/real-connector'

const FAKE_SERVER = join(__dirname, 'fixtures', 'fake-mcp-server.mjs')

function makeClient(): McpConnectorClient {
  return new McpConnectorClient({
    command: process.execPath,
    args: [FAKE_SERVER]
  })
}

const clients: McpConnectorClient[] = []

afterEach(() => {
  while (clients.length > 0) clients.pop()?.close()
})

describe('MCP stdio 客户端', () => {
  it('握手、列出工具并解析结构化工具结果', async () => {
    const client = makeClient()
    clients.push(client)
    const tools = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual([
      'auth_get_status',
      'auth_bind',
      'academic_get_calendar',
      'adapter_diagnose'
    ])

    const calendar = await client.callTool('academic_get_calendar', {})
    expect(calendar.ok).toBe(true)
    expect(calendar.data?.teachingWeek).toBe(15)

    const echo = await client.callTool('echo', { day: 'today' })
    expect(echo).toEqual({ ok: true, data: { echo: { day: 'today' } } })
  })

  it('从 stderr 的 BIND_URL 事件行回调绑定页地址，并返回 subjectRef', async () => {
    const client = makeClient()
    clients.push(client)
    const urls: string[] = []
    client.setBindUrlHandler((url) => urls.push(url))
    const envelope = await client.callTool('auth_bind', { switchAccount: false })
    expect(envelope.ok).toBe(true)
    expect(envelope.data).toMatchObject({
      maskedAccount: '20****34',
      subjectRef: 'subj_fixture_1234567890'
    })
    expect(urls).toEqual(['http://127.0.0.1:45678/bind?t=one-time-token'])
  })

  it('超时与进程崩溃映射为 UPSTREAM_DOWN，且下次调用自动重启进程', async () => {
    const client = makeClient()
    clients.push(client)
    const timeout = await client.callTool('slow', {}, { timeoutMs: 50 })
    expect(timeout.ok).toBe(false)
    expect(timeout.error?.kind).toBe('UPSTREAM_DOWN')

    const crashed = await client.callTool('crash', {})
    expect(crashed.ok).toBe(false)
    expect(crashed.error?.kind).toBe('UPSTREAM_DOWN')

    const restarted = await client.callTool('academic_get_calendar', {})
    expect(restarted.ok).toBe(true)
    expect(restarted.data?.weekday).toBe(4)
  })

  it('reconfigure 更新环境变量并重启连接器子进程', async () => {
    const client = new McpConnectorClient({
      command: process.execPath,
      args: [FAKE_SERVER],
      env: { ...process.env, CAMPUS_CONNECTOR_PROFILE: '/profiles/first.profile.json' }
    })
    clients.push(client)
    const first = await client.callTool('env', {})
    expect(first.ok).toBe(true)
    expect(first.data?.profile).toBe('/profiles/first.profile.json')
    client.reconfigure({
      env: {
        ...process.env,
        CAMPUS_CONNECTOR_PROFILE: '/profiles/second.profile.json',
        CAMPUS_CONNECTOR_FIXTURE_DIR: ''
      }
    })
    const second = await client.callTool('env', {})
    expect(second.ok).toBe(true)
    expect(second.data?.profile).toBe('/profiles/second.profile.json')
  })

  it('RealConnectorAdapter 映射日历/绑定结果并透传绑定页 URL', async () => {
    const client = makeClient()
    clients.push(client)
    let bindUrl = ''
    let closed = false
    const adapter = new RealConnectorAdapter(client, (url) => {
      bindUrl = url
      return () => {
        closed = true
      }
    })
    const calendar = await adapter.calendar()
    expect(calendar.ok).toBe(true)
    expect(calendar.data?.source).toBe('school_profile')
    expect(calendar.data?.teachingWeek).toBe(15)

    const bind = await adapter.bind({})
    expect(bind).toMatchObject({
      ok: true,
      maskedAccount: '20****34',
      subjectRef: 'subj_fixture_1234567890'
    })
    expect(bindUrl).toContain('http://127.0.0.1:45678/bind')
    expect(closed).toBe(true)

    // P1-H：adapter_diagnose 结果映射为 {ok, report}
    const diagnosis = await adapter.diagnoseAdapter()
    expect(diagnosis).toEqual({
      ok: true,
      report: {
        overall: 'warn',
        checks: [
          { id: 'profile', label: 'profile 配置', status: 'pass', message: 'profile 已加载' },
          { id: 'calendar', label: '学期校历', status: 'warn', message: '尚未配置学期校历' }
        ]
      }
    })
  })
})
