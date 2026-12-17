import { randomUUID } from 'node:crypto'
import { cardElementChildren, CUSTOM_OPTION_VALUE } from 'simple-intelligent-ui'
import { getSqliteStorage } from '../sqlite/database.mjs'

function resolveDb(database) {
  return database || getSqliteStorage()
}

function normalizeScopeKey({ scope, projectId, sessionId }) {
  const normalizedScope = scope === 'project' && projectId ? 'project' : 'global'
  const normalizedProjectId = normalizedScope === 'project' ? String(projectId) : ''
  return {
    scope: normalizedScope,
    projectId: normalizedProjectId,
    sessionId: String(sessionId || ''),
  }
}

function parseJsonSafe(raw, fallback) {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function rowToCardRecord(row) {
  if (!row) return null
  const result = parseJsonSafe(row.result_json, undefined)
  return {
    id: row.id,
    source: {
      itemId: row.item_id,
      cardIndex: Number(row.card_index),
      digest: row.digest,
    },
    card: parseJsonSafe(row.card_json, { body: { elements: [] } }),
    actions: parseJsonSafe(row.actions_json, []),
    version: Number(row.version),
    status: row.status === 'done' ? 'done' : 'open',
    values: parseJsonSafe(row.values_json, {}),
    valuesUpdatedAt: row.values_updated_at || undefined,
    valuesEditedAt: parseJsonSafe(row.values_edited_at_json, {}),
    valuesSeenAt: row.values_seen_at || undefined,
    ...(result ? { result } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function walkCardElements(elements, visitor) {
  if (!Array.isArray(elements)) return
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    visitor(element)
    const children = cardElementChildren(element)
    if (Array.isArray(children) && children.length > 0) {
      walkCardElements(children, visitor)
    }
  }
}

function collectCardCustomFieldInfo(card) {
  const declaredFieldNames = new Set()
  const allowCustomFieldNames = new Set()
  walkCardElements(card?.body?.elements, (element) => {
    const name = typeof element.name === 'string' ? element.name.trim() : ''
    if (!name) return
    declaredFieldNames.add(name)
    if (element.tag === 'select_static' && element.allow_custom === true) {
      allowCustomFieldNames.add(name)
    }
  })
  return { declaredFieldNames, allowCustomFieldNames }
}

/**
 * Merges a field patch into stored card values, treating null/undefined as explicit key
 * deletion and clearing stale `${name}__custom` companion keys when leaving custom mode.
 */
function mergeCardValuesPatch(currentValues, patch, card, { editedAt = null, now = null } = {}) {
  const baseValues = isPlainObject(currentValues) ? currentValues : {}
  const nextValues = { ...baseValues }
  const nextEditedAt = editedAt ? { ...(isPlainObject(editedAt) ? editedAt : {}) } : null
  const safePatch = isPlainObject(patch) ? patch : {}
  const { declaredFieldNames, allowCustomFieldNames } = collectCardCustomFieldInfo(card)
  let changed = false

  for (const [fieldName, fieldValue] of Object.entries(safePatch)) {
    if (fieldValue === undefined || fieldValue === null) {
      if (Object.prototype.hasOwnProperty.call(nextValues, fieldName)) {
        delete nextValues[fieldName]
        if (nextEditedAt && now) nextEditedAt[fieldName] = now
        changed = true
      }
    } else {
      if (JSON.stringify(nextValues[fieldName]) !== JSON.stringify(fieldValue)) {
        changed = true
      }
      nextValues[fieldName] = fieldValue
      if (nextEditedAt && now) nextEditedAt[fieldName] = now
    }
  }

  for (const [fieldName, fieldValue] of Object.entries(safePatch)) {
    if (fieldName.endsWith('__custom') || fieldValue === CUSTOM_OPTION_VALUE) continue
    const companionKey = `${fieldName}__custom`
    if (declaredFieldNames.has(companionKey)) continue
    if (!allowCustomFieldNames.has(fieldName) && baseValues[fieldName] !== CUSTOM_OPTION_VALUE) continue
    if (Object.prototype.hasOwnProperty.call(nextValues, companionKey)) {
      delete nextValues[companionKey]
      if (nextEditedAt && now) nextEditedAt[companionKey] = now
      changed = true
    }
  }

  return { nextValues, nextEditedAt, changed }
}

function rollbackSafely(db) {
  try {
    db.exec('ROLLBACK')
  } catch {
    return false
  }
  return true
}

function runImmediateTransaction(db, callback) {
  if (typeof db.transaction === 'function') {
    return db.transaction(callback, { mode: 'immediate' })
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = callback(db)
    db.exec('COMMIT')
    return result
  } catch (error) {
    rollbackSafely(db)
    throw error
  }
}

/** Checks whether the parent session row exists before inserting foreign-keyed cards. */
export function sessionRowExists(target, database = null) {
  const db = resolveDb(database)
  const { scope, projectId, sessionId } = normalizeScopeKey(target)
  if (!sessionId) return false
  const row = db.prepare(
    'SELECT 1 FROM sessions WHERE scope = ? AND project_id = ? AND session_id = ? LIMIT 1',
  ).get(scope, projectId, sessionId)
  return Boolean(row)
}

/** Lists all persisted inline card records for a session ordered by creation time. */
export function listSessionInlineCards(target, database = null) {
  const db = resolveDb(database)
  const { scope, projectId, sessionId } = normalizeScopeKey(target)
  if (!sessionId) return []
  const rows = db.prepare(
    `SELECT * FROM session_inline_cards
     WHERE scope = ? AND project_id = ? AND session_id = ?
     ORDER BY created_at ASC, card_index ASC`,
  ).all(scope, projectId, sessionId)
  return rows.map(rowToCardRecord)
}

/** Fetches a single inline card record scoped to the target session. */
export function getInlineCardById(cardId, target, database = null) {
  const db = resolveDb(database)
  const { scope, projectId, sessionId } = normalizeScopeKey(target)
  if (!cardId || !sessionId) return null
  const row = db.prepare(
    `SELECT * FROM session_inline_cards
     WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?
     LIMIT 1`,
  ).get(String(cardId), scope, projectId, sessionId)
  return rowToCardRecord(row)
}

/**
 * Idempotently inserts a card record for `(session, itemId, cardIndex, digest)`.
 * Existing records are returned untouched so user edits are never clobbered.
 */
export function ensureInlineCardRecord({
  scope,
  projectId,
  sessionId,
  itemId,
  cardIndex,
  digest,
  card,
  actions = [],
  initialValues = {},
  now = new Date().toISOString(),
}, database = null) {
  const db = resolveDb(database)
  const key = normalizeScopeKey({ scope, projectId, sessionId })
  const existing = db.prepare(
    `SELECT * FROM session_inline_cards
     WHERE scope = ? AND project_id = ? AND session_id = ? AND item_id = ? AND card_index = ? AND digest = ?
     LIMIT 1`,
  ).get(key.scope, key.projectId, key.sessionId, itemId, cardIndex, digest)
  if (existing) {
    return { created: false, record: rowToCardRecord(existing) }
  }

  const id = `card_${randomUUID().replace(/-/g, '')}`
  const safeValues = isPlainObject(initialValues) ? initialValues : {}
  db.prepare(
    `INSERT OR IGNORE INTO session_inline_cards (
      id, scope, project_id, session_id, item_id, card_index, digest,
      status, version, card_json, actions_json, values_json,
      values_updated_at, values_edited_at_json, values_seen_at, result_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?, NULL, '{}', NULL, NULL, ?, ?)`,
  ).run(
    id,
    key.scope,
    key.projectId,
    key.sessionId,
    itemId,
    cardIndex,
    digest,
    JSON.stringify(card),
    JSON.stringify(Array.isArray(actions) ? actions : []),
    JSON.stringify(safeValues),
    now,
    now,
  )

  const stored = db.prepare(
    `SELECT * FROM session_inline_cards
     WHERE scope = ? AND project_id = ? AND session_id = ? AND item_id = ? AND card_index = ? AND digest = ?
     LIMIT 1`,
  ).get(key.scope, key.projectId, key.sessionId, itemId, cardIndex, digest)
  return {
    created: stored?.id === id,
    record: rowToCardRecord(stored),
  }
}

/**
 * Merges a partial field delta into an open card inside an IMMEDIATE transaction
 * so concurrent edits to different fields never overwrite each other.
 */
export function patchInlineCardValues({
  cardId,
  scope,
  projectId,
  sessionId,
  valuesPatch,
  now = new Date().toISOString(),
}, database = null) {
  const db = resolveDb(database)
  const key = normalizeScopeKey({ scope, projectId, sessionId })
  const patch = isPlainObject(valuesPatch) ? valuesPatch : {}

  return runImmediateTransaction(db, (tx) => {
    const row = tx.prepare(
      `SELECT * FROM session_inline_cards
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?
       LIMIT 1`,
    ).get(String(cardId), key.scope, key.projectId, key.sessionId)
    if (!row) {
      return { ok: false, code: 'NOT_FOUND' }
    }
    if (row.status !== 'open') {
      const record = rowToCardRecord(row)
      return { ok: false, code: 'ALREADY_SUBMITTED', record }
    }

    const currentCard = parseJsonSafe(row.card_json, { body: { elements: [] } })
    const currentValues = parseJsonSafe(row.values_json, {})
    const currentEditedAt = parseJsonSafe(row.values_edited_at_json, {})
    const { nextValues, nextEditedAt, changed } = mergeCardValuesPatch(
      currentValues,
      patch,
      currentCard,
      { editedAt: currentEditedAt, now },
    )

    if (!changed && Object.keys(patch).length === 0) {
      const record = rowToCardRecord(row)
      return { ok: true, record, changed: false }
    }

    const nextVersion = Number(row.version) + 1
    tx.prepare(
      `UPDATE session_inline_cards
       SET version = ?, values_json = ?, values_updated_at = ?, values_edited_at_json = ?, updated_at = ?
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?`,
    ).run(
      nextVersion,
      JSON.stringify(nextValues),
      now,
      JSON.stringify(nextEditedAt),
      now,
      String(cardId),
      key.scope,
      key.projectId,
      key.sessionId,
    )

    const updated = tx.prepare(
      `SELECT * FROM session_inline_cards
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?
       LIMIT 1`,
    ).get(String(cardId), key.scope, key.projectId, key.sessionId)
    return { ok: true, record: rowToCardRecord(updated), changed: true }
  })
}

/**
 * Atomically freezes an open card on button/quick-choice submission with CAS
 * version checking and allowed action descriptor validation.
 */
export function submitInlineCardAction({
  cardId,
  scope,
  projectId,
  sessionId,
  expectedVersion,
  actionId,
  action,
  buttonText,
  formValues,
  validateBeforeCommit,
  now = new Date().toISOString(),
}, database = null) {
  const db = resolveDb(database)
  const key = normalizeScopeKey({ scope, projectId, sessionId })

  return runImmediateTransaction(db, (tx) => {
    const row = tx.prepare(
      `SELECT * FROM session_inline_cards
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?
       LIMIT 1`,
    ).get(String(cardId), key.scope, key.projectId, key.sessionId)
    if (!row) {
      return { ok: false, code: 'NOT_FOUND' }
    }

    const existing = rowToCardRecord(row)
    if (existing.status !== 'open') {
      return { ok: false, code: 'ALREADY_SUBMITTED', record: existing }
    }

    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== existing.version) {
      return { ok: false, code: 'VERSION_CONFLICT', record: existing }
    }

    const descriptors = Array.isArray(existing.actions) ? existing.actions : []
    const descriptor = actionId
      ? descriptors.find((item) => item?.id === actionId)
      : (descriptors.length === 1 ? descriptors[0] : null)
    if (descriptors.length === 0 || !descriptor) {
      return { ok: false, code: 'INVALID_ACTION', record: existing }
    }

    const { nextValues: mergedValues } = mergeCardValuesPatch(
      existing.values,
      formValues,
      existing.card,
    )

    if (typeof validateBeforeCommit === 'function') {
      const validation = validateBeforeCommit({
        record: existing,
        descriptor,
        mergedValues,
      })
      if (validation && validation.ok === false) {
        return {
          ok: false,
          code: 'VALIDATION_FAILED',
          record: existing,
          feedback: validation.feedback,
        }
      }
    }

    const result = {
      action: isPlainObject(action) ? action : (descriptor?.actionName ? { action: descriptor.actionName } : {}),
      ...(descriptor?.id || actionId ? { actionId: descriptor?.id || actionId } : {}),
      ...(buttonText || descriptor?.label ? { buttonText: String(buttonText || descriptor?.label) } : {}),
      ...(descriptor?.itemTitle ? { itemTitle: descriptor.itemTitle } : {}),
      ...(descriptor?.actionName ? { actionName: descriptor.actionName } : {}),
      values: mergedValues,
    }

    const nextVersion = existing.version + 1
    tx.prepare(
      `UPDATE session_inline_cards
       SET status = 'done',
           version = ?,
           values_json = ?,
           values_updated_at = COALESCE(values_updated_at, ?),
           values_seen_at = ?,
           result_json = ?,
           updated_at = ?
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?`,
    ).run(
      nextVersion,
      JSON.stringify(mergedValues),
      now,
      now,
      JSON.stringify(result),
      now,
      String(cardId),
      key.scope,
      key.projectId,
      key.sessionId,
    )

    const updated = tx.prepare(
      `SELECT * FROM session_inline_cards
       WHERE id = ? AND scope = ? AND project_id = ? AND session_id = ?
       LIMIT 1`,
    ).get(String(cardId), key.scope, key.projectId, key.sessionId)
    return {
      ok: true,
      record: rowToCardRecord(updated),
      descriptor,
    }
  })
}

/** Marks silent draft edits as seen by the model so they are not injected repeatedly. */
export function markInlineCardsValuesSeen(cardIds, seenAt = new Date().toISOString(), database = null) {
  if (!Array.isArray(cardIds) || cardIds.length === 0) return 0
  const db = resolveDb(database)
  return runImmediateTransaction(db, (tx) => {
    const stmt = tx.prepare('UPDATE session_inline_cards SET values_seen_at = ? WHERE id = ?')
    let count = 0
    for (const id of cardIds) {
      if (!id) continue
      stmt.run(seenAt, String(id))
      count += 1
    }
    return count
  })
}

/** Deletes persisted inline card records whose source item_id belongs to rolled-back messages. */
export function deleteInlineCardsByItemIds(target, itemIds, database = null) {
  if (!Array.isArray(itemIds) || itemIds.length === 0) return 0
  const uniqueIds = Array.from(new Set(
    itemIds
      .filter((id) => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim()),
  ))
  if (uniqueIds.length === 0) return 0
  const db = resolveDb(database)
  const key = normalizeScopeKey(target)
  if (!key.sessionId) return 0
  return runImmediateTransaction(db, (tx) => {
    const stmt = tx.prepare(
      `DELETE FROM session_inline_cards
       WHERE scope = ? AND project_id = ? AND session_id = ? AND item_id = ?`,
    )
    let deleted = 0
    for (const itemId of uniqueIds) {
      const info = stmt.run(key.scope, key.projectId, key.sessionId, itemId)
      deleted += Number(info?.changes || 0)
    }
    return deleted
  })
}
