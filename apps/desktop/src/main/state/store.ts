/** 主进程本地 JSON 存储（settings / mock 控制面状态）；不保存校园密码、Cookie 或完整学号。 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export class JsonStore<T extends object> {
  constructor(
    private readonly filePath: string,
    private readonly defaults: T
  ) {}

  read(): T {
    try {
      if (!existsSync(this.filePath)) return { ...this.defaults }
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<T>
      return { ...this.defaults, ...parsed }
    } catch {
      return { ...this.defaults }
    }
  }

  write(data: T): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  }

  update(patch: Partial<T>): T {
    const next = { ...this.read(), ...patch }
    this.write(next)
    return next
  }
}

export interface SettingsState {
  values: Record<string, unknown>
}

export const SETTINGS_WHITELIST = new Set([
  'selectedSchoolSlug',
  'theme',
  'chatAiNoticeAcknowledged',
  'desktopNotifyEnabled'
])
