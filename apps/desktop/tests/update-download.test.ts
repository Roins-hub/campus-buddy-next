import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { downloadUpdateFile, safeInstallerFileName } from '../src/main/update-download'

const servers: Server[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop() as Server
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true })
  }
})

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-update-'))
  tempDirs.push(dir)
  return dir
}

async function startServer(
  handler: (req: { url?: string }, res: import('node:http').ServerResponse) => void
): Promise<{ port: number }> {
  const server = createServer((req, res) => handler({ url: req.url }, res))
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return { port: (server.address() as AddressInfo).port }
}

/** 测试用 fetch：把 https://downloads.example.test 映射到本地 http 服务，保持生产逻辑仅接受 https URL。 */
function localFetch(port: number): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return fetch(url.replace('https://downloads.example.test', `http://127.0.0.1:${port}`), init)
  }) as typeof fetch
}

describe('更新安装包下载与 sha256 复核', () => {
  it('下载成功落盘到 updates 目录并复核 sha256', async () => {
    const payload = Buffer.from('fake-installer-bytes-'.repeat(1024), 'utf8')
    const digest = createHash('sha256').update(payload).digest('hex')
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(payload.length)
      })
      res.end(payload)
    })
    const dir = makeDir()
    const result = await downloadUpdateFile({
      downloadUrl: 'https://downloads.example.test/releases/CampusBuddy-Setup-0.2.0.exe?token=x',
      sha256: digest,
      version: '0.2.0',
      updatesDirectory: dir,
      fetchImpl: localFetch(port)
    })
    expect(result.ok).toBe(true)
    expect(result.sizeBytes).toBe(payload.length)
    expect(result.filePath).toBe(join(dir, 'campus-buddy-0.2.0-CampusBuddy-Setup-0.2.0.exe'))
    expect(readFileSync(result.filePath as string).equals(payload)).toBe(true)
    expect(readdirSync(dir).filter((name) => name.endsWith('.part'))).toEqual([])
  })

  it('sha256 不匹配时删除文件并返回 CHECKSUM_MISMATCH', async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(Buffer.from('tampered'))
    })
    const dir = makeDir()
    const result = await downloadUpdateFile({
      downloadUrl: 'https://downloads.example.test/releases/app-setup.exe',
      sha256: 'a'.repeat(64),
      version: '0.2.0',
      updatesDirectory: dir,
      fetchImpl: localFetch(port)
    })
    expect(result.ok).toBe(false)
    expect(result.error?.kind).toBe('CHECKSUM_MISMATCH')
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
  })

  it('拒绝非 https 地址、非法 sha256/版本与 HTTP 错误/超限', async () => {
    const dir = makeDir()
    let called = 0
    const countingFetch = (async () => {
      called += 1
      throw new Error('should not fetch')
    }) as unknown as typeof fetch
    for (const bad of [
      { downloadUrl: 'http://downloads.example.test/app.exe', sha256: 'a'.repeat(64) },
      { downloadUrl: 'https://downloads.example.test/app.exe', sha256: 'not-a-sha' },
      { downloadUrl: 'https://downloads.example.test/app.exe', sha256: 'a'.repeat(64), version: '../0.2.0' }
    ]) {
      const rejected = await downloadUpdateFile({
        version: '0.2.0',
        updatesDirectory: dir,
        fetchImpl: countingFetch,
        ...bad
      })
      expect(rejected.ok).toBe(false)
      expect(rejected.error?.kind).toBe('BAD_REQUEST')
    }
    expect(called).toBe(0)

    const { port } = await startServer((req, res) => {
      if (req.url?.includes('missing')) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(Buffer.alloc(4096, 1))
    })
    const notFound = await downloadUpdateFile({
      downloadUrl: 'https://downloads.example.test/releases/missing.exe',
      sha256: 'a'.repeat(64),
      version: '0.2.0',
      updatesDirectory: dir,
      fetchImpl: localFetch(port)
    })
    expect(notFound.ok).toBe(false)
    expect(notFound.error?.kind).toBe('UPSTREAM_DOWN')

    const tooLarge = await downloadUpdateFile({
      downloadUrl: 'https://downloads.example.test/releases/big.exe',
      sha256: 'a'.repeat(64),
      version: '0.2.0',
      updatesDirectory: dir,
      fetchImpl: localFetch(port),
      maxBytes: 1024
    })
    expect(tooLarge.ok).toBe(false)
    expect(tooLarge.error?.kind).toBe('PAYLOAD_TOO_LARGE')
    expect(readdirSync(dir)).toEqual([])
  })

  it('落盘文件名清洗路径分隔符与特殊字符', () => {
    expect(safeInstallerFileName('0.2.0', 'https://x.test/a/b/Campus%20Buddy.exe')).toBe(
      'campus-buddy-0.2.0-Campus-20Buddy.exe'
    )
    expect(safeInstallerFileName('0.2.0', 'https://x.test/')).toBe(
      'campus-buddy-0.2.0-installer'
    )
    const name = safeInstallerFileName('0.2.0', 'https://x.test/..%2F..%2Fevil.exe')
    expect(name).not.toContain('/')
    expect(name).not.toContain('\\')
  })
})
