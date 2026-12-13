import path from 'node:path'

const TRAY_TRANSLATIONS = {
  en: {
    open: 'Open QuickForge',
    hide: 'Hide QuickForge',
    show: 'Show QuickForge',
    quit: 'Quit QuickForge',
  },
  zh: {
    open: '打开 QuickForge',
    hide: '隐藏 QuickForge',
    show: '显示 QuickForge',
    quit: '退出 QuickForge',
  },
}

function normalizeLanguage(value) {
  return value === 'zh' || value === 'en' ? value : null
}

function getIconFromCandidates(nativeImage, iconCandidates) {
  for (const iconPath of iconCandidates) {
    const icon = nativeImage.createFromPath(iconPath)
    if (!icon.isEmpty()) return icon
  }

  return nativeImage.createEmpty()
}

// 创建桌面托盘、图标、托盘语言同步与渲染器右键菜单控制器
export function createTrayAndMenuController({
  app,
  appName,
  desktopDir,
  projectRoot,
  Menu,
  Tray,
  nativeImage,
  getMainWindow,
  getServiceUrl,
  onShow,
  onHide,
  onToggle,
  onQuit,
}) {
  let tray = null
  let trayLanguage = null

  function getSystemTrayLanguage() {
    const locale = app.getLocale?.() || ''
    return locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  }

  function getTrayLabels() {
    return TRAY_TRANSLATIONS[trayLanguage || getSystemTrayLanguage()] || TRAY_TRANSLATIONS.en
  }

  function getBrowserFaviconIcon() {
    return getIconFromCandidates(nativeImage, [
      path.join(desktopDir, 'assets', 'icon.png'),
      path.join(projectRoot, 'dist', 'pwa-icon-192.png'),
      path.join(projectRoot, 'public', 'pwa-icon-192.png'),
      path.join(desktopDir, 'assets', 'icon.ico'),
    ])
  }

  function getTrayIcon() {
    if (process.platform === 'win32') {
      const icon = getIconFromCandidates(nativeImage, [
        path.join(desktopDir, 'assets', 'icon.ico'),
        path.join(desktopDir, 'assets', 'icon.png'),
      ])
      if (!icon.isEmpty()) return icon
    }

    const icon = getBrowserFaviconIcon()
    if (icon.isEmpty()) return icon
    const size = process.platform === 'darwin' ? 18 : 16
    return icon.resize({ width: size, height: size })
  }

  function updateTrayMenu() {
    if (!tray) return

    const windowVisible = Boolean(getMainWindow()?.isVisible())
    const labels = getTrayLabels()
    const contextMenu = Menu.buildFromTemplate([
      {
        label: labels.open,
        click: onShow,
      },
      {
        label: windowVisible ? labels.hide : labels.show,
        click: windowVisible ? onHide : onShow,
      },
      { type: 'separator' },
      {
        label: labels.quit,
        click: onQuit,
      },
    ])

    tray.setContextMenu(contextMenu)
  }

  async function refreshTrayLanguage() {
    const serviceUrl = getServiceUrl()
    if (!serviceUrl) return null

    try {
      const response = await fetch(`${serviceUrl}/api/storage/settings/key/language`, {
        headers: { accept: 'application/json' },
      })
      if (!response.ok) return null
      const payload = await response.json()
      const language = normalizeLanguage(payload?.value)
      if (!language || language === trayLanguage) return language
      trayLanguage = language
      updateTrayMenu()
      return language
    } catch {
      return null
    }
  }

  function createTray() {
    if (tray) return

    tray = new Tray(getTrayIcon())
    tray.setToolTip(appName)
    updateTrayMenu()

    tray.on('click', () => {
      void refreshTrayLanguage()
      if (process.platform === 'darwin') {
        onShow()
        return
      }
      onToggle()
    })

    tray.on('right-click', () => {
      void refreshTrayLanguage().finally(updateTrayMenu)
    })
  }

  function destroyTray() {
    if (!tray) return
    tray.destroy?.()
    tray = null
  }

  function showRendererContextMenu(params) {
    const mainWindow = getMainWindow()
    if (!mainWindow) return

    const editFlags = params.editFlags || {}
    const hasSelection = Boolean(params.selectionText?.trim())
    const template = params.isEditable
      ? [
          { role: 'undo', enabled: Boolean(editFlags.canUndo) },
          { role: 'redo', enabled: Boolean(editFlags.canRedo) },
          { type: 'separator' },
          { role: 'cut', enabled: Boolean(editFlags.canCut) },
          { role: 'copy', enabled: Boolean(editFlags.canCopy || hasSelection) },
          { role: 'paste', enabled: Boolean(editFlags.canPaste) },
          { type: 'separator' },
          { role: 'selectAll', enabled: Boolean(editFlags.canSelectAll) },
        ]
      : hasSelection
        ? [
            { role: 'copy' },
            { type: 'separator' },
            { role: 'selectAll' },
          ]
        : []

    if (template.length === 0) return
    Menu.buildFromTemplate(template).popup({ window: mainWindow })
  }

  return {
    createTray,
    destroyTray,
    getBrowserFaviconIcon,
    refreshTrayLanguage,
    showRendererContextMenu,
    updateTrayMenu,
  }
}
