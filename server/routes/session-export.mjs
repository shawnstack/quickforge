import { randomUUID } from 'node:crypto'
import { messageLogVersion } from '../message-log.mjs'
import { redactSensitiveText } from '../utils/redact-sensitive-text.mjs'

const runtimeIds = new WeakMap()
const pageSize = 128
const pageByteTarget = 8 * 1024 * 1024

function conflict() {
  throw Object.assign(new Error('Conversation changed or history is incomplete'), { statusCode: 409 })
}

function text(value) {
  if (typeof value !== 'string') return ''
  return redactSensitiveText(value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, '[REDACTED]')
    .replace(/(\b(?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/<(think|thinking|analysis|reasoning|system_prompt|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '[REDACTED]')
    .replace(/(\bbearer\s+)[\w.+/=-]+/gi, '$1[REDACTED]')
    .replace(/((?:\b[\w-]*(?:token|secret|password|passwd|api[_-]?key|credentials?)\b|密码|密钥|令牌)["']?\s*[:=：]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;<>]+)/gi, '$1[REDACTED]'))
}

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

/** Only project display fields. Never pass through arbitrary blocks, tool payloads or state. */
function project(message, seq) {
  const { role, content, details, metadata } = message ?? {}
  const timestamp = Number.isFinite(message?.timestamp) ? message.timestamp : null
  const skip = { seq, role: 'skip' }
  if (!role) conflict()
  if (message.hidden || message.private || message.internal || metadata?.hidden || details?.hidden || metadata?.internal || details?.internal) return skip
  if (metadata?.quickforgeGoalRun || details?.quickforgeGoalRun || details?.quickforgeBotHeartbeat) return skip
  if (details?.quickforgeBackgroundCommand) return { seq, timestamp, role: 'background' }
  if (details?.quickforgeCompaction) return { seq, role: 'compaction' }
  if (role === 'toolResult') return { seq, role, timestamp, name: text(message.toolName), failed: message.isError === true }
  const user = role === 'user' || role === 'user-with-attachments'
  if (!user && role !== 'assistant') return skip
  const receipt = user && details?.inlineCardSubmission
  const source = receipt?.actionLabel ? receiptText(receipt) : content
  const blocks = typeof source === 'string' ? [{ type: 'text', text: source }] : source
  if (!Array.isArray(blocks)) conflict()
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

/** Page the authoritative log without restoring a cold Agent or using the model context window. */
export function sessionExportPage(sessionId, from, { session, readRecord, readPage }) {
  if (!Number.isSafeInteger(from) || from < 0) throw Object.assign(new Error('Invalid offset'), { statusCode: 400 })
  const prefix = session?.unmaterializedPrefixCount ?? 0
  const record = !session || prefix ? readRecord(sessionId) : null
  if (!session && !record) throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  if (session && (session.agent.state.isStreaming || session.status === 'running' || session.pendingToolCalls?.length)) conflict()
  if (prefix && (!record || record.revision !== session.persistedStorageRevision)) conflict()
  const live = session?.agent.state.messages
  if (session && !Array.isArray(live)) conflict()
  const rows = []
  let total = 0
  if (record && (!session || from < prefix)) {
    const limit = session ? Math.min(pageSize, prefix - from) : pageSize
    if (record.state.messageStorage === 'split') {
      const page = readPage({ scope: record.scope, projectId: record.projectId, sessionId, offset: from, limit })
      if (page.messages.some((row, i) => row.seq !== from + i) || page.total < prefix) conflict()
      rows.push(...page.messages.map(row => row.message))
      total = page.total
    } else {
      if (!Array.isArray(record.state.messages)) conflict()
      rows.push(...record.state.messages.slice(from, from + limit))
      total = record.state.messages.length
    }
    if (session && rows.length !== limit) conflict()
  }
  if (session) {
    if (!runtimeIds.has(session)) runtimeIds.set(session, randomUUID())
    const start = Math.max(0, from - prefix)
    rows.push(...live.slice(start, start + pageSize - rows.length))
    total = prefix + live.length
  }
  if (from > total || rows.length !== Math.min(pageSize, total - from)) conflict()
  const version = session ? `${runtimeIds.get(session)}:${messageLogVersion(session)}:${session.stateVersion}:${prefix}` : `stored:${record.revision}:${record.stateDigest}`
  const messages = []
  let bytes = 0
  for (const row of rows) {
    const message = project(row, from + messages.length)
    messages.push(message)
    for (const part of message.parts ?? []) bytes += Buffer.byteLength(part.data ?? part.text ?? '')
    if (bytes >= pageByteTarget) break
  }
  return { sessionId, from, total, version, title: text(session?.title ?? record?.state.title), messages }
}
