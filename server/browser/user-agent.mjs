import os from 'node:os'

const HEADLESS_CHROME_RE = /HeadlessChrome\/(\d+(?:\.\d+)*)/i
const CHROME_VERSION_RE = /(?:HeadlessChrome|Chrome)\/(\d+(?:\.\d+)*)/i
const EDGE_VERSION_RE = /Edg\/(\d+(?:\.\d+)*)/i
const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/

function normalizeLocale(rawLocale) {
  if (typeof rawLocale !== 'string') return ''
  const cleaned = rawLocale.trim().replace(/_/g, '-').split('.')[0]
  return LOCALE_RE.test(cleaned) ? cleaned : ''
}

/** 解析当前运行环境的标准 BCP-47 语言标签，用于启动参数与 Accept-Language。 */
export function resolveBrowserLocale({ env = process.env, fallback = 'en-US' } = {}) {
  const configured = normalizeLocale(env.QUICKFORGE_BROWSER_LANG)
  if (configured) return configured
  try {
    const systemLocale = normalizeLocale(Intl.DateTimeFormat().resolvedOptions().locale)
    if (systemLocale) return systemLocale
  } catch {
    return fallback
  }
  return fallback
}

/** 根据语言标签生成 CDP Emulation.setUserAgentOverride 所需的纯逗号分隔语言列表（Chromium 会自动补 q 权重并同步到 navigator.languages）。 */
export function buildAcceptLanguage(locale) {
  const normalized = normalizeLocale(locale)
  if (!normalized) return 'en-US,en'
  const base = normalized.split('-')[0].toLowerCase()
  if (base === normalized.toLowerCase()) return normalized
  return `${normalized},${base}`
}

function resolvePlatformMetadata(platform = process.platform, arch = process.arch, release = os.release()) {
  const architecture = arch === 'arm64' || arch === 'arm' ? 'arm' : 'x86'
  const bitness = arch === 'ia32' || arch === 'arm' ? '32' : '64'

  if (platform === 'win32') {
    return {
      navigatorPlatform: 'Win32',
      chPlatform: 'Windows',
      platformVersion: typeof release === 'string' && release ? release : '15.0.0',
      architecture,
      bitness,
    }
  }
  if (platform === 'darwin') {
    return {
      navigatorPlatform: 'MacIntel',
      chPlatform: 'macOS',
      platformVersion: '14.0.0',
      architecture,
      bitness,
    }
  }
  return {
    navigatorPlatform: architecture === 'arm' ? 'Linux aarch64' : 'Linux x86_64',
    chPlatform: 'Linux',
    platformVersion: typeof release === 'string' && release ? release.split('-')[0] : '6.0.0',
    architecture,
    bitness,
  }
}

function extractVersions(versionInfo, normalizedUa) {
  const product = typeof versionInfo?.product === 'string' ? versionInfo.product : ''
  const edgeMatch = EDGE_VERSION_RE.exec(product) || EDGE_VERSION_RE.exec(normalizedUa)
  const chromeMatch = CHROME_VERSION_RE.exec(product) || CHROME_VERSION_RE.exec(normalizedUa)
  const fullVersion = edgeMatch?.[1] || chromeMatch?.[1] || ''
  const chromeFullVersion = chromeMatch?.[1] || fullVersion
  const major = fullVersion ? fullVersion.split('.')[0] : ''
  const chromeMajor = chromeFullVersion ? chromeFullVersion.split('.')[0] : major
  return {
    isEdge: Boolean(edgeMatch),
    fullVersion,
    chromeFullVersion,
    major,
    chromeMajor,
  }
}

/**
 * 基于真实 Chromium 版本信息构造标准桌面 User-Agent 与同步的 Client Hints 元数据。
 * 仅在检测到 HeadlessChrome UA 或显式配置自定义 UA 时返回覆写对象，避免修改用户外部附着浏览器的原始身份。
 */
export function buildNormalizedUserAgentConfig(versionInfo, {
  platform = process.platform,
  arch = process.arch,
  release = os.release(),
  locale,
  env = process.env,
  customUserAgent,
} = {}) {
  const configuredUa = typeof customUserAgent === 'string'
    ? customUserAgent.trim()
    : (typeof env.QUICKFORGE_BROWSER_USER_AGENT === 'string' ? env.QUICKFORGE_BROWSER_USER_AGENT.trim() : '')
  const rawUa = typeof versionInfo?.userAgent === 'string' ? versionInfo.userAgent.trim() : ''
  const isHeadlessUa = HEADLESS_CHROME_RE.test(rawUa)

  if (!configuredUa && !isHeadlessUa) {
    return null
  }

  const userAgent = configuredUa || rawUa.replace(/HeadlessChrome\//gi, 'Chrome/')
  const effectiveLocale = normalizeLocale(locale) || resolveBrowserLocale({ env })
  const acceptLanguage = buildAcceptLanguage(effectiveLocale)
  const platformMeta = resolvePlatformMetadata(platform, arch, release)
  const versions = extractVersions(versionInfo, userAgent)

  const override = {
    userAgent,
    acceptLanguage,
    platform: platformMeta.navigatorPlatform,
  }

  if (versions.major) {
    const primaryBrand = versions.isEdge ? 'Microsoft Edge' : 'Google Chrome'
    override.userAgentMetadata = {
      brands: [
        { brand: 'Not/A)Brand', version: '8' },
        { brand: 'Chromium', version: versions.chromeMajor },
        { brand: primaryBrand, version: versions.major },
      ],
      fullVersionList: [
        { brand: 'Not/A)Brand', version: '8.0.0.0' },
        { brand: 'Chromium', version: versions.chromeFullVersion },
        { brand: primaryBrand, version: versions.fullVersion },
      ],
      fullVersion: versions.fullVersion,
      platform: platformMeta.chPlatform,
      platformVersion: platformMeta.platformVersion,
      architecture: platformMeta.architecture,
      model: '',
      mobile: false,
      bitness: platformMeta.bitness,
      wow64: false,
    }
  }

  return override
}
