import { join } from 'node:path'

import { app, BrowserWindow, ipcMain, Menu, nativeTheme, Notification, safeStorage, shell } from 'electron'

import { isoDateOf } from '../shared/format'
import type {
  AdapterDiagnosisResult,
  AppInfo,
  ChatEventPayload,
  SchoolItem,
  UpdateDownloadInput,
  UpdateDownloadResult,
  UpdateInstallInput,
  UpdateInstallResult
} from '../shared/ipc-types'
import { AgentRuntimeClient } from './chat/agent-client'
import { RealChatBackend } from './chat/real-chat'
import {
  AgentRuntimeSupervisor,
  resolveAgentRuntimeLaunch,
  resolveAgentRuntimeUrl
} from './chat/runtime-process'
import { ToolBridgeServer } from './chat/tool-bridge'
import { resolveConnectorLaunch, resolveRepoRoot } from './connector/launch'
import { McpConnectorClient } from './connector/mcp-client'
import {
  EXAMPLE_SCHOOL_SLUG,
  resolveSchoolConnectorLaunch,
  writeSchoolProfile
} from './connector/profile-files'
import { RealConnectorAdapter } from './connector/real-connector'
import { RuntimeConfigService } from './runtime-config'
import { ControlPlaneClient, plainCodec, type SessionCodec } from './control-plane/client'
import { createIpcHandlers, registerIpcHandlers, type DesktopServices } from './ipc'
import { ModelConfigService } from './model-config'
import { EXAMPLE_UNIV } from './mock/fixture-data'
import { MockChatBackend } from './mock/mock-chat'
import { MockConnector } from './mock/mock-connector'
import { MockControlPlane, type ControlPlaneState } from './mock/mock-control-plane'
import { createNotificationPoller, type NotificationPoller } from './notify-poller'
import { JsonStore, type SettingsState } from './state/store'
import { TimetableService } from './timetable/service'
import { downloadUpdateFile } from './update-download'
import { launchInstaller } from './update-install'

// 开发模式下由 electron-vite 注入渲染进程地址，生产模式加载本地构建产物
const rendererUrl = process.env.ELECTRON_RENDERER_URL
let mainWindow: BrowserWindow | null = null
let services: DesktopServices | null = null
let notificationPoller: NotificationPoller | null = null

/** 启动桌面通知轮询：仅对本机运行期间新出现的未读通知弹系统通知（遵循 desktopNotifyEnabled 开关）。 */
function startNotificationPoller(): void {
  notificationPoller?.stop()
  notificationPoller = createNotificationPoller({
    intervalMs: 30_000,
    listUnread: async () => {
      if (!services?.controlPlane.notifyList) return null
      try {
        const result = await services.controlPlane.notifyList({ unreadOnly: true, limit: 5 })
        return result.ok ? result.items : null
      } catch {
        return null
      }
    },
    isEnabled: () => services?.settingsStore.read().values.desktopNotifyEnabled !== false,
    notify: (item) => {
      if (!Notification.isSupported()) return
      const body = item.body ? `${item.title}\n${item.body}`.slice(0, 180) : item.title
      const notification = new Notification({ title: '校园搭子 · 新通知', body })
      notification.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore()
          mainWindow.show()
          mainWindow.focus()
          mainWindow.webContents.send('campus:notify:open', { notificationId: item.id })
        }
      })
      notification.show()
    }
  })
  notificationPoller.start()
}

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
    autoHideMenuBar: true,
    title: '校园搭子',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a18' : '#f7f6f4',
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
    width: 560,
    height: 700,
    minWidth: 460,
    minHeight: 560,
    show: false,
    title: '校园搭子 · 校园账号绑定',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a18' : '#f7f6f4',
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
  const sessionCodec = buildSessionCodec()
  // BYOK 自定义模型设置：mock 与 real 模式共用设置/测试；仅 real 模式由本地 agent-runtime 直连模型
  const modelConfig = new ModelConfigService(join(userData, 'model'), sessionCodec)
  const info = (): AppInfo => ({
    version: app.getVersion(),
    platform,
    arch,
    locale: app.getLocale()
  })
  // P1-I：更新下载/安装（真实与 mock 模式共用；下载仅允许 https 并复核 sha256，安装仅允许 updates 目录内安装包）
  const updatesDirectory = join(userData, 'updates')
  const downloadUpdate = (input: UpdateDownloadInput): Promise<UpdateDownloadResult> =>
    downloadUpdateFile({ ...input, updatesDirectory })
  const installUpdate = (input: UpdateInstallInput): Promise<UpdateInstallResult> =>
    launchInstaller(input.filePath, updatesDirectory, platform, async (target) =>
      shell.openPath(target)
    )

  // 运行模式：环境变量优先，其次 userData/runtime-config.json（应用内「我的 → 服务与连接」保存），默认离线演示
  const runtimeConfig = new RuntimeConfigService(userData, process.env)
  const runtime = runtimeConfig.get()
  if (runtime.mode === 'real') {
    const repoRoot = resolveRepoRoot(app.getAppPath())
    const controlPlaneUrl = runtime.controlPlaneUrl
    const controlPlane = new ControlPlaneClient({
      baseUrl: controlPlaneUrl,
      stateFilePath: join(userData, 'control-plane-session.json'),
      appVersion: app.getVersion(),
      platform,
      arch,
      codec: sessionCodec
    })
    const getSelectedSchool = async (): Promise<SchoolItem | undefined> => {
      const slug = getSelectedSchoolSlug()
      return slug ? await controlPlane.getSchool(slug) : undefined
    }
    const launch = resolveConnectorLaunch(repoRoot)
    const mcpClient = new McpConnectorClient({ ...launch, defaultTimeoutMs: 30_000 })
    // P1-G：按所选学校动态配置连接器（example-univ 走默认示例 profile+fixture；
    // 用户自建学校写入控制面生成的 profile 并禁用 fixture；无适配器则不传 profile 使连接器返回 NOT_CONFIGURED）
    let connectorConfiguredKey: string | undefined
    const prepareConnector = async (): Promise<void> => {
      const slug = getSelectedSchoolSlug()
      if (!slug) return
      if (slug === EXAMPLE_SCHOOL_SLUG) {
        if (connectorConfiguredKey === `${EXAMPLE_SCHOOL_SLUG}:default`) return
        mcpClient.reconfigure({
          ...resolveSchoolConnectorLaunch(repoRoot, process.env, platform, {
            slug,
            adapterAvailable: false
          }),
          defaultTimeoutMs: 30_000
        })
        connectorConfiguredKey = `${EXAMPLE_SCHOOL_SLUG}:default`
        return
      }
      const adapter = await controlPlane.getSchoolAdapter?.(slug)
      if (adapter?.available && adapter.profile) {
        const key = `${slug}:adapter:${adapter.profileVersion ?? ''}`
        if (connectorConfiguredKey === key) return
        const profilePath = writeSchoolProfile(userData, slug, adapter.profile)
        mcpClient.reconfigure({
          ...resolveSchoolConnectorLaunch(repoRoot, process.env, platform, {
            slug,
            adapterAvailable: true,
            profilePath
          }),
          defaultTimeoutMs: 30_000
        })
        connectorConfiguredKey = key
        return
      }
      const key = `${slug}:none`
      if (connectorConfiguredKey === key) return
      mcpClient.reconfigure({
        ...resolveSchoolConnectorLaunch(repoRoot, process.env, platform, {
          slug,
          adapterAvailable: false
        }),
        defaultTimeoutMs: 30_000
      })
      connectorConfiguredKey = key
    }
    const connector = new RealConnectorAdapter(mcpClient, openBindWindow)
    // P1-H：用独立临时连接器按预览/保存的 profile 做只读诊断，不打断当前学校绑定会话
    const runAdapterDiagnosis = async (
      profile: Record<string, unknown>,
      slug?: string
    ): Promise<AdapterDiagnosisResult> => {
      const profilePath = writeSchoolProfile(userData, slug ?? 'diagnose-preview', profile)
      const diagnosticsLaunch = resolveSchoolConnectorLaunch(repoRoot, process.env, platform, {
        slug: slug ?? 'diagnose-preview',
        adapterAvailable: true,
        profilePath
      })
      const diagnosticClient = new McpConnectorClient({
        ...diagnosticsLaunch,
        defaultTimeoutMs: 45_000
      })
      try {
        const adapter = new RealConnectorAdapter(diagnosticClient)
        return await adapter.diagnoseAdapter()
      } finally {
        diagnosticClient.close()
      }
    }
    // 助手链路：主进程 → 本机 agent-runtime（按需拉起）→ 控制面模型网关；工具查询经本机回环 toolBridge 复用连接器会话
    const toolBridge = new ToolBridgeServer({ connector })
    const runtimeUrl = resolveAgentRuntimeUrl(process.env)
    const supervisor = new AgentRuntimeSupervisor(
      resolveAgentRuntimeLaunch(repoRoot, controlPlaneUrl)
    )
    const runtimeClient = new AgentRuntimeClient({ baseUrl: runtimeUrl })
    const chat = new RealChatBackend({
      controlPlane,
      toolBridge,
      runtimeClient,
      supervisor,
      getSelectedSchool,
      getByokModel: () => modelConfig.getRuntimeConfig()
    })
    app.on('before-quit', () => {
      chat.dispose()
      mcpClient.close()
      supervisor.stop()
      void toolBridge.close()
    })
    void controlPlane.bootstrap().catch(() => undefined)
    return {
      info,
      controlPlane,
      connector,
      chat,
      timetable,
      settingsStore,
      exportsDirectory: join(userData, 'exports'),
      getSelectedSchoolSlug,
      setSelectedSchoolSlug,
      getSelectedSchool,
      prepareConnector,
      runAdapterDiagnosis,
      downloadUpdate,
      installUpdate,
      modelConfig,
      runtimeConfig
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
  const getSelectedSchool = async (): Promise<SchoolItem | undefined> => {
    const slug = getSelectedSchoolSlug()
    if (!slug) return undefined
    return controlPlane.listSchools().find((item) => item.slug === slug)
  }
  const chat = new MockChatBackend({ connector, getSelectedSchool })
  return {
    info,
    controlPlane,
    connector,
    chat,
    timetable,
    settingsStore,
    exportsDirectory: join(userData, 'exports'),
    getSelectedSchoolSlug,
    setSelectedSchoolSlug,
    getSelectedSchool,
    runAdapterDiagnosis: async () => {
      if (!connector.diagnoseAdapter) return errorUnsupportedDiagnosis()
      return await connector.diagnoseAdapter()
    },
    downloadUpdate,
    installUpdate,
    modelConfig,
    runtimeConfig
  }
}

function errorUnsupportedDiagnosis(): AdapterDiagnosisResult {
  return {
    ok: false,
    error: {
      kind: 'UNSUPPORTED_CAPABILITY',
      message: '当前模式不支持适配器诊断',
      retryable: false
    }
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  services = buildServices()
  mainWindow = createMainWindow()

  registerIpcHandlers(
    ipcMain,
    createIpcHandlers(services, {
      openExternal: async (url: string) => {
        await shell.openExternal(url)
      },
      isAllowedExternalUrl,
      emitChatEvent: (payload: ChatEventPayload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('campus:chat:event', payload)
        }
      },
      relaunchApp: () => {
        app.relaunch()
        setTimeout(() => app.exit(0), 250)
      }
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

  startNotificationPoller()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
    }
  })
})

app.on('before-quit', () => {
  notificationPoller?.stop()
  notificationPoller = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
