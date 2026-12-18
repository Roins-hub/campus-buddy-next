// 测试用假 MCP stdio 服务器（newline-delimited JSON-RPC 2.0），模拟 Python 连接器行为。
import readline from 'node:readline'

const rl = readline.createInterface({ input: process.stdin })

function send(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

function respondTool(id, envelope) {
  send({
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(envelope) }],
      isError: false
    }
  })
}

rl.on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion ?? '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'fake-connector', version: '0.1.0' }
      }
    })
    return
  }
  if (message.method === 'notifications/initialized') return
  if (message.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        tools: [
          { name: 'auth_get_status' },
          { name: 'auth_bind' },
          { name: 'academic_get_calendar' },
          { name: 'adapter_diagnose' }
        ]
      }
    })
    return
  }
  if (message.method === 'tools/call') {
    const name = message.params?.name
    const args = message.params?.arguments ?? {}
    if (name === 'auth_bind') {
      process.stderr.write('BIND_URL=http://127.0.0.1:45678/bind?t=one-time-token\n')
      setTimeout(() => {
        send({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            structuredContent: {
              ok: true,
              data: {
                maskedAccount: '20****34',
                subjectRef: 'subj_fixture_1234567890',
                capabilities: ['academic.calendar']
              }
            },
            content: [{ type: 'text', text: '{}' }],
            isError: false
          }
        })
      }, 120)
      return
    }
    if (name === 'academic_get_calendar') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          structuredContent: {
            ok: true,
            data: {
              date: '2026-12-17',
              weekday: 4,
              weekdayName: '周四',
              term: '2026-2027 学年第一学期',
              teachingWeek: 15,
              calendarNote: 'fixture'
            }
          },
          content: [{ type: 'text', text: '{}' }],
          isError: false
        }
      })
      return
    }
    if (name === 'adapter_diagnose') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          structuredContent: {
            ok: true,
            data: {
              overall: 'warn',
              checks: [
                { id: 'profile', label: 'profile 配置', status: 'pass', message: 'profile 已加载' },
                {
                  id: 'calendar',
                  label: '学期校历',
                  status: 'warn',
                  message: '尚未配置学期校历'
                }
              ]
            }
          },
          content: [{ type: 'text', text: '{}' }],
          isError: false
        }
      })
      return
    }
    if (name === 'env') {
      respondTool(message.id, {
        ok: true,
        data: {
          profile: process.env.CAMPUS_CONNECTOR_PROFILE ?? '',
          fixture: process.env.CAMPUS_CONNECTOR_FIXTURE_DIR ?? ''
        }
      })
      return
    }
    if (name === 'crash') {
      process.exit(2)
    }
    if (name === 'slow') {
      setTimeout(() => respondTool(message.id, { ok: true, data: { slow: true } }), 500)
      return
    }
    respondTool(message.id, { ok: true, data: { echo: args } })
    return
  }
  if (message.id !== undefined) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } })
  }
})
