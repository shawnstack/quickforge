import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { isAllowedExternalUrl, isSameOriginUrl } from '../../desktop/lib/window-security.mjs'
import { createWindowThemeController } from '../../desktop/lib/window-theme.mjs'
import { createTrayAndMenuController } from '../../desktop/lib/tray-and-menu.mjs'

const read = (relativePath) => readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')

const proxyMock = vi.hoisted(() => {
  const sessionStub = {
    setProxy: vi.fn(async () => {}),
    closeAllConnections: vi.fn(async () => {}),
    fetch: vi.fn(async () => ({ via: 'electron-session' })),
  }
  return {
    sessionStub,
    session: {
      fromPartition: vi.fn(() => sessionStub),
    },
  }
})

vi.mock('electron', () => ({ session: proxyMock.session }))

const { createDesktopNetworkRuntime } = await import('../../desktop/system-proxy-runtime.mjs')

describe('desktop window security helpers', () => {
  it('allows only http, https, and mailto for external shell opening', () => {
    expect(isAllowedExternalUrl('https://github.com/shawnstack/quickforge')).toBe(true)
    expect(isAllowedExternalUrl('http://example.com')).toBe(true)
    expect(isAllowedExternalUrl('mailto:user@example.com')).toBe(true)

    for (const blocked of [
      'file:///C:/Windows/System32/calc.exe',
      'smb://attacker/share/payload.exe',
      'ms-msdt:/id',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'quickforge://exit',
      '',
      'not a url',
      null,
    ]) {
      expect(isAllowedExternalUrl(blocked)).toBe(false)
    }
  })

  it('strictly compares origin against the local QuickForge service URL', () => {
    expect(isSameOriginUrl('http://127.0.0.1:5177/chat/123', 'http://127.0.0.1:5177')).toBe(true)
    expect(isSameOriginUrl('http://127.0.0.1:5178/', 'http://127.0.0.1:5177')).toBe(false)
    expect(isSameOriginUrl('https://evil.example/', 'http://127.0.0.1:5177')).toBe(false)
    expect(isSameOriginUrl('file:///index.html', 'http://127.0.0.1:5177')).toBe(false)
    expect(isSameOriginUrl('http://127.0.0.1:5177/', null)).toBe(false)
  })
})

describe('desktop window theme & tray controllers', () => {
  it('reserves traffic-light inset on darwin, skips setTitleBarOverlay on darwin, and guards destroyed or cross-origin windows', () => {
    const events = new Map()
    const insertCSS = vi.fn(async () => {})
    const executeJavaScript = vi.fn(async () => 'light')
    let currentUrl = 'https://evil.example/'
    let destroyed = false
    const win = {
      isDestroyed: () => destroyed,
      setBackgroundColor: vi.fn(),
      setTitleBarOverlay: vi.fn(),
      webContents: {
        getURL: () => currentUrl,
        on: (name, handler) => events.set(name, handler),
        insertCSS,
        executeJavaScript,
      },
    }
    const controller = createWindowThemeController({
      getMainWindow: () => win,
      getServiceUrl: () => 'http://127.0.0.1:5177',
      platform: 'darwin',
    })

    controller.applyTheme('dark')
    expect(win.setBackgroundColor).toHaveBeenCalledWith('#18181b')
    expect(win.setTitleBarOverlay).not.toHaveBeenCalled()

    controller.attachWindowTheme(win, controller.getTitleBarTheme('light'))
    events.get('dom-ready')()
    expect(insertCSS).not.toHaveBeenCalled()
    expect(executeJavaScript).not.toHaveBeenCalled()

    currentUrl = 'http://127.0.0.1:5177/app'
    events.get('dom-ready')()
    expect(insertCSS).toHaveBeenCalledTimes(1)
    expect(insertCSS.mock.calls[0][0]).toContain('padding-left: 78px')

    destroyed = true
    win.setBackgroundColor.mockClear()
    controller.applyTheme('light')
    expect(win.setBackgroundColor).not.toHaveBeenCalled()
  })

  it('prefers raster icon candidates over SVG and destroys tray cleanly', () => {
    const triedPaths = []
    const destroySpy = vi.fn()
    const trayInstance = {
      setToolTip: vi.fn(),
      setContextMenu: vi.fn(),
      on: vi.fn(),
      destroy: destroySpy,
    }
    const controller = createTrayAndMenuController({
      app: { getLocale: () => 'zh-CN' },
      appName: 'QuickForge',
      desktopDir: '/app/desktop',
      projectRoot: '/app',
      Menu: { buildFromTemplate: vi.fn((tpl) => tpl) },
      Tray: vi.fn(function MockTray() { return trayInstance }),
      nativeImage: {
        createFromPath: (candidate) => {
          triedPaths.push(candidate)
          return {
            isEmpty: () => candidate.endsWith('.svg'),
            resize: () => ({ isEmpty: () => false }),
          }
        },
        createEmpty: () => ({ isEmpty: () => true }),
      },
      getMainWindow: () => null,
      getServiceUrl: () => null,
      onShow: () => {},
      onHide: () => {},
      onToggle: () => {},
      onQuit: () => {},
    })

    controller.getBrowserFaviconIcon()
    expect(triedPaths[0]).toMatch(/icon\.png$/)

    controller.createTray()
    controller.destroyTray()
    expect(destroySpy).toHaveBeenCalledTimes(1)
  })
})

describe('desktop system proxy runtime', () => {
  it('treats bracketed IPv6 loopback URLs as loopback and does not corrupt mode when setProxy rejects', async () => {
    const directFetch = vi.fn(async () => ({ via: 'node-fetch' }))
    proxyMock.sessionStub.fetch.mockClear()
    proxyMock.sessionStub.setProxy.mockClear()
    proxyMock.sessionStub.closeAllConnections.mockClear()

    const runtime = createDesktopNetworkRuntime({ directFetch })
    await runtime.fetch('http://[::1]:5177/api/health')
    await runtime.fetch('http://[::ffff:127.0.0.1]:5177/api/health')
    expect(directFetch).toHaveBeenCalledTimes(2)
    expect(proxyMock.sessionStub.fetch).not.toHaveBeenCalled()

    await runtime.fetch('https://example.com')
    expect(proxyMock.sessionStub.fetch).toHaveBeenCalledTimes(1)

    proxyMock.sessionStub.setProxy.mockRejectedValueOnce(new Error('proxy error'))
    await expect(runtime.apply({ mode: 'system' })).rejects.toThrow('proxy error')

    proxyMock.sessionStub.setProxy.mockClear()
    await runtime.refresh()
    expect(proxyMock.sessionStub.setProxy).not.toHaveBeenCalled()
  })
})

describe('desktop main, installer, and build script hardening contracts', () => {
  it('enforces main-window navigation guard, openExternal whitelist, graceful quit, and reused-server browser cleanup', () => {
    const mainSource = read('desktop/electron-main.mjs')
    expect(mainSource).toContain("mainWindow.webContents.on('will-navigate'")
    expect(mainSource).toContain('isAllowedExternalUrl(targetUrl)')
    expect(mainSource).toContain('isSameOriginUrl(senderFrame.url, quickForgeInstance.url)')
    expect(mainSource).toContain('if (quickForgeInstance.reused)')
    expect(mainSource).toContain('await disposeDesktopBrowserRuntime()')
    const beforeQuit = mainSource.match(/app\.on\('before-quit',[\s\S]*?\n {2}\}\)/)?.[0] ?? ''
    expect(beforeQuit).not.toContain('app.exit(0)')
    expect(beforeQuit).toContain('app.quit()')
  })

  it('passes install paths via environment variables and uses non-blocking Exec in NSIS installer', () => {
    const nsh = read('desktop/installer.nsh')
    expect(nsh).toContain('SetEnvironmentVariable(t "QF_INSTDIR"')
    expect(nsh).toContain('$$env:QF_INSTDIR')
    expect(nsh).not.toContain("'$INSTDIR'")
    expect(nsh).not.toContain('ExecWait \'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" --quit-for-update\'')
    expect(nsh).toContain('Exec \'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" --quit-for-update\'')
  })

  it('applies the NSIS patch across all Windows-capable desktop build scripts', () => {
    const pkg = JSON.parse(read('package.json'))
    expect(pkg.scripts['desktop:build']).toContain('desktop/nsis-patch/apply.mjs')
    expect(pkg.scripts['desktop:build:win']).toContain('desktop/nsis-patch/apply.mjs')
    expect(pkg.scripts['desktop:build:all']).toContain('desktop/nsis-patch/apply.mjs')
  })
})
