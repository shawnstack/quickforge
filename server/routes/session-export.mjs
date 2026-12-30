import { randomUUID } from 'node:crypto'
import { messageLogVersion } from '../message-log.mjs'
import { projectExportMessage } from '../utils/project-export-message.mjs'
import { redactExportText as text } from '../utils/redact-sensitive-text.mjs'

const runtimeIds = new WeakMap()
const pageSize = 128
const pageByteTarget = 8 * 1024 * 1024

function conflict() {
  throw Object.assign(new Error('Conversation changed or history is incomplete'), { statusCode: 409 })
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
    const message = projectExportMessage(row, from + messages.length, { onInvalid: conflict })
    messages.push(message)
    for (const part of message.parts ?? []) bytes += Buffer.byteLength(part.data ?? part.text ?? '')
    if (bytes >= pageByteTarget) break
  }
  return { sessionId, from, total, version, title: text(session?.title ?? record?.state.title), messages }
}
