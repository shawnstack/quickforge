import type { AgentMessage, Attachment } from './ChatTypes'

/**
 * Client side of the attachment transport boundary.
 *
 * Historical messages carry `assetUrl` instead of inline base64. Bytes are
 * pulled on demand: the overlay resolves the full payload, the tile renders a
 * small canvas thumbnail, and draft/fork flows rehydrate only the attachments
 * they are about to send back to the server.
 */

type AttachmentPayload = {
  content?: string
  extractedText?: string
}

const THUMBNAIL_MAX_EDGE = 160
const THUMBNAIL_CACHE_LIMIT = 40
const thumbnails = new Map<string, Promise<string>>()
const thumbnailOrder: string[] = []

function rememberThumbnail(assetUrl: string, promise: Promise<string>): Promise<string> {
  thumbnails.set(assetUrl, promise)
  thumbnailOrder.push(assetUrl)
  while (thumbnailOrder.length > THUMBNAIL_CACHE_LIMIT) {
    const oldest = thumbnailOrder.shift()
    if (!oldest) break
    const cached = thumbnails.get(oldest)
    thumbnails.delete(oldest)
    cached?.then((url) => URL.revokeObjectURL(url)).catch(() => {})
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
    if (thumbnails.get(assetUrl) === promise) thumbnails.delete(assetUrl)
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

/** 与服务端 `client-attachments.mjs` 的出站占位同形。 */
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

/** 模块级缓存：同一条结果反复展开 / 折叠不重复请求；正文不变（`seq` 定位）。 */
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
        // 只缓存成功：失败（网络抖动、临时 5xx）不进缓存，否则「重试」
        // 拿回的是同一个已失败的 Promise，按钮形同虚设。
        if (text === null) fullTextCache.delete(url)
        return text
      })
    fullTextCache.set(url, pending)
  }
  return pending
}
