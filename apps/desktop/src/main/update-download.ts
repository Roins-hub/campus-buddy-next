/** P1-I 桌面更新安装包下载：仅 https、流式写盘、大小上限、sha256 复核（不匹配删除）。 */

import { createHash } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'

import type {
  UpdateDownloadInput,
  UpdateDownloadResult,
  WireError
} from '../shared/ipc-types'
import { isHttpsDownloadUrl } from './update'

const SHA256_RE = /^[a-f0-9]{64}$/
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const DEFAULT_MAX_BYTES = 512 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000

export interface DownloadUpdateOptions extends UpdateDownloadInput {
  /** 下载落盘目录（通常为 userData/updates） */
  updatesDirectory: string
  fetchImpl?: typeof fetch
  maxBytes?: number
  timeoutMs?: number
}

function failure(kind: string, message: string, retryable = false): UpdateDownloadResult {
  const error: WireError = { kind, message, retryable }
  return { ok: false, error }
}

/** 生成安全的落盘文件名：由版本号与下载地址最后一段文件名清洗得到，不允许路径分隔符。 */
export function safeInstallerFileName(version: string, downloadUrl: string): string {
  let base = ''
  try {
    base = basename(new URL(downloadUrl).pathname)
  } catch {
    base = ''
  }
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80)
  return `campus-buddy-${version}-${cleaned || 'installer'}`
}

export async function downloadUpdateFile(
  options: DownloadUpdateOptions
): Promise<UpdateDownloadResult> {
  const { downloadUrl, sha256, version } = options
  if (!isHttpsDownloadUrl(downloadUrl)) {
    return failure('BAD_REQUEST', '更新下载地址必须为 https 地址')
  }
  if (!SHA256_RE.test(sha256)) {
    return failure('BAD_REQUEST', '更新包 sha256 格式不正确')
  }
  if (!VERSION_RE.test(version)) {
    return failure('BAD_REQUEST', '更新版本号格式不正确')
  }
  const directory = resolve(options.updatesDirectory)
  const fileName = safeInstallerFileName(version, downloadUrl)
  const finalPath = join(directory, fileName)
  if (!resolve(finalPath).startsWith(directory + sep)) {
    return failure('BAD_REQUEST', '更新包保存路径不合法')
  }
  const partPath = `${finalPath}.part`
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let handle: Awaited<ReturnType<typeof open>> | undefined
  let closed = false
  try {
    await mkdir(directory, { recursive: true })
    handle = await open(partPath, 'w')
    const response = await fetchImpl(downloadUrl, { signal: controller.signal })
    if (!response.ok || !response.body) {
      await rm(partPath, { force: true })
      return failure(
        'UPSTREAM_DOWN',
        `更新包下载失败（HTTP ${response.status}）`,
        true
      )
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body.cancel().catch(() => undefined)
      await rm(partPath, { force: true })
      return failure('PAYLOAD_TOO_LARGE', '更新包超过大小上限，已取消下载')
    }
    const hash = createHash('sha256')
    let size = 0
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined)
        await handle.close()
        closed = true
        await rm(partPath, { force: true })
        return failure('PAYLOAD_TOO_LARGE', '更新包超过大小上限，已取消下载')
      }
      hash.update(value)
      await handle.write(value)
    }
    if (size <= 0) {
      await handle.close()
      closed = true
      await rm(partPath, { force: true })
      return failure('UPSTREAM_DOWN', '更新包内容为空', true)
    }
    const digest = hash.digest('hex')
    if (digest !== sha256) {
      await handle.close()
      closed = true
      await rm(partPath, { force: true })
      return failure(
        'CHECKSUM_MISMATCH',
        '更新包 sha256 校验失败，已删除下载文件，请稍后重试',
        true
      )
    }
    await handle.close()
    closed = true
    await rename(partPath, finalPath)
    return { ok: true, filePath: finalPath, sizeBytes: size }
  } catch {
    if (handle && !closed) {
      await handle.close().catch(() => undefined)
    }
    await rm(partPath, { force: true }).catch(() => undefined)
    const aborted = controller.signal.aborted
    return failure(
      'UPSTREAM_DOWN',
      aborted ? '更新包下载超时，请稍后重试' : '更新包下载失败，请检查网络后重试',
      true
    )
  } finally {
    clearTimeout(timer)
  }
}
