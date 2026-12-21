import { createHash } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { isBotOwnedSessionId } from './bots.mjs'
import { isCompactSummaryMessage, isCompactionNoticeMessage } from './conversation-compaction.mjs'
import { isFinalAnswer, redactSensitiveText } from './dreaming/collect.mjs'
import { containsSensitiveMemory } from './global-memory.mjs'
import { readSessionStateTail } from './session-state-service.mjs'

const MEMORY_BYTES = 16 * 1024
const TAIL_BYTES = 8 * 1024
const SCRIPT_BYTES = 64 * 1024
const SCRIPT_EXT = /\.(?:[cm]?[jt]s|jsx|tsx|py|pyw|sh|bash|zsh|fish|ps1|bat|cmd|rb|pl|lua|php)$/i
const PRIVATE_NAME = /secret|credential|password|passwd|token|cookie|private|api[-_ ]?key|id_rsa|ssh|(?:^|[._-])(?:env|auth|keys?|pem|pfx|p12)(?:[._-]|$)|密钥|密码|凭据/i
const MESSAGE_WINDOW = 100
const WAKE_REASONS = new Set(['first-wake', 'inbox', 'workspace-changed', 'stale', 'manual', 'always-wake'])

export function isSensitiveReflectionText(text) {
  return containsSensitiveMemory(text) || redactSensitiveText(text) !== text
    || /(?:\b(?:token|api[-_ ]?key|secret|password|passwd|authorization)|密码|密钥|口令|令牌)["']?\s*[:=：]\s*\S/i.test(text)
    || /\p{Cc}/u.test(text.replace(/[\r\n\t]/g, ''))
}

async function safeDirectory(root, relative) {
  if (!root || !path.isAbsolute(root) || path.parse(root).root === root) throw new Error('Invalid bot workspace')
  let dir = root
  for (const segment of ['', ...relative.split('/').filter(Boolean)]) {
    dir = path.join(dir, segment)
    const stat = await fs.lstat(dir)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe directory')
  }
  if (path.relative(dir, await fs.realpath(dir))) throw new Error('Redirected directory')
  return dir
}

async function readMaterial(root, relative, limit, limited, key, budget) {
  const tail = key === 'heartbeat' || key === 'worklog'
  const folder = path.posix.dirname(relative)
  const dir = await safeDirectory(root, folder === '.' ? '' : folder)
  const file = path.join(dir, path.posix.basename(relative))
  const before = await fs.lstat(file, { bigint: true })
  if (!before.isFile() || before.nlink !== 1n || (!tail && before.size > BigInt(limit))) throw new Error('Unsafe file')
  if (budget) {
    if (before.size > budget.remaining) throw new Error('Budget exceeded')
    budget.remaining -= before.size
  }
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = await handle.stat({ bigint: true })
    if (stat.ino !== before.ino || stat.dev !== before.dev || stat.size !== before.size || stat.nlink !== 1n || path.relative(file, await fs.realpath(file))) throw new Error('File changed')
    const size = Number(stat.size)
    const bytes = Buffer.alloc(Math.min(size, limit + 512))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, size - bytes.length)
    if (bytesRead !== bytes.length || (await handle.stat({ bigint: true })).ctimeNs !== stat.ctimeNs) throw new Error('File changed')
    let start = 0
    if (size > bytes.length) while ((bytes[start] & 0xc0) === 0x80) start++
    const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    const text = utf8.decode(bytes.subarray(start))
    if (isSensitiveReflectionText(text)) throw new Error('Sensitive material')
    if (size <= limit) return text
    limited.add(key)
    start = bytes.length - limit
    while ((bytes[start] & 0xc0) === 0x80) start++
    return utf8.decode(bytes.subarray(start))
  } finally {
    await handle.close()
  }
}

async function readDocument(root, file, key, limited) {
  const memory = key === 'memory'
  try {
    return await readMaterial(root, file, memory ? MEMORY_BYTES : TAIL_BYTES, limited, key)
  } catch (error) {
    if (error.code !== 'ENOENT' || memory) limited.add(key)
    return memory ? null : ''
  }
}

async function scriptNames(root, relative, limited) {
  const names = []
  try {
    const dir = await safeDirectory(root, relative)
    let count = 0
    for await (const entry of await fs.opendir(dir)) {
      if (++count > 512) {
        limited.add('scripts')
        return []
      }
      const name = entry.name
      if (!SCRIPT_EXT.test(name)) continue
      if (!entry.isFile() || name.length > 120 || name.startsWith('.') || /[\\/:<>\p{Cf}]/u.test(name) || PRIVATE_NAME.test(name) || isSensitiveReflectionText(name)) {
        limited.add('scripts')
        continue
      }
      names.push(path.posix.join(relative, name))
    }
  } catch (error) {
    if (error.code !== 'ENOENT') limited.add('scripts')
  }
  return names
}

async function collectScripts(root, limited, inventory) {
  const names = []
  for (const dir of ['', 'scripts', '.bot/scripts']) names.push(...await scriptNames(root, dir, limited))
  const scripts = []
  const originals = new Map()
  const budget = { remaining: 1024n * 1024n }
  if (names.length > 48) limited.add('scripts')
  for (const name of names.sort().slice(0, 48)) {
    try {
      const text = await readMaterial(root, name, SCRIPT_BYTES, limited, 'scripts', budget)
      const digest = createHash('sha256').update(text).digest('hex')
      inventory.update(digest)
      const duplicateOf = originals.get(digest)
      if (!duplicateOf) originals.set(digest, name)
      scripts.push(duplicateOf ? { path: name, duplicateOf } : { path: name })
    } catch {
      limited.add('scripts')
    }
  }
  return scripts
}

function safeExcerpt(value, limit, limited, key) {
  if (typeof value !== 'string' || !value) return ''
  if (value.length > 32_768 || isSensitiveReflectionText(value)) {
    limited.add(key)
    return ''
  }
  if (value.length > limit) limited.add(key)
  return value.trim().slice(0, limit)
}

function timestampOf(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function projectMessage(message, limited) {
  const timestamp = timestampOf(message?.timestamp)
  const user = message?.role === 'user' || message?.role === 'user-with-attachments'
  if (!user && message?.role !== 'assistant') return null
  if (message.stopReason === 'error' || message.stopReason === 'aborted') {
    return { role: 'failure', timestamp, text: safeExcerpt(message.errorMessage, 300, limited, 'messages') || message.stopReason }
  }
  if (!user && !isFinalAnswer(message)) return null
  if (isCompactSummaryMessage(message) || isCompactionNoticeMessage(message)) return null
  const content = message.content
  const blocks = Array.isArray(content) ? content.filter(part => part?.type === 'text' && typeof part.text === 'string') : []
  if (Array.isArray(content) && content.length !== blocks.length) limited.add('messages')
  const raw = typeof content === 'string' ? content : blocks.map(part => part.text).join('\n')
  const wake = message.details?.quickforgeBotHeartbeat
  if (user && (wake || /^\s*\[心跳\]/u.test(raw))) {
    limited.add('messages')
    return { role: 'heartbeat', timestamp, reason: WAKE_REASONS.has(wake?.wakeReason) ? wake.wakeReason : null }
  }
  if (/<\/?(?:think|thinking|tool_call|tool_result|reasoning)\b/i.test(raw)) return null
  const text = safeExcerpt(raw, 800, limited, 'messages')
  return text ? { role: user ? 'user' : 'assistant', timestamp, text } : null
}

async function collectMessages(sessionId, limited) {
  if (!sessionId) return []
  try {
    if (!isBotOwnedSessionId(sessionId)) throw new Error('Invalid bot session')
    const page = await readSessionStateTail(sessionId, MESSAGE_WINDOW)
    if (!page || page.total > MESSAGE_WINDOW || page.messages.length > MESSAGE_WINDOW) limited.add('messages')
    const messages = []
    for (const message of (page?.messages ?? []).slice(-MESSAGE_WINDOW).reverse()) {
      if (messages.length === 24) {
        limited.add('messages')
        break
      }
      const entry = projectMessage(message, limited)
      if (entry) messages.push(entry)
      else limited.add('messages')
    }
    return messages.reverse()
  } catch {
    limited.add('messages')
    return []
  }
}

export async function collectReflectionSource(bot) {
  const limited = new Set()
  const root = bot.workspacePath
  const state = bot.heartbeat ?? {}
  const memory = await readDocument(root, 'MEMORY.md', 'memory', limited)
  const heartbeat = await readDocument(root, '.bot/heartbeat.md', 'heartbeat', limited)
  const worklog = await readDocument(root, '.bot/worklog.md', 'worklog', limited)
  const messages = await collectMessages(bot.sessionId, limited)
  const inventory = createHash('sha256')
  const scripts = await collectScripts(root, limited, inventory)
  const scriptVersion = inventory.digest('hex')
  const heartbeatState = {
    lastWakeAt: timestampOf(state.lastWakeAt),
    consecutiveFailures: Number.isSafeInteger(state.consecutiveFailures) && state.consecutiveFailures > 0 ? state.consecutiveFailures : 0,
    lastError: safeExcerpt(state.lastError, 300, limited, 'heartbeat') || null,
  }
  return { memory, heartbeat, worklog, messages, scripts, scriptVersion, heartbeatState, limited: [...limited].sort() }
}
