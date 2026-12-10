import {
  MESSAGE_COUNT_SQL,
  MESSAGES_PAGE_LIMIT_MAX,
  bucket,
  cachedStatement,
  nonEmptyString,
} from './codec.mjs'

const INSERT_MESSAGE_SQL = `
  INSERT INTO session_messages (scope, project_id, session_id, seq, message_id, message_json, message_digest)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`
const MESSAGE_ID_DEDUP_BATCH_SIZE = 500

// Writes normalized message rows inside an active session write transaction in replace or deduplicated append mode.
export function writeMessages(database, record, mode) {
  if (record.messages === undefined) return
  if (mode !== 'replace' && mode !== 'append') throw new TypeError('messagesMode must be replace or append')
  const params = [record.scope, record.projectId, record.sessionId]
  if (mode === 'replace') {
    cachedStatement(database, 'DELETE FROM session_messages WHERE scope = ? AND project_id = ? AND session_id = ?').run(...params)
    const insert = cachedStatement(database, INSERT_MESSAGE_SQL)
    record.messages.forEach((message, seq) => {
      insert.run(record.scope, record.projectId, record.sessionId, seq, message.messageId, message.messageJson, message.messageDigest)
    })
    return
  }
  if (record.messages.length > 0 && record.messages.every((message) => message.messageId === null)) {
    const tailRows = cachedStatement(database, `SELECT message_digest FROM session_messages
      WHERE scope = ? AND project_id = ? AND session_id = ? ORDER BY seq DESC LIMIT ?`).all(...params, record.messages.length)
    if (tailRows.length === record.messages.length
      && tailRows.every((row, index) => row.message_digest === record.messages[record.messages.length - 1 - index].messageDigest)) {
      return
    }
  }
  const maxSeq = Number(cachedStatement(database, 'SELECT COALESCE(MAX(seq), -1) AS max_seq FROM session_messages WHERE scope = ? AND project_id = ? AND session_id = ?').get(...params).max_seq)
  const existingIds = new Set()
  const incomingIds = [...new Set(record.messages.map((message) => message.messageId).filter((messageId) => messageId !== null))]
  for (let start = 0; start < incomingIds.length; start += MESSAGE_ID_DEDUP_BATCH_SIZE) {
    const chunk = incomingIds.slice(start, start + MESSAGE_ID_DEDUP_BATCH_SIZE)
    const probe = cachedStatement(database, `SELECT message_id FROM session_messages
      WHERE scope = ? AND project_id = ? AND session_id = ? AND message_id IN (${chunk.map(() => '?').join(', ')})`)
    for (const row of probe.all(...params, ...chunk)) existingIds.add(row.message_id)
  }
  const insert = cachedStatement(database, INSERT_MESSAGE_SQL)
  let seq = maxSeq + 1
  for (const message of record.messages) {
    if (message.messageId !== null && existingIds.has(message.messageId)) continue
    insert.run(record.scope, record.projectId, record.sessionId, seq, message.messageId, message.messageJson, message.messageDigest)
    if (message.messageId !== null) existingIds.add(message.messageId)
    seq += 1
  }
}

export function createSessionMessageReader(storage) {
  // Finds stored messages whose JSON contains `needle` via SQLite `instr` for on-demand attachment lookup.
  function findMessageContaining({ scope, projectId, sessionId, needle, limit = 20 } = {}) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    nonEmptyString(needle, 'needle')
    const pageLimit = Math.min(Math.max(1, Math.floor(limit)), 50)
    const rows = cachedStatement(storage, `SELECT seq, message_json FROM session_messages
      WHERE scope = ? AND project_id = ? AND session_id = ? AND instr(message_json, ?) > 0
      ORDER BY seq DESC LIMIT ?`)
      .all(normalizedBucket.scope, normalizedBucket.projectId, sessionId, needle, pageLimit)
    return rows.map((row) => ({ seq: Number(row.seq), message: JSON.parse(row.message_json) }))
  }

  function readMessagesPage({ scope, projectId, sessionId, limit = 100, offset = 0, afterSeq = null } = {}) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    if (!Number.isInteger(limit) || limit < 1 || limit > MESSAGES_PAGE_LIMIT_MAX) throw new TypeError('limit must be an integer between 1 and 5000')
    if (!Number.isInteger(offset) || offset < 0) throw new TypeError('offset must be a non-negative integer')
    if (afterSeq !== null && (!Number.isInteger(afterSeq) || afterSeq < 0)) throw new TypeError('afterSeq must be a non-negative integer or null')
    const where = ['scope = ?', 'project_id = ?', 'session_id = ?']
    const params = [normalizedBucket.scope, normalizedBucket.projectId, sessionId]
    let limitParams = [limit]
    if (afterSeq !== null) {
      where.push('seq > ?')
      params.push(afterSeq)
    } else if (offset > 0) {
      limitParams = [limit, offset]
    }
    const rows = cachedStatement(storage, `SELECT seq, message_json, message_digest FROM session_messages
      WHERE ${where.join(' AND ')} ORDER BY seq ASC LIMIT ?${offset > 0 && afterSeq === null ? ' OFFSET ?' : ''}`)
      .all(...params, ...limitParams)
    const total = Number(cachedStatement(storage, MESSAGE_COUNT_SQL)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId).count)
    const lastSeq = rows.length > 0 ? Number(rows[rows.length - 1].seq) : null
    return {
      messages: rows.map((row) => ({ seq: Number(row.seq), message: JSON.parse(row.message_json), digest: row.message_digest })),
      total,
      limit,
      offset,
      hasMore: afterSeq !== null ? rows.length === limit : offset + rows.length < total,
      nextOffset: offset + rows.length,
      lastSeq,
    }
  }

  function messageCount({ scope, projectId, sessionId }) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    return Number(cachedStatement(storage, MESSAGE_COUNT_SQL)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId).count)
  }

  // O(log n) tail probe riding the primary key's trailing `seq` index instead of scanning deep offsets.
  function readLastMessage({ scope, projectId, sessionId }) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    const row = cachedStatement(storage, `SELECT seq, message_json, message_digest FROM session_messages
      WHERE scope = ? AND project_id = ? AND session_id = ? ORDER BY seq DESC LIMIT 1`)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId)
    if (!row) return null
    return { seq: Number(row.seq), message: JSON.parse(row.message_json), digest: row.message_digest }
  }

  // Returns the newest `limit` messages in ascending time order by reversing an indexed descending scan.
  function readMessageTail({ scope, projectId, sessionId, limit = 100, beforeSeq = null } = {}) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    if (!Number.isInteger(limit) || limit < 1 || limit > MESSAGES_PAGE_LIMIT_MAX) throw new TypeError('limit must be an integer between 1 and 5000')
    if (beforeSeq !== null && (!Number.isInteger(beforeSeq) || beforeSeq < 0)) throw new TypeError('beforeSeq must be a non-negative integer or null')
    const where = ['scope = ?', 'project_id = ?', 'session_id = ?']
    const params = [normalizedBucket.scope, normalizedBucket.projectId, sessionId]
    if (beforeSeq !== null) {
      where.push('seq < ?')
      params.push(beforeSeq)
    }
    const rows = cachedStatement(storage, `SELECT seq, message_json, message_digest FROM session_messages
      WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`).all(...params, limit)
    const total = Number(cachedStatement(storage, MESSAGE_COUNT_SQL)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId).count)
    rows.reverse()
    const firstSeq = rows.length > 0 ? Number(rows[0].seq) : null
    return {
      messages: rows.map((row) => ({ seq: Number(row.seq), message: JSON.parse(row.message_json), digest: row.message_digest })),
      total,
      limit,
      hasMore: rows.length === limit && firstSeq !== null,
      beforeSeq: firstSeq,
    }
  }

  // Single-row digest probe used by the service's body-only plan check.
  function readMessageDigestAt({ scope, projectId, sessionId, seq }) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    if (!Number.isInteger(seq) || seq < 0) throw new TypeError('seq must be a non-negative integer')
    const row = cachedStatement(storage, `SELECT message_digest FROM session_messages
      WHERE scope = ? AND project_id = ? AND session_id = ? AND seq = ?`)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId, seq)
    return row ? row.message_digest : null
  }

  return {
    findMessageContaining,
    readMessagesPage,
    messageCount,
    readLastMessage,
    readMessageTail,
    readMessageDigestAt,
  }
}
