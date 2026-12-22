import { t } from '@/lib/i18n'
import { workspacePreviewUrl } from '@/components/workspace/artifact-preview-utils'

export const IMAGE_ZOOM_MIN = 25
export const IMAGE_ZOOM_MAX = 400
export const IMAGE_ZOOM_STEP = 25
export const FRAME_ZOOM_MIN = 50
export const FRAME_ZOOM_MAX = 200
export const FRAME_ZOOM_STEP = 10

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
