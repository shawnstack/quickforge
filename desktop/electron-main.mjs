import { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startQuickForge, stopQuickForge } from '../server/public-api.mjs'
import { createBrowserHost } from './browser/browser-host.mjs'
import { createDesktopBrowserMcpServer } from './browser/mcp-server.mjs'
import { parseBrowserRequest } from './browser/ipc-contract.mjs'
import {
  buildLoginItemQuery,
  buildLoginItemSettings,
  isAutostartSupported,
  parseAutostartRequest,
  shouldStartHidden,
} from './autostart-contract.mjs'
import { createDesktopNetworkRuntime } from './system-proxy-runtime.mjs'
import { getDesktopRuntimeVersion, getStartupErrorMessage } from './lib/startup-diagnostics.mjs'
import { createTrayAndMenuController } from './lib/tray-and-menu.mjs'
import { isAllowedExternalUrl, isSameOriginUrl } from './lib/window-security.mjs'
import { createWindowThemeController } from './lib/window-theme.mjs'
import { ensureDesktopSecretKey } from './lib/secret-key.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const appName = 'QuickForge'
const appUserModelId = 'com.shawnstack.quickforge'
const notificationRequestChannel = 'quickforge:desktop-notification-request'
const notificationOpenSessionChannel = 'quickforge:desktop-notification-open-session'
const browserRequestChannel = 'quickforge:desktop-browser-request'
const browserStateChannel = 'quickforge:desktop-browser-state'
const autostartRequestChannel = 'quickforge:desktop-autostart-request'
const maxNotificationTitleLength = 200
const maxNotificationBodyLength = 2_000
const maxNotificationSessionIdLength = 512
const maxActiveNotifications = 50
const notificationTtlMs = 5 * 60 * 1000
const quitForUpdateArgument = '--quit-for-update'

let mainWindow = null
let quickForgeInstance = null
let notificationHandlerInitialized = false
let browserHandlerInitialized = false
let autostartHandlerInitialized = false
let startHidden = false
let browserHost = null
let browserMcpServer = null
const activeNotifications = new Set()
let isQuitting = false
let isStopping = false

const windowThemeController = createWindowThemeController({
  getMainWindow: () => mainWindow,
  getServiceUrl: () => quickForgeInstance?.url,
})

const trayAndMenuController = createTrayAndMenuController({
  app,
  appName,
  desktopDir: __dirname,
  projectRoot,
  Menu,
  Tray,
  nativeImage,
  getMainWindow: () => mainWindow,
  getServiceUrl: () => quickForgeInstance?.url,
  onShow: showMainWindow,
  onHide: hideMainWindow,
  onToggle: toggleMainWindow,
  onQuit: quitApp,
})

function showMainWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function isMainWindowMainFrame(senderFrame) {
  return Boolean(
    mainWindow
    && !mainWindow.isDestroyed()
    && senderFrame
    && senderFrame === mainWindow.webContents.mainFrame
    && senderFrame.top === senderFrame
    && (!quickForgeInstance?.url || isSameOriginUrl(senderFrame.url, quickForgeInstance.url)),
  )
}

function validNotificationText(value, maxLength, { optional = false } = {}) {
  if (value === undefined && optional) return true
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}

function parseNotificationRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Object.keys(value)
  if (value.type === 'is-supported') {
    return keys.length === 1 ? { type: 'is-supported' } : null
  }
  if (value.type !== 'show' || keys.length !== 2 || !keys.includes('payload')) return null
  const payload = value.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const payloadKeys = Object.keys(payload)
  if (payloadKeys.some((key) => !['title', 'body', 'sessionId'].includes(key))) return null
  if (!validNotificationText(payload.title, maxNotificationTitleLength)) return null
  if (!validNotificationText(payload.body, maxNotificationBodyLength)) return null
  if (!validNotificationText(payload.sessionId, maxNotificationSessionIdLength, { optional: true })) return null
  return {
    type: 'show',
    payload: {
      title: payload.title,
      body: payload.body,
      sessionId: payload.sessionId,
    },
  }
}

function showDesktopNotification(payload) {
  if (!Notification.isSupported()) return false
  if (activeNotifications.size >= maxActiveNotifications) {
    const oldest = activeNotifications.values().next().value
    if (oldest) activeNotifications.delete(oldest)
  }
  const notification = new Notification({ title: payload.title, body: payload.body })
  activeNotifications.add(notification)
  let ttlTimer = null
  const release = () => {
    if (ttlTimer) {
      clearTimeout(ttlTimer)
      ttlTimer = null
    }
    activeNotifications.delete(notification)
  }
  ttlTimer = setTimeout(release, notificationTtlMs)
  ttlTimer.unref?.()
  notification.once('close', release)
  notification.once('failed', release)
  notification.once('click', () => {
    release()
    showMainWindow()
    if (payload.sessionId && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(notificationOpenSessionChannel, payload.sessionId)
    }
  })
  notification.show()
  return true
}

function registerDesktopNotificationHandler() {
  if (notificationHandlerInitialized) return
  notificationHandlerInitialized = true
  ipcMain.handle(notificationRequestChannel, (event, request) => {
    if (!isMainWindowMainFrame(event.senderFrame)) return false
    const parsed = parseNotificationRequest(request)
    if (!parsed) return false
    if (parsed.type === 'is-supported') return Notification.isSupported()
    return showDesktopNotification(parsed.payload)
  })
}

function registerDesktopBrowserHandler() {
  if (browserHandlerInitialized) return
  browserHandlerInitialized = true
  ipcMain.handle(browserRequestChannel, (event, request) => {
    if (!isMainWindowMainFrame(event.senderFrame)) return null
    const parsed = parseBrowserRequest(request)
    if (!parsed) return null
    if (parsed.type === 'is-available') return Boolean(browserHost)
    if (!browserHost) return null
    if (parsed.type === 'get-state') return browserHost.getState()
    if (parsed.type === 'set-visible') {
      browserHost.setVisible(parsed.visible)
      return true
    }
    if (parsed.type === 'set-bounds') {
      browserHost.setBounds(parsed.rect)
      return true
    }
    return null
  })
}

function loginItemPathOptions() {
  return {
    executablePath: process.execPath,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
  }
}

function readLoginItemSettings() {
  try {
    return app.getLoginItemSettings(buildLoginItemQuery({ platform: process.platform, ...loginItemPathOptions() }))
  } catch {
    return null
  }
}

function autostartSupported() {
  return isAutostartSupported() && app.isPackaged
}

function readAutostartState() {
  const supported = autostartSupported()
  return {
    supported,
    openAtLogin: supported && readLoginItemSettings()?.openAtLogin === true,
  }
}

// 写失败不抛给渲染进程，回读系统状态并原样返回以保持开关与真实值一致
function writeAutostartEnabled(enabled) {
  if (!autostartSupported()) return readAutostartState()
  try {
    app.setLoginItemSettings(buildLoginItemSettings({
      enabled,
      platform: process.platform,
      ...loginItemPathOptions(),
    }))
  } catch {
    return readAutostartState()
  }
  return readAutostartState()
}

function resolveStartHidden() {
  return shouldStartHidden({
    platform: process.platform,
    argv: process.argv,
    loginItemSettings: readLoginItemSettings(),
  })
}

function registerDesktopAutostartHandler() {
  if (autostartHandlerInitialized) return
  autostartHandlerInitialized = true
  ipcMain.handle(autostartRequestChannel, (event, request) => {
    if (!isMainWindowMainFrame(event.senderFrame)) return null
    const parsed = parseAutostartRequest(request)
    if (!parsed) return null
    if (parsed.type === 'get-state') return readAutostartState()
    return writeAutostartEnabled(parsed.enabled)
  })
}

function hideMainWindow() {
  mainWindow?.hide()
}

function toggleMainWindow() {
  if (!mainWindow) return
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    hideMainWindow()
    return
  }
  showMainWindow()
}

function quitApp() {
  isQuitting = true
  app.quit()
}

function shouldQuitForUpdate(commandLine = process.argv) {
  return commandLine.includes(quitForUpdateArgument)
}

function handleSecondInstance(_event, commandLine) {
  if (shouldQuitForUpdate(commandLine)) {
    quitApp()
    return
  }

  showMainWindow()
}

function createWindow(url) {
  const initialTitleBarTheme = windowThemeController.getTitleBarTheme()
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    icon: trayAndMenuController.getBrowserFaviconIcon(),
    backgroundColor: initialTitleBarTheme.color,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: initialTitleBarTheme.color,
      symbolColor: initialTitleBarTheme.symbolColor,
      height: windowThemeController.titleBarHeight,
    },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const desktopWindow = mainWindow
  browserHost?.attachWindow(desktopWindow)
  windowThemeController.attachWindowTheme(desktopWindow, initialTitleBarTheme)

  mainWindow.webContents.on('context-menu', (_event, params) => {
    trayAndMenuController.showRendererContextMenu(params)
  })

  mainWindow.once('ready-to-show', () => {
    if (startHidden) {
      startHidden = false
    } else {
      mainWindow?.show()
    }
    trayAndMenuController.updateTrayMenu()
  })

  mainWindow.on('show', () => {
    trayAndMenuController.updateTrayMenu()
    void trayAndMenuController.refreshTrayLanguage()
    browserHost?.resume()
  })
  mainWindow.on('hide', () => {
    trayAndMenuController.updateTrayMenu()
    browserHost?.suspend()
  })

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    hideMainWindow()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    browserHost?.attachWindow(null)
    trayAndMenuController.updateTrayMenu()
  })

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isSameOriginUrl(targetUrl, quickForgeInstance?.url)) return
    event.preventDefault()
    if (isAllowedExternalUrl(targetUrl)) {
      void shell.openExternal(targetUrl)
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl === 'quickforge://exit') {
      quitApp()
      return { action: 'deny' }
    }

    if (isAllowedExternalUrl(targetUrl)) {
      void shell.openExternal(targetUrl)
    }
    return { action: 'deny' }
  })

  void mainWindow.loadURL(url)
}

async function disposeDesktopBrowserRuntime() {
  const host = browserHost
  const server = browserMcpServer
  browserHost = null
  browserMcpServer = null
  delete process.env.QUICKFORGE_DESKTOP_BROWSER_URL
  delete process.env.QUICKFORGE_DESKTOP_BROWSER_TOKEN
  host?.dispose()
  if (server?.close) {
    try {
      await server.close()
    } catch {
      return
    }
  }
}

async function startDesktopBrowserRuntime() {
  if (browserHost) return
  const host = createBrowserHost({
    screenshotDir: path.join(app.getPath('temp'), 'quickforge-browser'),
    onStateChange: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(browserStateChannel, state)
    },
  })
  browserHost = host
  try {
    const token = randomUUID()
    const runtime = await createDesktopBrowserMcpServer({ host, token })
    browserMcpServer = runtime
    process.env.QUICKFORGE_DESKTOP_BROWSER_URL = runtime.url
    process.env.QUICKFORGE_DESKTOP_BROWSER_TOKEN = token
  } catch {
    browserHost = null
    host.dispose()
  }
  registerDesktopBrowserHandler()
}

async function boot() {
  try {
    app.setName(appName)
    if (process.platform === 'win32') app.setAppUserModelId(appUserModelId)
    registerDesktopNotificationHandler()
    registerDesktopAutostartHandler()
    startHidden = resolveStartHidden()
    await ensureDesktopSecretKey({ app })
    await startDesktopBrowserRuntime()

    const desktopRuntimeVersion = await getDesktopRuntimeVersion({
      projectRoot,
      getFallbackVersion: () => app.getVersion(),
    })
    const inline = process.env.QUICKFORGE_DESKTOP_INLINE === '1'
    quickForgeInstance = await startQuickForge({
      host: process.env.QUICKFORGE_DESKTOP_HOST || '127.0.0.1',
      port: process.env.QUICKFORGE_DESKTOP_PORT || process.env.QUICKFORGE_PORT || 5177,
      cwd: app.getPath('home'),
      dataDir: process.env.QUICKFORGE_DESKTOP_DATA_DIR,
      workspaceDir: process.env.QUICKFORGE_DESKTOP_WORKSPACE_DIR,
      openBrowser: false,
      reuseExisting: inline ? false : 'same-version',
      expectedVersion: desktopRuntimeVersion,
      inline,
      networkRuntime: inline ? createDesktopNetworkRuntime() : undefined,
      terminal: process.platform === 'win32'
        || process.env.QUICKFORGE_DESKTOP_TERMINAL === '1',
      runtimeKind: 'desktop',
      detached: false,
      stdio: app.isPackaged ? 'ignore' : 'inherit',
    })

    if (quickForgeInstance.reused) {
      await disposeDesktopBrowserRuntime()
    }

    await windowThemeController.refreshTheme()
    createWindow(quickForgeInstance.url)
    trayAndMenuController.createTray()
    void trayAndMenuController.refreshTrayLanguage()
  } catch (error) {
    await disposeDesktopBrowserRuntime()
    const startupError = getStartupErrorMessage(error)
    await dialog.showMessageBox({
      type: 'error',
      title: 'QuickForge failed to start',
      message: startupError.message,
      detail: startupError.detail,
    })
    app.exit(1)
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else if (shouldQuitForUpdate()) {
  app.quit()
} else {
  app.on('second-instance', handleSecondInstance)

  app.on('will-quit', () => {
    void disposeDesktopBrowserRuntime()
    trayAndMenuController.destroyTray()
  })

  app.whenReady().then(boot)

  app.on('activate', () => {
    if (mainWindow) {
      showMainWindow()
      return
    }

    if (quickForgeInstance?.url) createWindow(quickForgeInstance.url)
  })

  app.on('before-quit', async (event) => {
    isQuitting = true
    if (isStopping) return
    if (!quickForgeInstance || quickForgeInstance.reused) {
      trayAndMenuController.destroyTray()
      return
    }

    event.preventDefault()
    isStopping = true
    const instance = quickForgeInstance
    quickForgeInstance = null
    try {
      await Promise.allSettled([
        stopQuickForge(instance),
        disposeDesktopBrowserRuntime(),
      ])
      trayAndMenuController.destroyTray()
    } finally {
      app.quit()
    }
  })
}
