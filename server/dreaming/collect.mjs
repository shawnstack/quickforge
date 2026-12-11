import { getSqliteStorage } from '../sqlite/database.mjs'
import { extractCompactSummaryText, isCompactSummaryMessage } from '../conversation-compaction.mjs'

export const MAX_SESSION_CHARS = 30_000
export const MAX_TOTAL_CHARS = 100_000
export const MAX_SESSIONS_PER_RUN = 40
export const MAX_BOT_SESSIONS = 2
export const MAX_BOT_CHAR_RATIO = 0.2
export const MAX_SESSIONS_PER_CURATOR_RUN = 200
const MAX_MESSAGES_PER_SESSION = 300
export const SESSION_PREVIEW_CHARS = 1200
const USER_CHARS = 1500
const MIN_LANGUAGE_SAMPLES = 12
const ASSISTANT_CHARS = 3000

function storage() {
  return getSqliteStorage()
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (typeof part === 'string' ? part : part?.type === 'text' ? String(part.text ?? '') : ''))
    .join('')
}

function clip(value, limit) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  return `${text.slice(0, limit - 5)} ...`
}

const SENSITIVE_TEXT_REPLACEMENTS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/g, '[REDACTED_TOKEN]'],
  [/(\bauthorization\s*:\s*bearer\s+)[^\s,;'"`()[\]{}，。、；]+/gi, '$1[REDACTED]'],
  [/(\bcookie\s*:\s*)[^\s,;'"`()[\]{}，。、；]+/gi, '$1[REDACTED]'],
  [/(["']?\b(?:api[ _-]?key|apiKey|access[ _-]?token|accessToken|refresh[ _-]?token|refreshToken|client[ _-]?secret|clientSecret|auth[ _-]?token|authToken|private[ _-]?key|privateKey|password|passwd|secret)\b["']?\s*(?:is|是|为|:|=)\s*["']?)([^\s"',;}{]{8,})/gi, '$1[REDACTED]'],
  [/((?:^|\s)[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|PASSWORD|AUTH|COOKIE|CREDENTIAL|PRIVATE)[A-Z0-9_]*\s*=\s*["']?)([^\s"',;}{]{8,})/g, '$1[REDACTED]'],
]

/** Mask credentials, tokens, and private keys before transcript text enters a curator prompt. */
export function redactSensitiveText(value) {
  let result = String(value ?? '')
  for (const [pattern, replacement] of SENSITIVE_TEXT_REPLACEMENTS) {
    result = result.replace(pattern, replacement)
  }
  return result
}

function hasToolCall(message) {
  if (!Array.isArray(message?.content)) return false
  return message.content.some((part) => part?.type === 'toolCall' || part?.type === 'tool_call')
}

/**
 * A "final answer" is the assistant message that ends a turn: it carries text
 * and no tool call. Assistant messages that request a tool are intermediate
 * reasoning about *how* the work happened — the Dreaming prompt does not need
 * them, and dropping them removes tool payloads without any clipping heuristics.
 */
export function isFinalAnswer(message) {
  if (message?.role !== 'assistant') return false
  if (message.stopReason === 'toolUse' || message.stopReason === 'error' || message.stopReason === 'aborted') return false
  if (hasToolCall(message)) return false
  return textOf(message.content).trim().length > 0
}

/**
 * Compact trajectory projection: user turns + assistant final answers only.
 *
 * Compaction summaries are stored as `user` role messages; they are re-emitted
 * as a dedicated `history` line with the summary body unwrapped, so the worker
 * can still reason about work that happened before the compaction boundary.
 */
export function projectMessages(messages, { sessionId, title, projectId, updatedAt, allowSensitive = true }) {
  const sanitize = (value) => (allowSensitive === false ? redactSensitiveText(value) : value)
  const lines = []
  const safeTitle = title ? clip(sanitize(title), 80) : ''
  lines.push(`[session:${sessionId} | 项目:${projectId || 'global'} | ${new Date(updatedAt).toISOString().slice(0, 10)}${safeTitle ? ` | ${safeTitle}` : ''}]`)

  for (const message of messages) {
    if (message?.role === 'user') {
      if (isCompactSummaryMessage(message)) {
        const summary = clip(sanitize(extractCompactSummaryText(message)), ASSISTANT_CHARS)
        if (summary) lines.push(`history(compacted): ${summary}`)
        continue
      }
      const text = clip(sanitize(textOf(message.content)), USER_CHARS)
      if (text) lines.push(`user: ${text}`)
      continue
    }
    if (isFinalAnswer(message)) {
      lines.push(`assistant: ${clip(sanitize(textOf(message.content)), ASSISTANT_CHARS)}`)
    }
  }

  const joined = lines.join('\n')
  return joined.length <= MAX_SESSION_CHARS ? joined : `${joined.slice(0, MAX_SESSION_CHARS)}\n…(truncated)`
}

const BOT_SESSION_SQL = "session_id GLOB 'bot-*' OR session_id GLOB 'scheduled-*'"

/** Bot heartbeat / scheduled-task session, identified by its id prefix. */
export function isBotSession(sessionId) {
  const value = String(sessionId ?? '')
  return value.startsWith('bot-') || value.startsWith('scheduled-')
}

/**
 * Two queries instead of one: user sessions keep the whole newest-first window,
 * bot sessions are appended from a separately capped query. GLOB is used rather
 * than LIKE because LIKE is case-insensitive for ASCII here.
 */
function selectSessions(handle, { from, to, limit }) {
  const columns = 'scope, project_id, session_id, title, updated_at, updated_at_ms, message_count'
  const scope = `FROM sessions
    WHERE updated_at_ms >= ? AND updated_at_ms <= ? AND message_count > 0`
  const userRows = handle.prepare(`SELECT ${columns} ${scope} AND NOT (${BOT_SESSION_SQL})
    ORDER BY updated_at_ms DESC
    LIMIT ?`).all(from, to, limit)
  const botRows = handle.prepare(`SELECT ${columns} ${scope} AND (${BOT_SESSION_SQL})
    ORDER BY updated_at_ms DESC
    LIMIT ?`).all(from, to, MAX_BOT_SESSIONS)
  return [...userRows, ...botRows]
}

function readTail(handle, row, limit) {
  return handle.prepare(`SELECT seq, message_json FROM session_messages
    WHERE scope = ? AND project_id = ? AND session_id = ?
    ORDER BY seq DESC LIMIT ?`)
    .all(row.scope, row.project_id, row.session_id, limit)
    .reverse()
    .map((messageRow) => ({ seq: Number(messageRow.seq), message: JSON.parse(messageRow.message_json) }))
}

const CORRECTION_PATTERN = /(不对|错了|不是这|别这样|应该|重新|还是不行|又错|改成|不要|注意|回滚|实际上|说错)|\b(?:actually|instead|that's wrong|not what|revert|wrong|oops)\b/i

export function correctionSignals(messages) {
  let signals = 0
  for (const message of messages) {
    if (message?.role === 'user' && CORRECTION_PATTERN.test(textOf(message.content))) signals += 1
    if (message?.stopReason === 'error' || message?.stopReason === 'aborted') signals += 1
  }
  return signals
}

export function collectTranscript({
  from,
  to,
  maxSessions = MAX_SESSIONS_PER_RUN,
  maxTotalChars = MAX_TOTAL_CHARS,
  allowSensitive = true,
  handle = null,
} = {}) {
  const db = handle || storage()
  const rows = selectSessions(db, { from, to, limit: maxSessions })
  const candidates = []
  const userTexts = []

  for (const row of rows) {
    const tail = readTail(db, row, MAX_MESSAGES_PER_SESSION)
    if (tail.length === 0) continue
    const messages = tail.map((entry) => entry.message)
    for (const entry of tail) {
      if (entry.message?.role === 'user' && !isCompactSummaryMessage(entry.message)) {
        userTexts.push(textOf(entry.message.content))
      }
    }
    candidates.push({
      row,
      signal: correctionSignals(messages),
      block: projectMessages(messages, {
        sessionId: row.session_id,
        title: row.title,
        projectId: row.project_id,
        updatedAt: Number(row.updated_at_ms),
        allowSensitive,
      }),
    })
  }

  candidates.sort((left, right) => (right.signal - left.signal)
    || (Number(right.row.updated_at_ms) - Number(left.row.updated_at_ms)))

  const blocks = []
  const sessions = []
  const botCharBudget = Math.floor(maxTotalChars * MAX_BOT_CHAR_RATIO)
  let spent = 0
  let botSpent = 0
  for (const { row, block, signal } of candidates) {
    const bot = isBotSession(row.session_id)
    if (bot && botSpent + block.length > botCharBudget) continue
    if (!bot && spent + block.length > maxTotalChars && blocks.length > 0) break
    blocks.push(block)
    sessions.push({
      sessionId: row.session_id,
      projectId: row.project_id,
      title: row.title,
      updatedAt: Number(row.updated_at_ms),
      messageCount: Number(row.message_count),
      chars: block.length,
      correctionSignals: signal,
      preview: block.length <= SESSION_PREVIEW_CHARS ? block : `${block.slice(0, SESSION_PREVIEW_CHARS)}\n…(preview truncated)`,
    })
    spent += block.length
    if (bot) botSpent += block.length
  }

  return {
    transcript: blocks.join('\n\n'),
    sessionCount: blocks.length,
    totalSessions: rows.length,
    chars: spent,
    sessions,
    contentLanguage: detectContentLanguage(userTexts),
  }
}

/**
 * Sessions in the window, one entry each, for the serial curator.
 *
 * The old collector merged every session into a single transcript because one
 * model call had to see everything at once. The curator processes one session per
 * agent turn instead, so this returns the blocks unmerged and in chronological
 * order: earlier sessions lay down the notes and later ones correct them, which is
 * the order the work actually happened in.
 */
export function collectSessionEntries({
  from,
  to,
  maxSessions = MAX_SESSIONS_PER_CURATOR_RUN,
  allowSensitive = true,
  handle = null,
} = {}) {
  const db = handle || storage()
  const rows = selectSessions(db, { from, to, limit: maxSessions })
  const entries = []
  const userTexts = []
  let chars = 0

  for (const row of rows) {
    const tail = readTail(db, row, MAX_MESSAGES_PER_SESSION)
    if (tail.length === 0) continue
    const messages = tail.map((entry) => entry.message)
    for (const message of messages) {
      if (message?.role === 'user' && !isCompactSummaryMessage(message)) {
        userTexts.push(textOf(message.content))
      }
    }
    const block = projectMessages(messages, {
      sessionId: row.session_id,
      title: row.title,
      projectId: row.project_id,
      updatedAt: Number(row.updated_at_ms),
      allowSensitive,
    })
    chars += block.length
    entries.push({
      sessionId: row.session_id,
      projectId: row.project_id,
      title: row.title,
      updatedAt: Number(row.updated_at_ms),
      messageCount: Number(row.message_count),
      chars: block.length,
      correctionSignals: correctionSignals(messages),
      transcript: block,
      preview: block.length <= SESSION_PREVIEW_CHARS ? block : `${block.slice(0, SESSION_PREVIEW_CHARS)}\n…(preview truncated)`,
    })
  }

  entries.sort((left, right) => left.updatedAt - right.updatedAt)
  return {
    sessions: entries,
    totalSessions: rows.length,
    chars,
    contentLanguage: detectContentLanguage(userTexts),
  }
}

/**
 * Dominant language of what the user actually wrote.
 *
 * Detect it deterministically and pass an explicit directive: asking the model to
 * infer the language from the transcript makes it answer in English as soon as
 * Chinese questions mix with English code/identifiers.
 *
 * Only user-role text is sampled: assistant prose and code comments skew English
 * in this codebase even when the user writes Chinese.
 */
export function detectContentLanguage(userTexts) {
  let cjk = 0
  let latin = 0
  for (const text of userTexts) {
    const value = String(text ?? '')
    cjk += (value.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length
    latin += (value.match(/[A-Za-z]/g) ?? []).length
  }
  if (cjk + latin < MIN_LANGUAGE_SAMPLES) return null
  const cjkWeight = cjk
  const latinWeight = latin / 4
  if (cjkWeight >= latinWeight * 1.2) return 'zh'
  if (latinWeight >= cjkWeight * 1.2) return 'en'
  return null
}
