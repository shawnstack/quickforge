const WINDOWS_FILE_URI_REGEX = /^file:\/\/\/?([A-Za-z]:[\\/].*)$/i
const GENERIC_FILE_URI_REGEX = /^file:\/\/([^/]*)(.*)$/i
const WINDOWS_ABS_PATH_REGEX = /^[A-Za-z]:[\\/]/
const RELATIVE_DOT_PATH_REGEX = /^\.\.?[\\/]/
const UNIX_LOCAL_ABS_PATH_REGEX = /^\/(?:Users|home|workspace|mnt|Volumes|private|tmp|var|opt|etc|root)\/.+/
const URI_SCHEME_PREFIX_REGEX = /^([A-Za-z][A-Za-z0-9+.-]*):/
const HASH_LINE_REGEX = /^#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i
const LINE_COL_SUFFIX_REGEX = /:\d+(?::\d+)?$/
const COLON_LINE_COL_REGEX = /:(\d+):\d+$/
const COLON_LINE_ONLY_REGEX = /:(\d+)$/
const SINGLE_FILE_NAME_REGEX = /^[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,10}$/
const PERCENT_ENCODED_REGEX = /%[0-9A-Fa-f]{2}/
const HOST_TLD_EXTENSIONS = new Set([
  'com',
  'cn',
  'org',
  'net',
  'edu',
  'gov',
  'io',
  'ai',
  'app',
  'dev',
  'co',
  'me',
  'uk',
  'de',
  'jp',
])

export type MarkdownLinkClassification =
  | { kind: 'external'; href: string }
  | { kind: 'protocol'; href: string }
  | { kind: 'hash'; href: string }
  | { kind: 'internal'; href: string }
  | { kind: 'invalid' }

function stripQueryAndHash(value: string): string {
  const index = value.search(/[?#]/)
  return index >= 0 ? value.slice(0, index) : value
}

function safeDecodePercent(value: string): string {
  if (!PERCENT_ENCODED_REGEX.test(value)) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function stripLineColumnSuffix(value: string): string {
  return value.replace(LINE_COL_SUFFIX_REGEX, '')
}

function extractMarkdownHrefLine(rawHref: string): number | undefined {
  const hashIndex = rawHref.indexOf('#')
  if (hashIndex >= 0) {
    const hashMatch = HASH_LINE_REGEX.exec(rawHref.slice(hashIndex))
    if (hashMatch) {
      const line = Number.parseInt(hashMatch[1], 10)
      if (Number.isFinite(line) && line > 0) return line
    }
  }
  const withoutQueryAndHash = safeDecodePercent(stripQueryAndHash(rawHref)).trim()
  const colonMatch = COLON_LINE_COL_REGEX.exec(withoutQueryAndHash) ?? COLON_LINE_ONLY_REGEX.exec(withoutQueryAndHash)
  if (colonMatch) {
    const beforeColon = withoutQueryAndHash.slice(0, colonMatch.index)
    if (beforeColon && !/^[A-Za-z]$/.test(beforeColon)) {
      const line = Number.parseInt(colonMatch[1], 10)
      if (Number.isFinite(line) && line > 0) return line
    }
  }
  return undefined
}

function finalizeLocalPath(rawPath: string): string | null {
  const stripped = stripLineColumnSuffix(safeDecodePercent(stripQueryAndHash(rawPath))).trim()
  if (!stripped || stripped === '.' || stripped === '..' || stripped.includes('\0')) return null
  return stripped
}

/**
 * Resolves a Markdown link href to a local file path when it targets a `file://`
 * URI, an OS absolute path, or a workspace-relative file path. Returns null for
 * external URLs, in-page hashes, app routes, and unsupported/unsafe schemes.
 */
export function resolveMarkdownLocalFileHref(rawHref: string | undefined): string | null {
  if (typeof rawHref !== 'string') return null
  const trimmed = rawHref.trim()
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('?') || trimmed.startsWith('//')) {
    return null
  }
  const normalized = trimmed.replace(/%5c/gi, '\\')

  const windowsFileUri = WINDOWS_FILE_URI_REGEX.exec(normalized)
  if (windowsFileUri) {
    return finalizeLocalPath(windowsFileUri[1])
  }

  const genericFileUri = GENERIC_FILE_URI_REGEX.exec(normalized)
  if (genericFileUri) {
    const host = genericFileUri[1].toLowerCase()
    if (host !== '' && host !== 'localhost') return null
    const pathname = genericFileUri[2]
    if (!pathname.startsWith('/') || pathname === '/') return null
    const decoded = stripLineColumnSuffix(safeDecodePercent(stripQueryAndHash(pathname))).trim()
    if (!decoded || decoded === '/' || decoded.includes('\0')) return null
    return /^\/[A-Za-z]:[\\/]/.test(decoded) ? decoded.slice(1) : decoded
  }

  if (WINDOWS_ABS_PATH_REGEX.test(normalized)) {
    return finalizeLocalPath(normalized)
  }

  if (normalized.startsWith('/')) {
    if (!UNIX_LOCAL_ABS_PATH_REGEX.test(normalized)) return null
    return finalizeLocalPath(normalized)
  }

  const pathOnly = stripQueryAndHash(normalized)
  const schemeMatch = URI_SCHEME_PREFIX_REGEX.exec(pathOnly)
  if (schemeMatch) {
    const colonIndex = schemeMatch[1].length
    const slashIndex = pathOnly.search(/[\\/]/)
    const isFileNameWithLine = schemeMatch[1].includes('.') && LINE_COL_SUFFIX_REGEX.test(pathOnly)
    if (!isFileNameWithLine && (slashIndex === -1 || colonIndex < slashIndex)) return null
  }

  const cleaned = finalizeLocalPath(normalized)
  if (!cleaned) return null

  if (RELATIVE_DOT_PATH_REGEX.test(cleaned)) {
    return cleaned
  }

  if (cleaned.includes('/') || cleaned.includes('\\')) {
    return /^[/\\]+$/.test(cleaned) ? null : cleaned
  }

  if (SINGLE_FILE_NAME_REGEX.test(cleaned)) {
    const extension = cleaned.slice(cleaned.lastIndexOf('.') + 1).toLowerCase()
    return HOST_TLD_EXTENSIONS.has(extension) ? null : cleaned
  }

  return null
}

/** 解析 Markdown 本地文件链接为规范路径与可选目标行号（保留 `#L行号` / `:行号` 以便侧边栏跳转）。 */
export function resolveMarkdownLocalFileTarget(rawHref: string | undefined): { path: string; line?: number } | null {
  const path = resolveMarkdownLocalFileHref(rawHref)
  if (!path || typeof rawHref !== 'string') return null
  const line = extractMarkdownHrefLine(rawHref.trim())
  return line ? { path, line } : { path }
}

/**
 * Classifies a rendered Markdown anchor href so only safe external/internal
 * URLs open in a new tab, in-page hashes stay on the page, and empty/sanitized
 * hrefs degrade instead of navigating to the current session URL.
 */
export function classifyMarkdownLinkHref(rawHref: string | undefined): MarkdownLinkClassification {
  if (typeof rawHref !== 'string') return { kind: 'invalid' }
  const href = rawHref.trim()
  if (!href) return { kind: 'invalid' }
  if (href.startsWith('#')) return { kind: 'hash', href }
  if (/^https?:\/\//i.test(href) || href.startsWith('//')) return { kind: 'external', href }
  if (/^mailto:/i.test(href)) return { kind: 'protocol', href }
  if (href.startsWith('/')) return { kind: 'internal', href }
  return { kind: 'invalid' }
}
