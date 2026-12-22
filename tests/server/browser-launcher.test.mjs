import { describe, expect, it } from 'vitest'
import { buildChromiumLaunchArgs, detectChromiumExecutable } from '../../server/browser/chromium-launcher.mjs'
import {
  buildAcceptLanguage,
  buildNormalizedUserAgentConfig,
  resolveBrowserLocale,
} from '../../server/browser/user-agent.mjs'

describe('chromium launch args and detection', () => {
  it('builds hardened loopback headless args with anti-throttling and platform-specific flags', () => {
    const winArgs = buildChromiumLaunchArgs({
      userDataDir: 'C:\\tmp\\profile',
      viewportWidth: 100,
      viewportHeight: 80,
      platform: 'win32',
      env: { QUICKFORGE_BROWSER_LANG: 'zh-CN' },
    })
    expect(winArgs).toContain('--headless=new')
    expect(winArgs).toContain('--remote-debugging-port=0')
    expect(winArgs).toContain('--remote-debugging-address=127.0.0.1')
    expect(winArgs).toContain('--disable-background-timer-throttling')
    expect(winArgs).toContain('--disable-backgrounding-occluded-windows')
    expect(winArgs).toContain('--disable-renderer-backgrounding')
    expect(winArgs).toContain('--lang=zh-CN')
    expect(winArgs).toContain('--force-device-scale-factor=2')
    expect(winArgs).toContain('--window-size=320,200')
    expect(winArgs).toContain('--user-data-dir=C:\\tmp\\profile')
    expect(winArgs).not.toContain('--disable-dev-shm-usage')
    expect(winArgs).not.toContain('--use-mock-keychain')

    const customDprArgs = buildChromiumLaunchArgs({
      deviceScaleFactor: 1.5,
      env: { QUICKFORGE_BROWSER_LANG: 'en-US' },
    })
    expect(customDprArgs).toContain('--force-device-scale-factor=1.5')

    const clampedDprArgs = buildChromiumLaunchArgs({
      env: { QUICKFORGE_BROWSER_DPR: '4' },
    })
    expect(clampedDprArgs).toContain('--force-device-scale-factor=2')

    const linuxArgs = buildChromiumLaunchArgs({
      platform: 'linux',
      env: { QUICKFORGE_BROWSER_LANG: 'en-US' },
    })
    expect(linuxArgs).toContain('--disable-dev-shm-usage')
    expect(linuxArgs).toContain('--password-store=basic')

    const macArgs = buildChromiumLaunchArgs({
      platform: 'darwin',
      env: { QUICKFORGE_BROWSER_HEADLESS: '0', QUICKFORGE_BROWSER_USER_AGENT: 'CustomUA/1.0' },
    })
    expect(macArgs).toContain('--use-mock-keychain')
    expect(macArgs).not.toContain('--headless=new')
    expect(macArgs).toContain('--user-agent=CustomUA/1.0')
  })

  it('detects external CDP URL, configured executable, and missing executable errors', () => {
    expect(detectChromiumExecutable({
      env: { QUICKFORGE_BROWSER_CDP_URL: 'http://127.0.0.1:9222' },
    })).toEqual({
      available: true,
      mode: 'external-cdp',
      cdpUrl: 'http://127.0.0.1:9222',
      executablePath: '',
    })

    expect(detectChromiumExecutable({
      env: { QUICKFORGE_BROWSER_EXECUTABLE: '/missing/chrome' },
      existsSync: () => false,
    })).toMatchObject({
      available: false,
      mode: 'unavailable',
    })

    expect(detectChromiumExecutable({
      env: { QUICKFORGE_BROWSER_EXECUTABLE: '/opt/chrome' },
      existsSync: (p) => p === '/opt/chrome',
    })).toEqual({
      available: true,
      mode: 'launch',
      executablePath: '/opt/chrome',
    })
  })
})

describe('browser User-Agent and Client Hints normalization', () => {
  it('replaces HeadlessChrome with Chrome and keeps Client Hints metadata and acceptLanguage valid', () => {
    const override = buildNormalizedUserAgentConfig(
      {
        product: 'Chrome/159.0.8154.113',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36',
      },
      {
        platform: 'win32',
        arch: 'x64',
        release: '10.0.22631',
        locale: 'zh-CN',
        env: {},
      },
    )

    expect(override).not.toBeNull()
    expect(override.userAgent).not.toContain('HeadlessChrome')
    expect(override.userAgent).toContain('Chrome/159.0.0.0')
    expect(override.acceptLanguage).toBe('zh-CN,zh')
    expect(override.platform).toBe('Win32')
    expect(override.userAgentMetadata).toMatchObject({
      fullVersion: '159.0.8154.113',
      platform: 'Windows',
      architecture: 'x86',
      bitness: '64',
      mobile: false,
    })
    expect(override.userAgentMetadata.brands).toContainEqual({ brand: 'Google Chrome', version: '159' })
    expect(override.userAgentMetadata.brands).toContainEqual({ brand: 'Chromium', version: '159' })
  })

  it('recognizes Microsoft Edge brand and leaves non-headless external browsers untouched by default', () => {
    const edgeOverride = buildNormalizedUserAgentConfig(
      {
        product: 'Edg/131.0.2903.86',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      },
      { platform: 'win32', arch: 'x64', locale: 'en-US', env: {} },
    )
    expect(edgeOverride.userAgentMetadata.brands).toContainEqual({ brand: 'Microsoft Edge', version: '131' })

    const externalDesktop = buildNormalizedUserAgentConfig(
      {
        product: 'Chrome/159.0.8154.113',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
      },
      { env: {} },
    )
    expect(externalDesktop).toBeNull()
  })

  it('honors QUICKFORGE_BROWSER_USER_AGENT override and formats pure comma-separated acceptLanguage', () => {
    const custom = buildNormalizedUserAgentConfig(
      {
        product: 'Chrome/159.0.8154.113',
        userAgent: 'Mozilla/5.0 Chrome/159.0.0.0',
      },
      {
        platform: 'darwin',
        arch: 'arm64',
        env: { QUICKFORGE_BROWSER_USER_AGENT: 'Mozilla/5.0 Custom/2.0', QUICKFORGE_BROWSER_LANG: 'ja-JP' },
      },
    )
    expect(custom).toMatchObject({
      userAgent: 'Mozilla/5.0 Custom/2.0',
      acceptLanguage: 'ja-JP,ja',
      platform: 'MacIntel',
    })
    expect(buildAcceptLanguage('zh_CN.UTF-8')).toBe('zh-CN,zh')
    expect(buildAcceptLanguage('en')).toBe('en')
    expect(resolveBrowserLocale({ env: { QUICKFORGE_BROWSER_LANG: 'fr-FR' } })).toBe('fr-FR')
  })
})
