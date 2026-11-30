/**
 * Project stored messages onto the client wire.
 *
 * Stored `user-with-attachments` messages keep the uploaded bytes inline
 * (`attachments[].content` is base64, `preview` used to be a second copy of the
 * same bytes). Shipping that to the browser makes every historical image cost
 * tens of MB of JS heap and is copied again into the IndexedDB snapshot.
 *
 * The client only needs the attachment identity: bytes are fetched on demand
 * from `/api/sessions/:id/attachments/:attachmentId` (and the share-scoped
 * equivalent). The LLM request path still reads the stored inline payload.
 *
 * A small `preview` is kept inline because it is already a thumbnail (PDF first
 * page, images downscaled by the composer); large legacy previews (the old
 * full-image duplicate) are dropped and resolved lazily by the client.
 */

export const MAX_INLINE_PREVIEW_CHARS = 128 * 1024

/**
 * 工具结果正文允许内联出站的最大字符数。
 *
 * 实测一个 3.4 万条的会话里，字节的 75% 是工具结果，单条超过 128KB 的有六百多
 * 条、最大一条 150KB。按需分页把「翻多少给多少」做了，但一页里只要撞上几条
 * 大结果，这一页就还是 MB 级。超过此阈值的正文只发开头一段 + 取回 URL，展开时
 * 再取全文——与附件同一模式。
 */
export const MAX_INLINE_TOOL_RESULT_CHARS = 64 * 1024
/** 截断后保留在出站消息里的开头字符数（够读者认出这是什么输出）。 */
export const TOOL_RESULT_INLINE_HEAD_CHARS = 4 * 1024

function toolResultFullTextUrlFor(sessionId, seq) {
  return `/api/sessions/${encodeURIComponent(sessionId)}/messages/${seq}/tool-result`
}

/**
 * 判断一条消息是否是「正文被截断过」的工具结果（客户端据此显示展开入口）。
 */
export function isTruncatedToolResultBlock(block) {
  return Boolean(block && typeof block === 'object' && block.type === 'text' && block.truncated === true && typeof block.fullTextUrl === 'string')
}

/**
 * 裁剪一条工具结果消息的正文（出站用）。不改库里的行、不改 LLM 请求路径。
 *
 * 只裁 `content` 里的 text 块；`details` 原样保留（它是渲染器要用的结构化元数据，
 * 且各渲染器自己决定显示多少）。`seq` 是该消息在会话里的绝对下标。
 */
export function projectToolResultForClient(message, sessionId, seq) {
  if (!message || message.role !== 'toolResult' || !Array.isArray(message.content)) return message
  let changed = false
  const content = message.content.map((block) => {
    if (!block || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') return block
    if (block.text.length <= MAX_INLINE_TOOL_RESULT_CHARS) return block
    changed = true
    return {
      type: 'text',
      text: `${block.text.slice(0, TOOL_RESULT_INLINE_HEAD_CHARS)}\n\n…[输出过长，已截断；完整内容共 ${block.text.length} 字，点击「加载完整输出」查看]`,
      truncated: true,
      originalLength: block.text.length,
      fullTextUrl: toolResultFullTextUrlFor(sessionId, seq),
    }
  })
  return changed ? { ...message, content } : message
}

function projectAttachment(attachment, attachmentUrlFor) {
  if (!attachment || typeof attachment !== 'object') return attachment
  // `extractedText` can be megabytes for long documents and is only needed by
  // the overlay / draft / fork paths, all of which resolve it on demand.
  const { content: _content, extractedText: _extractedText, preview, ...rest } = attachment
  const next = { ...rest }
  if (typeof preview === 'string' && preview.length <= MAX_INLINE_PREVIEW_CHARS) {
    next.preview = preview
  }
  if (typeof attachment.id === 'string' && attachment.id) {
    next.assetUrl = attachmentUrlFor(attachment.id)
  }
  return next
}

export function projectMessageForClient(message, attachmentUrlFor, context = {}) {
  let next = message
  if (Array.isArray(message?.attachments) && message.attachments.length > 0) {
    next = {
      ...next,
      attachments: message.attachments.map((attachment) => projectAttachment(attachment, attachmentUrlFor)),
    }
  }
  // 工具结果正文裁剪：需要会话 id 与该消息的绝对 seq 来构造取回 URL。
  if (typeof context.sessionId === 'string' && Number.isInteger(context.seq)) {
    next = projectToolResultForClient(next, context.sessionId, context.seq)
  }
  return next
}

/**
 * @param {unknown[]} messages
 * @param {(id: string) => string} attachmentUrlFor
 * @param {{ sessionId?: string, baseSeq?: number }} [options]
 *   `baseSeq` 是 `messages[0]` 的绝对 seq（窗口态下 > 0）；`sessionId` 缺省时不裁
 *   工具结果（分享页等无法按会话取回的入口保持原样）。
 */
export function projectMessagesForClient(messages, attachmentUrlFor, options = {}) {
  if (!Array.isArray(messages)) return messages
  const sessionId = options.sessionId ?? attachmentUrlFor?.sessionId
  const baseSeq = options.baseSeq ?? 0
  let changed = false
  const next = messages.map((message, index) => {
    const projected = projectMessageForClient(message, attachmentUrlFor, { sessionId, seq: baseSeq + index })
    if (projected !== message) changed = true
    return projected
  })
  return changed ? next : messages
}

export function projectStateForClient(state, attachmentUrlFor, options = {}) {
  if (!state || !Array.isArray(state.messages)) return state
  // 快照自带窗口起点时以它为准（`/view`、`/state`、回滚响应都是这个形状）。
  const baseSeq = Number.isInteger(state.messagesAfter) && state.messagesAfter > 0
    ? state.messagesAfter
    : (options.baseSeq ?? 0)
  const messages = projectMessagesForClient(state.messages, attachmentUrlFor, { sessionId: options.sessionId, baseSeq })
  return messages === state.messages ? state : { ...state, messages }
}

/** Project an SSE event that may carry a committed message or a tail window. */
export function projectEventForClient(event, attachmentUrlFor, options = {}) {
  if (!event || typeof event !== 'object') return event
  let next = event
  const sessionId = options.sessionId ?? attachmentUrlFor?.sessionId
  if (event.message) {
    // 单条定稿帧**不裁工具结果**：帧里的 `messagesAfter` 是 `messages[]` 尾窗首条的
    // seq，不是 `event.message` 自己的，拿它算会指向别的消息。一条刚生成的输出
    // 不会很大；真大了，随后的 `/state` 快照会按正确坐标裁剪。
    const message = projectMessageForClient(event.message, attachmentUrlFor, { sessionId: undefined, seq: undefined })
    if (message !== event.message) next = { ...next, message }
  }
  if (Array.isArray(event.messages)) {
    const baseSeq = Number.isInteger(event.messagesAfter) && event.messagesAfter >= 0 ? event.messagesAfter : 0
    const messages = projectMessagesForClient(event.messages, attachmentUrlFor, { sessionId, baseSeq })
    if (messages !== event.messages) next = { ...next, messages }
  }
  return next
}

/**
 * 把会话 id 挂在 URL 工厂上：投影层要靠它构造「取回完整工具输出」的 URL，
 * 而所有调用方已经持有这个工厂，不必再逐个改签名。
 */
export function sessionAttachmentUrlFor(sessionId) {
  const factory = (attachmentId) => `/api/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(attachmentId)}`
  factory.sessionId = sessionId
  return factory
}

export function shareAttachmentUrlFor(shareId) {
  return (attachmentId) => `/api/shared/${encodeURIComponent(shareId)}/attachments/${encodeURIComponent(attachmentId)}`
}
