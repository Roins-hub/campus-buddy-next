/** P1-I 桌面更新安装包校验与启动：只允许 updates 目录内、平台允许扩展名的已校验文件。 */

import { existsSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import type { UpdateInstallResult, WireError } from '../shared/ipc-types'

type Platform = 'win32' | 'darwin' | 'linux'

const ALLOWED_SUFFIXES: Record<Platform, string[]> = {
  win32: ['.exe', '.msi'],
  darwin: ['.dmg', '.pkg', '.zip'],
  linux: ['.appimage', '.deb', '.rpm', '.tar.gz']
}

function failure(kind: string, message: string): UpdateInstallResult {
  const error: WireError = { kind, message, retryable: false }
  return { ok: false, error }
}

/** 校验安装包路径：必须位于 updates 目录内、文件存在且非空、扩展名符合当前平台允许的安装包类型。 */
export function resolveInstallerPath(
  filePath: string,
  updatesDirectory: string,
  platform: Platform
): UpdateInstallResult {
  if (!filePath.trim()) return failure('BAD_REQUEST', '安装包路径不能为空')
  const directory = resolve(updatesDirectory)
  const target = resolve(filePath)
  if (!target.startsWith(directory + sep)) {
    return failure('BAD_REQUEST', '仅允许启动本机更新目录内的安装包')
  }
  if (!existsSync(target)) return failure('NOT_FOUND', '安装包文件不存在，请重新下载')
  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(target)
  } catch {
    return failure('NOT_FOUND', '安装包文件无法读取，请重新下载')
  }
  if (!stat.isFile() || stat.size <= 0) {
    return failure('BAD_REQUEST', '安装包文件无效，请重新下载')
  }
  const lowered = target.toLowerCase()
  if (!ALLOWED_SUFFIXES[platform].some((suffix) => lowered.endsWith(suffix))) {
    return failure('BAD_REQUEST', '安装包类型不受当前平台支持')
  }
  return { ok: true, filePath: target }
}

/** 校验通过后调用系统打开安装包；openPath 返回空串表示成功（与 Electron shell.openPath 语义一致）。 */
export async function launchInstaller(
  filePath: string,
  updatesDirectory: string,
  platform: Platform,
  openPath: (target: string) => Promise<string>
): Promise<UpdateInstallResult> {
  const checked = resolveInstallerPath(filePath, updatesDirectory, platform)
  if (!checked.ok) return checked
  try {
    const message = await openPath(checked.filePath as string)
    if (message) {
      return failure('INTERNAL', `无法启动安装程序：${message}`)
    }
    return { ok: true }
  } catch {
    return failure('INTERNAL', '无法启动安装程序，请手动打开更新目录中的安装包')
  }
}
