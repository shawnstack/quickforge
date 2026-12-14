export const MAX_INLINE_PREVIEW_CHARS = 128 * 1024

export const MAX_INLINE_TOOL_RESULT_CHARS = 64 * 1024
export const TOOL_RESULT_INLINE_HEAD_CHARS = 4 * 1024
export const MAX_PROMPT_ATTACHMENTS = 10
export const MAX_ATTACHMENT_CONTENT_BASE64_CHARS = 28 * 1024 * 1024
export const MAX_ATTACHMENT_EXTRACTED_TEXT_CHARS = 2_500_000

const ATTACHMENT_MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}$/i

function sanitizeAttachmentMimeType(value) {
  const candidate = String(value ?? '').split(';', 1)[0].trim().toLowerCase()
  return ATTACHMENT_MIME_PATTERN.test(candidate) ? candidate : 'application/octet-stream'
}

/**
 * 校验并清洗客户端提交的用户消息附件，防止超量/伪造路径/响应头注入及大 preview 双份落库。
 */
export function sanitizePromptMessageAttachments(message, options = {}) {
  if (!message || typeof message !== 'object' || !Array.isArray(message.attachments)) return message
  const isAllowedPath = typeof options.isAllowedPath === 'function' ? options.isAllowedPath : () => false
  if (message.attachments.length > MAX_PROMPT_ATTACHMENTS) {
    throw Object.assign(new Error(`Too many attachments (maximum ${MAX_PROMPT_ATTACHMENTS}).`), {
      statusCode: 400,
      errorCode: 'TOO_MANY_ATTACHMENTS',
    })
  }
  const sanitized = message.attachments.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw Object.assign(new Error('Invalid attachment entry.'), { statusCode: 400, errorCode: 'INVALID_ATTACHMENT' })
    }
    if (raw.type !== 'image' && raw.type !== 'document') {
      throw Object.assign(new Error('Unsupported attachment type.'), { statusCode: 400, errorCode: 'INVALID_ATTACHMENT' })
    }
    if (typeof raw.content === 'string' && raw.content.length > MAX_ATTACHMENT_CONTENT_BASE64_CHARS) {
      throw Object.assign(new Error('Attachment payload exceeds the maximum allowed size.'), {
        statusCode: 413,
        errorCode: 'ATTACHMENT_TOO_LARGE',
      })
    }
    if (typeof raw.extractedText === 'string' && raw.extractedText.length > MAX_ATTACHMENT_EXTRACTED_TEXT_CHARS) {
      throw Object.assign(new Error('Attachment extracted text exceeds the maximum allowed size.'), {
        statusCode: 413,
        errorCode: 'ATTACHMENT_TOO_LARGE',
      })
    }
    const next = {
      ...raw,
      mimeType: sanitizeAttachmentMimeType(raw.mimeType),
    }
    if (typeof next.preview === 'string' && next.preview.length > MAX_INLINE_PREVIEW_CHARS) {
      delete next.preview
    }
    if ('path' in next && (typeof next.path !== 'string' || !isAllowedPath(next.path))) {
      delete next.path
    }
    return next
  })
  return { ...message, attachments: sanitized }
}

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
