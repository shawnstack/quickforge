import { redactExportText as text } from './redact-sensitive-text.mjs'

function image(block) {
  const mimeType = block.mimeType?.toLowerCase?.()
  const data = block.data || block.content || block.preview
  if (block.type !== 'image' || !/^image\/(?:png|jpe?g|gif|webp|avif|bmp)$/.test(mimeType) || typeof data !== 'string' || !/^[\w+/]+=*$/.test(data)) return { type: 'missing' }
  return { type: 'image', mimeType, data, preview: !block.data && !block.content }
}

function withPathLabels(value, ranges) {
  if (!Array.isArray(ranges)) return value
  let startAt = 0
  const chunks = []
  for (const range of ranges) {
    const { start, end } = range ?? {}
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < startAt || end > value.length || end <= start) continue
    const path = value.slice(start, end).replace(/^"|"$/g, '')
    if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path) || /[\r\n]/.test(path)) continue
    chunks.push(value.slice(startAt, start), path.split(/[\\/]/).at(-1))
    startAt = end
  }
  return chunks.join('') + value.slice(startAt)
}

function receiptText(receipt) {
  const fields = Array.isArray(receipt.fields) ? receipt.fields.map(field => {
    const sensitive = /password|token|key|secret|credential|密码|密钥|令牌/i.test(`${field?.name} ${field?.label}`)
    return `${text(field?.label)}: ${sensitive ? '[REDACTED]' : text(field?.value)}`
  }) : []
  return [receipt.cardTitle, receipt.itemTitle, receipt.actionLabel, ...fields, receipt.note].map(text).filter(Boolean).join('\n\n')
}

/**
 * 仅投影可展示的正文、光栅图片与工具状态，供整会话与单轮导出共用。
 * 绝不透传原始工具载荷、thinking 或私密字段。
 */
export function projectExportMessage(message, seq, { onInvalid } = {}) {
  const { role, content, details, metadata } = message ?? {}
  const timestamp = Number.isFinite(message?.timestamp) ? message.timestamp : null
  const skip = { seq, role: 'skip' }
  if (!role) {
    onInvalid?.()
    return skip
  }
  if (message.hidden || message.private || message.internal || metadata?.hidden || details?.hidden || metadata?.private || details?.private || metadata?.internal || details?.internal) return skip
  if (metadata?.quickforgeGoalRun || details?.quickforgeGoalRun || details?.quickforgeBotHeartbeat) return skip
  if (details?.quickforgeBackgroundCommand) return { seq, timestamp, role: 'background' }
  if (details?.quickforgeCompaction) return { seq, role: 'compaction' }
  if (role === 'toolResult') return { seq, role, timestamp, name: text(message.toolName), failed: message.isError === true }
  const user = role === 'user' || role === 'user-with-attachments'
  if (!user && role !== 'assistant') return skip
  const receipt = user && details?.inlineCardSubmission
  const source = receipt?.actionLabel ? receiptText(receipt) : content
  const blocks = typeof source === 'string' ? [{ type: 'text', text: source }] : source
  if (!Array.isArray(blocks)) {
    onInvalid?.()
    return skip
  }
  const parts = []
  for (const block of blocks) {
    if (!block || block.hidden || block.private) continue
    if (block.type === 'text' && typeof block.text === 'string') {
      if (user && /^\s*(?:<task-notification[\s>]|\[心跳\])/.test(block.text)) return skip
      if (user && block.text.includes('<compact_summary>')) return { seq, role: 'compaction' }
      const display = user && !receipt && block === blocks.find(b => b?.type === 'text') ? withPathLabels(block.text, details?.pastedFilePaths) : block.text
      parts.push({ type: 'text', text: text(display) })
    } else if (block.type === 'image') parts.push(image(block))
    else if (!user && block.type === 'toolCall') parts.push({ type: 'tool', name: text(block.name) })
  }
  if (user && Array.isArray(message.attachments)) {
    for (const file of message.attachments) parts.push({ ...image(file), name: text(file.fileName?.split?.(/[\\/]/).at(-1)) })
  }
  if (!user && message.stopReason === 'error') parts.push({ type: 'error' })
  return parts.length ? { seq, role: user ? 'user' : 'assistant', timestamp, parts } : skip
}
