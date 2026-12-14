import type { AgentMessage, Attachment } from './ChatTypes'

type AttachmentPayload = {
  content?: string
  extractedText?: string
}

const THUMBNAIL_MAX_EDGE = 160
const THUMBNAIL_CACHE_LIMIT = 40
const thumbnails = new Map<string, Promise<string>>()
const thumbnailOrder: string[] = []
const thumbnailRefs = new Map<string, number>()
const pendingRevokeByKey = new Map<string, Set<string>>()

function removeFromThumbnailOrder(assetUrl: string): void {
  const index = thumbnailOrder.indexOf(assetUrl)
  if (index >= 0) thumbnailOrder.splice(index, 1)
}

function scheduleOrRevokeThumbnail(assetUrl: string, url: string): void {
  if ((thumbnailRefs.get(assetUrl) ?? 0) > 0) {
    let pending = pendingRevokeByKey.get(assetUrl)
    if (!pending) {
      pending = new Set<string>()
      pendingRevokeByKey.set(assetUrl, pending)
    }
    pending.add(url)
    return
  }
  URL.revokeObjectURL(url)
}

/** 登记缩略图活跃展示计数，组件卸载时释放并回收已淘汰的 ObjectURL。 */
export function retainAttachmentThumbnail(assetUrl: string): () => void {
  thumbnailRefs.set(assetUrl, (thumbnailRefs.get(assetUrl) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const next = (thumbnailRefs.get(assetUrl) ?? 1) - 1
    if (next > 0) {
      thumbnailRefs.set(assetUrl, next)
      return
    }
    thumbnailRefs.delete(assetUrl)
    const pending = pendingRevokeByKey.get(assetUrl)
    if (pending) {
      pendingRevokeByKey.delete(assetUrl)
      for (const url of pending) URL.revokeObjectURL(url)
    }
  }
}

function rememberThumbnail(assetUrl: string, promise: Promise<string>): Promise<string> {
  removeFromThumbnailOrder(assetUrl)
  thumbnails.set(assetUrl, promise)
  thumbnailOrder.push(assetUrl)
  while (thumbnailOrder.length > THUMBNAIL_CACHE_LIMIT) {
    const oldest = thumbnailOrder.shift()
    if (!oldest) break
    const cached = thumbnails.get(oldest)
    thumbnails.delete(oldest)
    cached?.then((url) => scheduleOrRevokeThumbnail(oldest, url)).catch(() => {})
  }
  return promise
}

async function fetchAttachmentBlob(assetUrl: string): Promise<Blob> {
  const separator = assetUrl.includes('?') ? '&' : '?'
  const response = await fetch(`${assetUrl}${separator}raw=1`, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Attachment request failed: HTTP ${response.status}`)
  return response.blob()
}

/** Downscale an attachment image for the 64px composer/history tile. */
export function getAttachmentThumbnail(assetUrl: string): Promise<string> {
  const cached = thumbnails.get(assetUrl)
  if (cached) return cached
  const promise = (async () => {
    const bitmap = await createImageBitmap(await fetchAttachmentBlob(assetUrl))
    const scale = Math.min(1, THUMBNAIL_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D is unavailable')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8))
    if (!blob) throw new Error('Thumbnail encoding failed')
    return URL.createObjectURL(blob)
  })()
  promise.catch(() => {
    if (thumbnails.get(assetUrl) === promise) {
      thumbnails.delete(assetUrl)
      removeFromThumbnailOrder(assetUrl)
    }
  })
  return rememberThumbnail(assetUrl, promise)
}

/** Resolve the stored bytes for one attachment (no-op for local attachments). */
export async function resolveAttachmentPayload(attachment: Attachment): Promise<Attachment> {
  if (attachment.content !== undefined || !attachment.assetUrl) return attachment
  const response = await fetch(attachment.assetUrl, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Attachment request failed: HTTP ${response.status}`)
  const payload = await response.json() as AttachmentPayload
  return {
    ...attachment,
    content: payload.content ?? '',
    extractedText: attachment.extractedText ?? payload.extractedText,
  }
}

export async function resolveAttachmentsForDraft(attachments?: Attachment[]): Promise<Attachment[] | undefined> {
  if (!attachments?.length) return attachments
  return Promise.all(attachments.map((attachment) => resolveAttachmentPayload(attachment)))
}

/**
 * Rehydrate projected messages before they are sent back to the server
 * (fork upload, shared-conversation draft).
 *
 * 同时还原被出站投影截断的工具结果正文：fork 的新会话必须是完整历史，不能把
 * 「…[输出过长，已截断]」占位当成真内容写进去。
 */
export async function resolveMessagesForUpload(messages: AgentMessage[]): Promise<AgentMessage[]> {
  let changed = false
  const next = await Promise.all(messages.map(async (message) => {
    if (message.role === 'user-with-attachments' && Array.isArray(message.attachments) && message.attachments.length > 0) {
      changed = true
      return { ...message, attachments: await resolveAttachmentsForDraft(message.attachments) }
    }
    if (isTruncatedToolResult(message)) {
      changed = true
      return resolveTruncatedToolResult(message)
    }
    return message
  }))
  return changed ? next : messages
}

type TruncatedTextBlock = { type: 'text'; text: string; truncated: true; fullTextUrl: string }

function isTruncatedToolResultBlock(block: unknown): block is TruncatedTextBlock {
  return Boolean(block && typeof block === 'object' && (block as { truncated?: unknown }).truncated === true
    && typeof (block as { fullTextUrl?: unknown }).fullTextUrl === 'string')
}

export function isTruncatedToolResult(message: AgentMessage): boolean {
  if (message.role !== 'toolResult') return false
  const content = (message as { content?: unknown }).content
  return Array.isArray(content) && content.some(isTruncatedToolResultBlock)
}

/** 取回一条工具结果的完整正文；任一块取不到就保留占位（不丢消息、不伪造）。 */
export async function resolveTruncatedToolResult(message: AgentMessage): Promise<AgentMessage> {
  const content = (message as { content?: unknown }).content
  if (!Array.isArray(content)) return message
  const nextContent = await Promise.all(content.map(async (block: unknown) => {
    if (!isTruncatedToolResultBlock(block)) return block
    const full = await fetchToolResultFullText(block.fullTextUrl)
    return full === null ? block : { type: 'text', text: full }
  }))
  return { ...message, content: nextContent } as AgentMessage
}

const fullTextCache = new Map<string, Promise<string | null>>()

export function fetchToolResultFullText(url: string): Promise<string | null> {
  let pending = fullTextCache.get(url)
  if (!pending) {
    pending = fetch(url, { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) return null
        const payload = await response.json() as { text?: unknown }
        return typeof payload?.text === 'string' ? payload.text : null
      })
      .catch(() => null)
      .then((text) => {
        if (text === null) fullTextCache.delete(url)
        return text
      })
    fullTextCache.set(url, pending)
  }
  return pending
}
