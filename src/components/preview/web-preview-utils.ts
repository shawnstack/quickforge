import { t, type AppTextKey } from '@/lib/i18n'
import type { LiveBrowserState } from '@/lib/browser-stream-client'
import { workspacePreviewUrl } from '@/components/workspace/artifact-preview-utils'

export const IMAGE_ZOOM_MIN = 25
export const IMAGE_ZOOM_MAX = 400
export const IMAGE_ZOOM_STEP = 25
export const FRAME_ZOOM_MIN = 30
export const FRAME_ZOOM_MAX = 200
export const FRAME_ZOOM_STEP = 10

export type BrowserViewportMode = 'auto' | 'fit' | 'actual'
export const BROWSER_VIEWPORT_PRESETS = [1280, 1440, 1920, 390] as const
export type BrowserViewportPresetWidth = (typeof BROWSER_VIEWPORT_PRESETS)[number]
export const DEFAULT_BROWSER_VIEWPORT_PRESET: BrowserViewportPresetWidth = 1440
export const BROWSER_OVERFLOW_THRESHOLD_PX = 32

const BROWSER_VIEWPORT_PREFS_STORAGE_KEY = 'quickforge_browserViewportPrefs_v1'
const MIN_TARGET_VIEWPORT_WIDTH = 320
const MAX_TARGET_VIEWPORT_WIDTH = 2560
const MIN_TARGET_VIEWPORT_HEIGHT = 200
const MAX_TARGET_VIEWPORT_HEIGHT = 2400

export type BrowserViewportPrefs = {
  mode: BrowserViewportMode
  presetWidth: number
}

export function clampBrowserPresetWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_BROWSER_VIEWPORT_PRESET
  return Math.round(Math.max(MIN_TARGET_VIEWPORT_WIDTH, Math.min(MAX_TARGET_VIEWPORT_WIDTH, width)))
}

export function pickRecommendedPresetWidth(contentWidth: number): BrowserViewportPresetWidth {
  if (!Number.isFinite(contentWidth) || contentWidth <= 1280) return 1280
  if (contentWidth <= 1440) return 1440
  return 1920
}

export function readBrowserViewportPrefs(): BrowserViewportPrefs {
  const fallback: BrowserViewportPrefs = { mode: 'auto', presetWidth: DEFAULT_BROWSER_VIEWPORT_PRESET }
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(BROWSER_VIEWPORT_PREFS_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<BrowserViewportPrefs> | null
    const mode: BrowserViewportMode = parsed?.mode === 'fit' || parsed?.mode === 'actual' || parsed?.mode === 'auto'
      ? parsed.mode
      : 'auto'
    const presetWidth = clampBrowserPresetWidth(Number(parsed?.presetWidth))
    return { mode, presetWidth }
  } catch {
    return fallback
  }
}

export function writeBrowserViewportPrefs(prefs: BrowserViewportPrefs) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(BROWSER_VIEWPORT_PREFS_STORAGE_KEY, JSON.stringify({
      mode: prefs.mode,
      presetWidth: clampBrowserPresetWidth(prefs.presetWidth),
    }))
  } catch {
    /* ignore quota / privacy mode */
  }
}

/** 按面板容器尺寸与显示模式计算应同步给 CDP 的目标逻辑视口宽高。 */
export function computeTargetCdpViewport(
  containerWidth: number,
  containerHeight: number,
  mode: BrowserViewportMode,
  presetWidth: number,
): { width: number; height: number } | null {
  if (containerWidth < 60 || containerHeight < 60) return null
  if (mode === 'auto') {
    return {
      width: Math.round(containerWidth),
      height: Math.round(containerHeight),
    }
  }
  const targetWidth = clampBrowserPresetWidth(presetWidth)
  if (mode === 'actual') {
    return {
      width: targetWidth,
      height: Math.max(MIN_TARGET_VIEWPORT_HEIGHT, Math.min(MAX_TARGET_VIEWPORT_HEIGHT, Math.round(containerHeight))),
    }
  }
  const aspectHeight = Math.round(targetWidth * (containerHeight / containerWidth))
  return {
    width: targetWidth,
    height: Math.max(MIN_TARGET_VIEWPORT_HEIGHT, Math.min(MAX_TARGET_VIEWPORT_HEIGHT, aspectHeight)),
  }
}

/** 计算实时浏览器画布在面板内的展示尺寸与溢出态（兼容 auto、桌面等比适配、原始 1:1 及手动缩放微调）。 */
export function computeLiveStageLayout({
  containerWidth,
  containerHeight,
  logicalWidth,
  logicalHeight,
  mode,
  manualScalePercent = null,
}: {
  containerWidth: number
  containerHeight: number
  logicalWidth: number
  logicalHeight: number
  mode: BrowserViewportMode
  manualScalePercent?: number | null
}): {
  stageWidth: number
  stageHeight: number
  scalePercent: number
  fitScalePercent: number
  isOverflowingX: boolean
  isOverflowingY: boolean
} | null {
  if (containerWidth <= 0 || containerHeight <= 0 || logicalWidth <= 0 || logicalHeight <= 0) {
    return null
  }
  const fitScale = Math.min(1, containerWidth / logicalWidth, containerHeight / logicalHeight)
  const fitScalePercent = Math.max(1, Math.round(fitScale * 100))

  let scale: number
  if (mode === 'auto') {
    scale = Math.min(containerWidth / logicalWidth, containerHeight / logicalHeight)
  } else if (mode === 'fit') {
    scale = manualScalePercent !== null
      ? Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, manualScalePercent)) / 100
      : fitScale
  } else {
    scale = manualScalePercent !== null
      ? Math.max(FRAME_ZOOM_MIN, Math.min(FRAME_ZOOM_MAX, manualScalePercent)) / 100
      : 1
  }

  const stageWidth = Math.max(1, Math.round(logicalWidth * scale))
  const stageHeight = Math.max(1, Math.round(logicalHeight * scale))
  return {
    stageWidth,
    stageHeight,
    scalePercent: Math.max(1, Math.round(scale * 100)),
    fitScalePercent,
    isOverflowingX: stageWidth > containerWidth + 2,
    isOverflowingY: stageHeight > containerHeight + 2,
  }
}

const AGENT_BROWSER_SESSION_PREFIX = 'agent-browser:'

const LIVE_BROWSER_ACTION_LABEL_KEYS: Record<string, AppTextKey> = {
  navigate: 'liveBrowserActionNavigate',
  snapshot: 'liveBrowserActionSnapshot',
  click: 'liveBrowserActionClick',
  type: 'liveBrowserActionType',
  press_key: 'liveBrowserActionPressKey',
  scroll: 'liveBrowserActionScroll',
  wait_for: 'liveBrowserActionWaitFor',
  screenshot: 'liveBrowserActionScreenshot',
  evaluate: 'liveBrowserActionEvaluate',
}

export function isAgentBrowserSessionId(browserSessionId?: string) {
  return Boolean(browserSessionId && browserSessionId.startsWith(AGENT_BROWSER_SESSION_PREFIX))
}

/** 将服务端推送的浏览器动作名映射为本地化状态文案。 */
export function formatLiveBrowserActionLabel(action: NonNullable<LiveBrowserState['activeAction']>) {
  const key = LIVE_BROWSER_ACTION_LABEL_KEYS[action.tool]
  return key ? t(key) : (action.label || action.tool)
}

/** 按逻辑视口比例计算居中画布舞台尺寸，防止窄面板限幅或拖拽过渡时画面拉伸。 */
export function computeCanvasStageSize(
  containerWidth: number,
  containerHeight: number,
  logicalWidth: number,
  logicalHeight: number,
) {
  if (containerWidth <= 0 || containerHeight <= 0 || logicalWidth <= 0 || logicalHeight <= 0) {
    return null
  }
  const scale = Math.min(containerWidth / logicalWidth, containerHeight / logicalHeight)
  return {
    width: Math.max(1, Math.round(logicalWidth * scale)),
    height: Math.max(1, Math.round(logicalHeight * scale)),
  }
}

const IMAGE_PREVIEW_EXT_RE = /\.(svg|png|jpe?g|webp|gif|ico|bmp|avif)$/i

export function isImageContentType(contentType?: string) {
  return Boolean(contentType && /^image\//i.test(contentType.trim()))
}

export function isImagePreviewPath(rawUrl: string) {
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed, window.location.origin)
    return IMAGE_PREVIEW_EXT_RE.test(parsed.pathname)
  } catch {
    const pathOnly = trimmed.split(/[?#]/)[0] ?? ''
    return IMAGE_PREVIEW_EXT_RE.test(pathOnly)
  }
}

export function isWorkspacePreviewUrl(rawUrl: string) {
  const trimmed = rawUrl.trim()
  if (!trimmed.startsWith('/api/workspace/preview/')) return false
  try {
    const parsed = new URL(trimmed, window.location.origin)
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/workspace/preview/')
  } catch {
    return false
  }
}

export function buildImagePreviewSrc(previewUrl: string, reloadToken: number, externalReloadToken: number) {
  if (!previewUrl || (reloadToken === 0 && externalReloadToken === 0)) return previewUrl
  try {
    const isWorkspace = isWorkspacePreviewUrl(previewUrl)
    const parsed = new URL(previewUrl, window.location.origin)
    parsed.searchParams.set('_qf_r', `${reloadToken}-${externalReloadToken}`)
    return isWorkspace ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString()
  } catch {
    return previewUrl
  }
}

export function clampImageZoom(value: number) {
  return Math.max(IMAGE_ZOOM_MIN, Math.min(IMAGE_ZOOM_MAX, value))
}

export function computeFitZoomPercent(viewport: HTMLDivElement | null, naturalWidth: number, naturalHeight: number) {
  if (!viewport || naturalWidth <= 0 || naturalHeight <= 0) return 100
  const availableWidth = viewport.clientWidth - 32
  const availableHeight = viewport.clientHeight - 32
  if (availableWidth <= 0 || availableHeight <= 0) return 100
  const ratio = Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight)
  return Math.max(1, Math.round(ratio * 100))
}

function isDiskAbsolutePath(rawPath: string) {
  const normalized = rawPath.trim().replace(/\\/g, '/')
  return normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized)
}

function displayUrlFromWorkspacePreview(rawUrl: string, projectId?: string) {
  const trimmed = rawUrl.trim()
  if (!projectId || !isWorkspacePreviewUrl(trimmed)) return trimmed

  try {
    const parsed = new URL(trimmed, window.location.origin)
    const prefix = `/api/workspace/preview/${encodeURIComponent(projectId)}/`
    if (!parsed.pathname.startsWith(prefix)) return trimmed
    const encodedPath = parsed.pathname.slice(prefix.length)
    return encodedPath.split('/').map((part) => decodeURIComponent(part)).join('/')
  } catch {
    return trimmed
  }
}

function isLikelyLocalhostInput(raw: string) {
  const head = raw.split('/')[0] || raw
  const host = head.startsWith('[') ? head.slice(0, head.indexOf(']') + 1) : (head.split(':')[0] || '')
  const normalized = host.replace(/^\[|\]$/g, '').toLowerCase()
  return normalized === 'localhost' || normalized.endsWith('.localhost') || normalized === '::1' || normalized.startsWith('127.')
}

export function normalizePreviewUrl(rawUrl: string, projectId?: string) {
  const trimmed = rawUrl.trim()
  if (!trimmed) return { url: '', displayUrl: '', error: '' }

  if (isWorkspacePreviewUrl(trimmed)) {
    const parsed = new URL(trimmed, window.location.origin)
    return {
      url: `${parsed.pathname}${parsed.search}${parsed.hash}`,
      displayUrl: displayUrlFromWorkspacePreview(trimmed, projectId),
      error: '',
    }
  }

  if (projectId && isDiskAbsolutePath(trimmed)) {
    return { url: workspacePreviewUrl(projectId, trimmed), displayUrl: trimmed, error: '' }
  }

  const defaultScheme = isLikelyLocalhostInput(trimmed) ? 'http://' : 'https://'
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `${defaultScheme}${trimmed}`
  try {
    const parsed = new URL(withProtocol)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: '', displayUrl: trimmed, error: t('invalidPreviewUrl') }
    }
    return { url: parsed.toString(), displayUrl: parsed.toString(), error: '' }
  } catch {
    return { url: '', displayUrl: trimmed, error: t('invalidPreviewUrl') }
  }
}
