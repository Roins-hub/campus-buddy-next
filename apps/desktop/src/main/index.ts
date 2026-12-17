import { join } from 'node:path'

import { app, BrowserWindow, ipcMain, safeStorage, shell } from 'electron'

import { isoDateOf } from '../shared/format'
import { resolveConnectorLaunch, resolveRepoRoot } from './connector/launch'
import { McpConnectorClient } from './connector/mcp-client'
import { RealConnectorAdapter } from './connector/real-connector'
import { ControlPlaneClient, plainCodec, type SessionCodec } from './control-plane/client'
import { createIpcHandlers, registerIpcHandlers, type DesktopServices } from './ipc'
import type { AppInfo } from '../shared/ipc-types'
import { EXAMPLE_UNIV } from './mock/fixture-data'
import { MockConnector } from './mock/mock-connector'
import { MockControlPlane, type ControlPlaneState } from './mock/mock-control-plane'
import { JsonStore, type SettingsState } from './state/store'
import { TimetableService } from './timetable/service'

// 开发模式下由 electron-vite 注入渲染进程地址，生产模式加载本地构建产物
const rendererUrl = process.env.ELECTRON_RENDERER_URL
let mainWindow: BrowserWindow | null = null
let services: DesktopServices | null = null

function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    // M4 fixture 阶段学校域名来自 example-univ；接入更多学校时由控制面下发并缓存域名集合
    const domains = (EXAMPLE_UNIV.school.domains ?? []).map((domain) => domain.toLowerCase())
    return domains.some((domain) => host === domain || host.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

function isAppUrl(url: string): boolean {
  if (rendererUrl) return url.startsWith(rendererUrl)
  return url.startsWith('file://')
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    title: '校园搭子',
    backgroundColor: '#0b1120',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })

  window.once('ready-to-show', () => window.show())

  // 外部链接一律拦截：只允许 https 且域名在学校白名单内的地址交给系统浏览器
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    if (isAllowedExternalUrl(url)) void shell.openExternal(url)
  })

  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return window
}

/** 打开本机回环绑定页的模态窗口；不暴露 preload/Node 能力。 */
function openBindWindow(url: string): () => void {
  const bindWindow = new BrowserWindow({
    parent: mainWindow ?? undefined,
    modal: true,
    width: 520,
    height: 640,
    show: false,
    title: '校园账号绑定',
    autoHideMenuBar: true,
    backgroundColor: '#0b1120',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      partition: 'campus-bind-window'
    }
  })
  bindWindow.once('ready-to-show', () => bindWindow.show())
  bindWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const bindOrigin = new URL(url).origin
  bindWindow.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith(bindOrigin)) event.preventDefault()
  })
  void bindWindow.loadURL(url)
  return () => {
    if (!bindWindow.isDestroyed()) bindWindow.close()
  }
}

/** 设备私钥/会话状态编码：Electron safeStorage 可用时用系统密钥加密，否则退回带前缀的可逆编码。 */
function buildSessionCodec(): SessionCodec {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return {
        encode: (plain) => `safe:${safeStorage.encryptString(plain).toString('base64')}`,
        decode: (encoded) => {
          if (encoded.startsWith('safe:')) {
            return safeStorage.decryptString(Buffer.from(encoded.slice('safe:'.length), 'base64'))
          }
          if (encoded.startsWith('plain:')) {
            return Buffer.from(encoded.slice('plain:'.length), 'base64').toString('utf8')
          }
          throw new Error('不支持的会话编码格式')
        }
      }
    }
  } catch {
    // safeStorage 不可用时退回 plainCodec（仅本地开发演示）
  }
  return plainCodec
}

function buildServices(): DesktopServices {
  const userData = app.getPath('userData')
  const settingsStore = new JsonStore<SettingsState>(join(userData, 'settings.json'), { values: {} })
  const timetable = new TimetableService(join(userData, 'timetables'), {
    anchorDate: EXAMPLE_UNIV.anchorDate,
    anchorWeek: EXAMPLE_UNIV.anchorWeek,
    term: EXAMPLE_UNIV.terms[0].name,
    todayProvider: () => isoDateOf(new Date())
  })
  const getSelectedSchoolSlug = (): string | undefined => {
    const value = settingsStore.read().values.selectedSchoolSlug
    return typeof value === 'string' ? value : undefined
  }
  const setSelectedSchoolSlug = (slug: string): void => {
    settingsStore.write({ values: { ...settingsStore.read().values, selectedSchoolSlug: slug } })
  }
  const platform = process.platform as 'win32' | 'darwin' | 'linux'
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const info = (): AppInfo => ({
    version: app.getVersion(),
    platform,
    arch,
    locale: app.getLocale()
  })

  if (process.env.CAMPUS_DESKTOP_BACKEND === 'real') {
    const repoRoot = resolveRepoRoot(app.getAppPath())
    const controlPlane = new ControlPlaneClient({
      baseUrl: process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000',
      stateFilePath: join(userData, 'control-plane-session.json'),
      appVersion: app.getVersion(),
      platform,
      arch,
      codec: buildSessionCodec()
    })
    const launch = resolveConnectorLaunch(repoRoot)
    const mcpClient = new McpConnectorClient({ ...launch, defaultTimeoutMs: 30_000 })
    const connector = new RealConnectorAdapter(mcpClient, openBindWindow)
    app.on('before-quit', () => mcpClient.close())
    void controlPlane.bootstrap().catch(() => undefined)
    return {
      info,
      controlPlane,
      connector,
      timetable,
      settingsStore,
      getSelectedSchoolSlug,
      setSelectedSchoolSlug,
      getSelectedSchool: async () => {
        const slug = getSelectedSchoolSlug()
        return slug ? await controlPlane.getSchool(slug) : undefined
      }
    }
  }

  // mock 模式（默认）：离线演示，不访问控制面与真实学校系统
  const controlPlaneStore = new JsonStore<ControlPlaneState>(
    join(userData, 'control-plane.json'),
    { initialized: false, signedIn: false, userId: '' }
  )
  const fixtures = [EXAMPLE_UNIV]
  const controlPlane = new MockControlPlane(controlPlaneStore, () => fixtures)
  controlPlane.bootstrap()
  const connector = new MockConnector({
    openBindWindow,
    todayProvider: () => isoDateOf(new Date())
  })
  return {
    info,
    controlPlane,
    connector,
    timetable,
    settingsStore,
    getSelectedSchoolSlug,
    setSelectedSchoolSlug,
    getSelectedSchool: async () => {
      const slug = getSelectedSchoolSlug()
      if (!slug) return undefined
      return controlPlane.listSchools().find((item) => item.slug === slug)
    }
  }
}

app.whenReady().then(() => {
  services = buildServices()
  mainWindow = createMainWindow()

  registerIpcHandlers(
    ipcMain,
    createIpcHandlers(services, {
      openExternal: async (url: string) => {
        await shell.openExternal(url)
      },
      isAllowedExternalUrl
    }),
    (event) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false
      return (
        (event as { senderFrame?: unknown }).senderFrame === mainWindow.webContents.mainFrame
      )
    },
    (channel, error) => {
      console.error(`IPC handler failed: ${channel}`, error)
    }
  )

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
