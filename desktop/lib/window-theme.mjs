import { isSameOriginUrl } from './window-security.mjs'

const DESKTOP_TITLE_BAR_THEMES = {
  light: {
    color: '#f3f4f6',
    symbolColor: '#111827',
  },
  dark: {
    color: '#18181b',
    symbolColor: '#f4f4f5',
  },
}

function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : 'light'
}

function getDesktopThemeFromColor(color) {
  if (typeof color !== 'string') return null
  const normalizedColor = color.toLowerCase()
  if (normalizedColor === DESKTOP_TITLE_BAR_THEMES.dark.color) return 'dark'
  if (normalizedColor === DESKTOP_TITLE_BAR_THEMES.light.color) return 'light'
  return null
}

function buildDesktopTitleBarCss(titleBarHeight, initialColor, platform) {
  const darwinRules = platform === 'darwin'
    ? `
      body.quickforge-desktop-app .quickforge-desktop-titlebar {
        height: ${titleBarHeight}px;
        padding-left: 78px;
      }

      body.quickforge-desktop-app .quickforge-desktop-titlebar-trigger {
        height: ${titleBarHeight}px;
        transform: none;
      }

      body.quickforge-desktop-app .quickforge-desktop-titlebar-menu {
        left: 78px;
        top: ${titleBarHeight}px;
      }
    `
    : ''
  return `
      body.quickforge-desktop-app {
        --quickforge-desktop-titlebar-height: ${titleBarHeight}px;
        background: var(--quickforge-desktop-titlebar-bg, ${initialColor});
        transition: background-color 160ms ease;
      }

      body.quickforge-desktop-app #root {
        padding-top: ${titleBarHeight}px;
      }

      body.quickforge-desktop-app #root > .h-screen {
        height: calc(100vh - ${titleBarHeight}px);
      }

      body.quickforge-desktop-app .quickforge-desktop-titlebar {
        display: flex;
        background: var(--quickforge-desktop-titlebar-bg, ${initialColor});
        -webkit-app-region: drag;
        user-select: none;
      }

      body.quickforge-desktop-app .quickforge-desktop-titlebar-trigger,
      body.quickforge-desktop-app .quickforge-desktop-titlebar-menu,
      body.quickforge-desktop-app .quickforge-desktop-titlebar-menu * {
        -webkit-app-region: no-drag;
      }
      ${darwinRules}
    `
}

function buildDesktopThemeSyncScript(rendererThemeColors) {
  return `
      document.body.classList.add('quickforge-desktop-app');
      window.__quickforgeDesktopApp = true;
      (() => {
        const themeColors = ${JSON.stringify(rendererThemeColors)};
        const syncDesktopTheme = () => {
          const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
          const color = themeColors[theme];
          window.__quickforgeDesktopTheme = theme;
          document.body?.style.setProperty('--quickforge-desktop-titlebar-bg', color);
          let themeColorMeta = document.querySelector('meta[name="theme-color"]');
          if (!themeColorMeta) {
            themeColorMeta = document.createElement('meta');
            themeColorMeta.setAttribute('name', 'theme-color');
            document.head.appendChild(themeColorMeta);
          }
          if (themeColorMeta.getAttribute('content') !== color) {
            themeColorMeta.setAttribute('content', color);
          }
          return theme;
        };
        syncDesktopTheme();
        if (!window.__quickforgeDesktopThemeObserver) {
          window.__quickforgeDesktopThemeObserver = new MutationObserver(syncDesktopTheme);
          window.__quickforgeDesktopThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        }
        return window.__quickforgeDesktopTheme;
      })();
    `
}

// 创建桌面标题栏主题同步与窗口样式注入控制器
export function createWindowThemeController({ getMainWindow, getServiceUrl, platform = process.platform }) {
  const titleBarHeight = platform === 'darwin' ? 28 : 32
  let desktopTheme = 'light'

  function getTitleBarTheme(theme = desktopTheme) {
    const { color, symbolColor } = DESKTOP_TITLE_BAR_THEMES[normalizeTheme(theme)]
    return {
      color,
      overlay: {
        color: platform === 'win32' ? '#00000000' : color,
        symbolColor,
        height: titleBarHeight,
      },
    }
  }

  function applyTheme(theme = desktopTheme) {
    desktopTheme = normalizeTheme(theme)
    const titleBarTheme = getTitleBarTheme(desktopTheme)
    const mainWindow = getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed?.()) return
    mainWindow.setBackgroundColor(titleBarTheme.color)
    if (platform !== 'darwin') {
      mainWindow.setTitleBarOverlay?.(titleBarTheme.overlay)
    }
  }

  async function refreshTheme() {
    const serviceUrl = getServiceUrl()
    if (!serviceUrl) return null

    try {
      const response = await fetch(`${serviceUrl}/api/storage/settings/key/appearance-settings`, {
        headers: { accept: 'application/json' },
      })
      if (!response.ok) return null
      const payload = await response.json()
      const theme = normalizeTheme(payload?.value?.theme)
      applyTheme(theme)
      return theme
    } catch {
      return null
    }
  }

  function attachWindowTheme(desktopWindow, initialTitleBarTheme) {
    const rendererThemeColors = Object.fromEntries(
      Object.entries(DESKTOP_TITLE_BAR_THEMES).map(([theme, value]) => [theme, value.color]),
    )

    desktopWindow.webContents.on('did-change-theme-color', (_event, color) => {
      if (desktopWindow !== getMainWindow() || desktopWindow.isDestroyed()) return
      const theme = getDesktopThemeFromColor(color)
      if (theme) applyTheme(theme)
    })

    desktopWindow.webContents.on('dom-ready', () => {
      if (desktopWindow !== getMainWindow() || desktopWindow.isDestroyed?.()) return
      const serviceUrl = getServiceUrl()
      const currentUrl = desktopWindow.webContents.getURL?.()
      if (serviceUrl && currentUrl && !isSameOriginUrl(currentUrl, serviceUrl)) return
      void desktopWindow.webContents.insertCSS(
        buildDesktopTitleBarCss(titleBarHeight, initialTitleBarTheme.color, platform),
      )
      void desktopWindow.webContents.executeJavaScript(
        buildDesktopThemeSyncScript(rendererThemeColors),
      ).then((theme) => {
        applyTheme(theme)
      }).catch(() => undefined)
    })
  }

  return {
    titleBarHeight,
    getTitleBarTheme,
    applyTheme,
    refreshTheme,
    attachWindowTheme,
  }
}
