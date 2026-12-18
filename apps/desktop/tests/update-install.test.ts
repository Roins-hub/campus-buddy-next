import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { launchInstaller, resolveInstallerPath } from '../src/main/update-install'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop() as string, { recursive: true, force: true })
})

function makeUpdatesDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'campus-buddy-install-'))
  tempDirs.push(dir)
  return dir
}

describe('更新安装包校验与启动', () => {
  it('仅允许 updates 目录内、存在且扩展名受支持的安装包', () => {
    const updates = makeUpdatesDir()
    const installer = join(updates, 'campus-buddy-0.2.0-setup.exe')
    writeFileSync(installer, 'binary')
    const outside = join(tmpdir(), `campus-buddy-outside-${Date.now()}.exe`)
    writeFileSync(outside, 'binary')
    tempDirs.push(outside)

    expect(resolveInstallerPath(installer, updates, 'win32')).toEqual({
      ok: true,
      filePath: installer
    })
    expect(resolveInstallerPath(join(updates, '..', 'escape.exe'), updates, 'win32').ok).toBe(
      false
    )
    expect(resolveInstallerPath(outside, updates, 'win32')).toMatchObject({
      ok: false,
      error: { kind: 'BAD_REQUEST' }
    })
    expect(resolveInstallerPath(join(updates, 'missing.exe'), updates, 'win32')).toMatchObject({
      ok: false,
      error: { kind: 'NOT_FOUND' }
    })
    const script = join(updates, 'payload.bat')
    writeFileSync(script, 'echo hi')
    expect(resolveInstallerPath(script, updates, 'win32')).toMatchObject({
      ok: false,
      error: { kind: 'BAD_REQUEST' }
    })
    const empty = join(updates, 'empty.exe')
    writeFileSync(empty, '')
    expect(resolveInstallerPath(empty, updates, 'win32').ok).toBe(false)
    const dmg = join(updates, 'campus-buddy-0.2.0.dmg')
    writeFileSync(dmg, 'binary')
    expect(resolveInstallerPath(dmg, updates, 'darwin').ok).toBe(true)
    expect(resolveInstallerPath(dmg, updates, 'win32').ok).toBe(false)
    const appImage = join(updates, 'campus-buddy-0.2.0.AppImage')
    writeFileSync(appImage, 'binary')
    expect(resolveInstallerPath(appImage, updates, 'linux').ok).toBe(true)
    expect(resolveInstallerPath(appImage, updates, 'win32').ok).toBe(false)
    // 子目录中的文件也不允许跳出 updates 目录
    const nested = join(updates, 'nested')
    mkdirSync(nested)
    const nestedExe = join(nested, 'app.exe')
    writeFileSync(nestedExe, 'binary')
    expect(resolveInstallerPath(nestedExe, updates, 'win32').ok).toBe(true)
  })

  it('launchInstaller 校验通过后调用系统打开并透传失败原因', async () => {
    const updates = makeUpdatesDir()
    const installer = join(updates, 'campus-buddy-0.2.0-setup.exe')
    writeFileSync(installer, 'binary')
    const opened: string[] = []
    const ok = await launchInstaller(installer, updates, 'win32', async (target) => {
      opened.push(target)
      return ''
    })
    expect(ok).toEqual({ ok: true })
    expect(opened).toEqual([installer])

    const failed = await launchInstaller(installer, updates, 'win32', async () => '系统拒绝访问')
    expect(failed.ok).toBe(false)
    expect(failed.error?.message).toContain('系统拒绝访问')

    let notCalled = false
    const rejected = await launchInstaller(
      join(updates, '..', 'evil.exe'),
      updates,
      'win32',
      async () => {
        notCalled = true
        return ''
      }
    )
    expect(rejected.ok).toBe(false)
    expect(notCalled).toBe(false)
  })
})
