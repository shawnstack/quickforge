import { createSessionStateRepository, encodeMessagesChunked, MESSAGES_PAGE_LIMIT_MAX, MESSAGES_SPLIT_VALUE, messageDigest } from './sqlite/session-state-repository.mjs'
import { getSqliteStorage } from './sqlite/database.mjs'
import { getSessionStateHeavyRepository, isSessionStateWorkerEnabled } from './sqlite/session-state-worker-client.mjs'

// Storage v2 integration: SQLite is the single authoritative session store.
// The JSON→SQLite phase machine (cutover, mirror queue, JSON write barrier) is
// retired; the v2 `sessions`/`session_messages`/`session_tombstones` schema
// (migration v11) is the only representation, and legacy JSON session files are
// consumed once by importSessionStateFromJson during startup.

let repositoryInstance = null
let repositoryInstanceHandle = null
let initializedAt = null

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function previewFromMessages(messages) {
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    const content = message.content
    if (Array.isArray(content)) {
      return content.filter((block) => block?.type === 'text').map((block) => block.text ?? '').join(' ').slice(0, 200)
    }
    if (typeof content === 'string') return content.slice(0, 200)
    return ''
  }
  return ''
}

function storage() {
  return getSqliteStorage()
}

function repository() {
  // Rebuild when the process-wide SQLite handle changed (close/reopen cycles
  // in tests and restart flows): cached statements are bound to one handle.
  const handle = storage()
  if (!repositoryInstance || (repositoryInstanceHandle !== null && repositoryInstanceHandle !== handle)) {
    repositoryInstance = createSessionStateRepository(handle)
    repositoryInstanceHandle = handle
  }
  return repositoryInstance
}

// Heavy operations (message encoding + big synchronous transactions, snapshot
// scans, deletes with vacuum) run on the dedicated worker thread so they never
// stall the main event loop; with QUICKFORGE_SQLITE_WORKER=0 (kill switch)
// they fall back to the synchronous in-thread repository, which resolves
// identically through the await at the call sites.
async function heavyOp(op, ...args) {
  // Configured repository overrides (tests, maintenance injection) always win:
  // they may be in-memory fakes the worker thread cannot reach.
  if (repositoryInstance && repositoryInstanceHandle === null) {
    return repositoryInstance[op](...args)
  }
  const target = isSessionStateWorkerEnabled() ? getSessionStateHeavyRepository() : repository()
  return target[op](...args)
}

// v2: only the repository override remains testable. The retired phase
// machine's `json`/`mirror`/`phase` options are accepted and ignored so old
// call sites keep working while they are cleaned up.
export function configureSessionStateService({ repository: configuredRepository } = {}) {
  if (configuredRepository !== undefined) {
    repositoryInstance = configuredRepository
    repositoryInstanceHandle = null
  }
}

// Constant authoritative state (startup-state/诊断展示用): there is no
// session_storage_state table any more — SQLite is authoritative by
// construction, and the live session count comes straight from the store.
export function readSessionStorageState() {
  let stateCount = null
  try {
    stateCount = repository().count()
  } catch {
    // SQLite not initialized yet (early startup diagnostics); the phase stays
    // authoritative, the count is simply unknown until the store opens.
  }
  return {
    phase: 'authoritative',
    stateCount,
    digest: null,
    backupFile: null,
    diagnostic: null,
    updatedAt: initializedAt,
  }
}

export function initializeSessionStateService() {
  initializedAt = new Date().toISOString()
  return readSessionStorageState()
}

export function isSessionStateAuthoritative() {
  return true
}

export function stopSessionStateService() {}

function normalizeBucket(value, fallback = null) {
  const scope = value?.scope ?? fallback?.scope ?? 'global'
  if (scope === 'project') {
    const projectId = value?.projectId ?? fallback?.projectId
    if (typeof projectId !== 'string' || !projectId.trim()) throw new TypeError('projectId is required for project sessions')
    return { scope, projectId }
  }
  if (scope !== 'global') throw new TypeError('scope must be global or project')
  return { scope: 'global', projectId: null }
}

function stateVersion(state, metadata, fallback = 0) {
  const value = state?.stateVersion ?? metadata?.stateVersion ?? fallback
  if (!Number.isInteger(value) || value < 0) throw new TypeError('stateVersion must be a non-negative integer')
  return value
}

function deriveMetadata(state, existing = {}) {
  const version = stateVersion(state, existing)
  const bucket = normalizeBucket(state, existing)
  const id = state.id
  const next = {
    ...existing,
    id,
    title: state.title ?? existing.title ?? 'New chat',
    titleSource: state.titleSource ?? existing.titleSource,
    createdAt: state.createdAt ?? existing.createdAt ?? new Date().toISOString(),
    lastModified: state.lastModified ?? existing.lastModified ?? state.createdAt ?? new Date().toISOString(),
    messageCount: Array.isArray(state.messages) ? state.messages.length : (existing.messageCount ?? 0),
    preview: Array.isArray(state.messages) ? previewFromMessages(state.messages) : existing.preview,
    stateVersion: version,
    thinkingLevel: state.thinkingLevel ?? existing.thinkingLevel ?? 'off',
    accessMode: state.accessMode ?? existing.accessMode,
    yoloMode: state.yoloMode ?? existing.yoloMode,
    scope: bucket.scope,
    taskStatus: state.taskStatus ?? existing.taskStatus ?? 'idle',
    taskStartedAt: state.taskStartedAt ?? existing.taskStartedAt ?? null,
    taskFinishedAt: state.taskFinishedAt ?? existing.taskFinishedAt ?? null,
    contextCompaction: state.contextCompaction ?? existing.contextCompaction,
    idleRetention: state.idleRetention ?? existing.idleRetention,
    archivedAt: existing.archivedAt ?? state.archivedAt,
    pinnedAt: existing.pinnedAt ?? state.pinnedAt,
  }
  if (bucket.scope === 'project') next.projectId = bucket.projectId
  else delete next.projectId
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))
}

function synchronize(stateValue, metadataValue, sessionId, fallback = null) {
  if (!isPlainObject(stateValue) || !isPlainObject(metadataValue)) throw new TypeError('Session state and metadata must be plain objects')
  // Persist-path CPU cut: deep-clone only the body and shallow-copy the
  // messages array instead (fresh array, same element references). The fresh
  // array freezes the length snapshot, and encodeMessage turns each message
  // into an immutable JSON string the instant it runs, so a caller push or
  // in-place edit during the async chunked encode can never alter what is
  // written — byte-identical to the previous whole-state clone. The body
  // mutations below still land on the clone, never on the caller's object.
  const { messages: incomingMessages, ...stateBody } = stateValue
  const state = structuredClone(stateBody)
  if (incomingMessages !== undefined) state.messages = Array.isArray(incomingMessages) ? incomingMessages.slice() : incomingMessages
  const metadata = structuredClone(metadataValue)
  state.id = sessionId
  metadata.id = sessionId
  const bucket = normalizeBucket(state, normalizeBucket(metadata, fallback))
  const version = stateVersion(state, metadata, fallback?.stateVersion ?? 0)
  state.scope = bucket.scope
  metadata.scope = bucket.scope
  state.stateVersion = version
  metadata.stateVersion = version
  if (bucket.scope === 'project') {
    state.projectId = bucket.projectId
    metadata.projectId = bucket.projectId
  } else {
    delete state.projectId
    delete metadata.projectId
  }
  for (const field of ['pinnedAt', 'archivedAt']) {
    if (metadata[field] !== undefined && metadata[field] !== null) state[field] = metadata[field]
    else delete state[field]
  }
  return { state, metadata, ...bucket, stateVersion: version, sessionId }
}

async function allMessages(record) {
  if (!record) return []
  const messages = []
  let offset = 0
  for (;;) {
    const page = await heavyOp('readMessagesPage', { scope: record.scope, projectId: record.projectId, sessionId: record.sessionId, limit: MESSAGES_PAGE_LIMIT_MAX, offset })
    messages.push(...page.messages.map((row) => row.message))
    if (!page.hasMore || page.messages.length === 0) break
    offset = page.nextOffset
  }
  return messages
}

async function assembleState(record) {
  if (!record) return null
  if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) return record.state
  const messages = Array.isArray(record.messages) ? record.messages : await allMessages(record)
  return { ...record.state, messages }
}

// Decide how an incoming full state should be persisted relative to the
// currently stored session. Storage v2 keeps every session's messages in
// `session_messages` (the repository extracts any `messages` array on save),
// so only the incremental tail decision remains:
// - body-only: messages are unchanged (or absent); only the body is saved.
// - replace: full message rewrite (first save / truncation / in-place edit).
// - append: only the new tail rows are written (incremental).
// - tail-append: the in-memory array is the TAIL `[messagesBaseSeq, total)` of a
//   lazily restored session, not a truncation. Only the rows beyond the stored
//   count are appended; the prefix in storage is never touched (and never read).
function messageStoragePlan(state, existing, { forceMessagesReplace = false, messagesBaseSeq = 0 } = {}) {
  const incoming = state?.messages
  if (incoming === undefined) return { mode: 'body-only' }
  if (!Array.isArray(incoming)) throw new TypeError('state.messages must be an array')
  // Explicit goal marker edits can sit outside the tail/middle probes. Only
  // those callers request replacement; normal persists retain the cheap plan.
  if (forceMessagesReplace) return { mode: 'replace', messages: incoming }
  if (!existing) return { mode: 'replace', messages: incoming }
  if (incoming.length === 0) return { mode: 'replace', messages: incoming }
  const storedCount = repository().messageCount({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
  const baseSeq = Number.isInteger(messagesBaseSeq) && messagesBaseSeq > 0 ? messagesBaseSeq : 0
  if (baseSeq > 0) {
    // 尾部态：内存里是 `[baseSeq, baseSeq + incoming.length)`，前面还有 `baseSeq`
    // 条留在库里。它**不是**截断——截断会由调用方以完整的截断后数组显式给出
    // （`forceMessagesReplace` 或不带 baseSeq 的短数组），不会走到这里。
    //
    // 这个分支里**只有两种安全结局**：追加新增行、或什么都不写。任何需要
    // 「整表重写」的情况（原地改动、库里比预期长）都不能在这里 replace——
    // 手里只有尾部数组，replace 会把前缀删掉。返回 `needs-materialize` 让
    // 持久化守卫先把前缀读回来，下一轮以全量语义写。
    const memoryEnd = baseSeq + incoming.length
    if (memoryEnd < storedCount) return { mode: 'needs-materialize' }
    const newCount = memoryEnd - storedCount
    if (newCount === 0) {
      // 没有新增行：与库里最后一条比对 digest。改动 = 中间被原地编辑，
      // 尾部数组无法表达它，必须物化后整表重写。
      const last = repository().readLastMessage({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
      if (last && last.digest !== messageDigest(incoming[incoming.length - 1])) {
        return { mode: 'needs-materialize' }
      }
      return { mode: 'body-only' }
    }
    // 只追加新增的行；它们的绝对 seq 由仓库层从 maxSeq+1 续上，正好落在
    // 库里末尾之后——与「内存末尾 = baseSeq + incoming.length」一致。
    // 注意：追加前不探测已有行是否被改——尾部态下内存里的「已有行」就是
    // 库里的行，改了也只可能改到最后一两条，而它们恰好就在新增段里，
    // 由仓库层的 append 去重（按 id）与 digest 续写覆盖。
    return { mode: 'append', messages: incoming.slice(incoming.length - newCount) }
  }
  if (incoming.length < storedCount) return { mode: 'replace', messages: incoming }
  const tail = incoming.slice(storedCount)
  if (tail.length === 0) {
    if (storedCount > 0) {
      const last = repository().readLastMessage({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
      if (last && last.digest !== messageDigest(incoming[storedCount - 1])) {
        return { mode: 'replace', messages: incoming }
      }
      // Same-length in-place edits in the middle keep count and tail digest
      // identical; probe one deterministic middle row so the edit is not
      // silently dropped. A missing row also forces the full rewrite.
      const midSeq = Math.floor(storedCount / 2)
      if (midSeq !== storedCount - 1
        && repository().readMessageDigestAt({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId, seq: midSeq }) !== messageDigest(incoming[midSeq])) {
        return { mode: 'replace', messages: incoming }
      }
    }
    return { mode: 'body-only' }
  }
  return { mode: 'append', messages: tail }
}

// body-only 的写入不能再携带 messages 数组（理由见两个调用点：savePairWithPlan 与 applySessionBatch）：
// 它让 normalizeRecord 在主线程把每条消息重新编码一遍，又让 repository 按
// replace 把全部行重写一遍，等于把「增量计划」白算了。
function withoutMessages(record) {
  if (!Array.isArray(record.state?.messages)) return record
  const state = { ...record.state }
  delete state.messages
  // normalizeRecord would have set this marker while extracting the array; the
  // body has to keep declaring split storage even when this save writes no rows,
  // otherwise assembleState stops reattaching the stored messages on read.
  state.messageStorage = MESSAGES_SPLIT_VALUE
  return { ...record, state }
}

async function savePairWithPlan(state, metadata, options, plan, existing) {
  // Recheck after chunked encoding yields, before dispatching the CAS write.
  if (options.canPersist && !options.canPersist()) return null
  const sessionId = options.sessionId ?? state?.id ?? metadata?.id
  const record = synchronize(state, metadata, sessionId, existing)
  const finalMetadata = { ...record.metadata }
  if (plan.mode === 'replace' || plan.mode === 'append') {
    const fullMessages = Array.isArray(state.messages) ? state.messages : plan.messages
    finalMetadata.messageCount = plan.mode === 'append' ? fullMessages.length : plan.messages.length
    if (finalMetadata.preview === undefined) finalMetadata.preview = previewFromMessages(fullMessages)
  }
  // Pre-encoded rows from savePairChunked skip the synchronous re-encode
  // inside normalizeRecord (internal contract: aligned with plan.messages).
  const carriesEncoded = options.messagesEncoded !== undefined && (plan.mode === 'replace' || plan.mode === 'append')
  const finalRecord = carriesEncoded
    ? { ...record, metadata: finalMetadata, messagesEncoded: options.messagesEncoded }
    : { ...record, metadata: finalMetadata }
  let saved
  if (plan.mode === 'replace') {
    saved = await heavyOp('replaceMessages', finalRecord, plan.messages, {
      expectedRevision: options.expectedRevision,
      expectedStateVersion: options.expectedStateVersion,
    })
  } else if (plan.mode === 'append') {
    saved = await heavyOp('appendMessages', finalRecord, plan.messages, {
      expectedRevision: options.expectedRevision,
      expectedStateVersion: options.expectedStateVersion,
    })
  } else {
    // body-only means the plan already proved the stored rows are exactly what
    // this save would write (count + tail digest + mid-row digest). Letting the
    // messages array travel on defeated that: `normalizeRecord` re-encoded every
    // message on the main thread and the repository rewrote every row as a full
    // replace — a 15k-message session paid ~260ms per body-only persist instead
    // of a single-row UPSERT (measured in a temp DB; decisions §40). Dropping
    // the array here is what makes the write genuinely body-only.
    saved = await heavyOp('save', withoutMessages(finalRecord), {
      expectedRevision: options.expectedRevision,
      expectedStateVersion: options.expectedStateVersion,
    })
  }
  // Surface the storage plan and the exact persisted message count so
  // agent-manager can maintain its conflict-detection counters without
  // re-reading the message table on every save.
  const totalMessageCount = repository().messageCount({ scope: saved.scope, projectId: saved.projectId, sessionId: saved.sessionId })
  return {
    ...saved,
    messageStoragePlan: plan.mode,
    // Rows this plan actually wrote: 0 for body-only, otherwise exactly what the
    // plan handed to the transaction. `messageCount` below is the stored total
    // *after* the write, so a log line carrying only that cannot distinguish
    // "rewrote 15k rows" from "appended 1 row" — the two differ by orders of
    // magnitude, and that blind spot kept the slow-persist investigation in
    // "maybe it's a full replace?" territory (decisions §38/§39).
    messagePlanRows: plan.mode === 'body-only' ? 0 : plan.messages.length,
    messageCount: totalMessageCount,
  }
}

async function savePair(state, metadata, options = {}) {
  const sessionId = options.sessionId ?? state?.id ?? metadata?.id
  const existing = options.fallback ?? (sessionId ? repository().findBySessionId(sessionId) : null)
  const plan = messageStoragePlan(state, existing, options)
  assertPlanWritable(plan, sessionId)
  return savePairWithPlan(state, metadata, options, plan, existing)
}

// Agent persist path: compute the storage plan, encode the messages the plan
// will write in event-loop-yielding batches (encodeMessagesChunked), then run
// the synchronous transaction on pre-encoded rows. Big replaces no longer
// stall every in-flight request for the full encode duration. Requires a CAS
// expectedRevision: a writer committing between the yields bumps the revision
// and the pre-write CAS check turns that into a SESSION_STATE_CONFLICT retry
// instead of writing rows against a stale plan. Callers without a revision
// guard keep the fully synchronous savePair path.
async function savePairChunked(state, metadata, options = {}) {
  const sessionId = options.sessionId ?? state?.id ?? metadata?.id
  const existing = options.fallback ?? (sessionId ? repository().findBySessionId(sessionId) : null)
  // Freeze the messages snapshot before the yielding encode: the plan and
  // every encode batch read this fresh array, so a caller push during an
  // inter-batch yield can neither extend a later batch nor change the
  // persisted row count — the write stays at the call-time snapshot.
  const messages = Array.isArray(state?.messages) ? state.messages.slice() : state?.messages
  const snapshotState = messages === state?.messages ? state : { ...state, messages }
  const plan = messageStoragePlan(snapshotState, existing, options)
  assertPlanWritable(plan, sessionId)
  if (plan.mode !== 'replace' && plan.mode !== 'append') {
    return savePairWithPlan(state, metadata, options, plan, existing)
  }
  const messagesEncoded = await encodeMessagesChunked(plan.messages)
  return savePairWithPlan(snapshotState, metadata, { ...options, messagesEncoded }, plan, existing)
}

/**
 * 尾部态会话的存储计划若判定「必须整表重写」，手里却只有尾部数组——真写会
 * 把存储里的前缀删掉。这里不写、抛一个稳定错误码，由持久化守卫先把前缀读回
 * 来（物化）再重试。这是「别把前缀删了」的最后一道闸，不是可选项。
 */
function assertPlanWritable(plan, sessionId) {
  if (plan?.mode !== 'needs-materialize') return
  const error = new Error(`Session ${sessionId}: tail-only transcript cannot express a full rewrite; materialize first`)
  error.errorCode = 'SESSION_TAIL_NEEDS_MATERIALIZE'
  throw error
}

/**
 * Current message representation of a stored session (conflict detection aid):
 * every v2 session is split (`split: true`); `count`/`tailDigest` describe the
 * stored rows (tail digest = row digest of the last message).
 */
export function storedMessagesState(sessionId) {
  const record = repository().findBySessionId(sessionId)
  if (!record) return { split: false, count: 0, tailDigest: '' }
  const count = repository().messageCount({ scope: record.scope, projectId: record.projectId, sessionId })
  let tailDigest = ''
  if (count > 0) {
    tailDigest = repository().readLastMessage({ scope: record.scope, projectId: record.projectId, sessionId })?.digest ?? ''
  }
  return { split: true, count, tailDigest }
}

/**
 * Canonical digest of the last message of an array — matches the row-level
 * `message_digest` written by the repository, so agent-manager can cheaply
 * verify the boundary message on reconnect/conflict checks.
 */
export function sessionMessagesTailDigest(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return ''
  return messageDigest(messages[messages.length - 1])
}

export function readSessionStateRecord(sessionId) {
  return repository().findBySessionId(sessionId)
}

export async function readSessionStateValue(sessionId) {
  return assembleState(repository().findBySessionId(sessionId))
}

/**
 * 按绝对 seq 读取一条消息，用于工具结果正文的按需回填。
 * 只读存储，不触发会话恢复；返回 null 表示会话或消息不存在。
 */
export function readSessionMessageAt(sessionId, seq) {
  const record = repository().findBySessionId(sessionId)
  if (!record || !Number.isInteger(seq) || seq < 0) return null
  if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) {
    const message = Array.isArray(record.state?.messages) ? record.state.messages[seq] : undefined
    return message ? { seq, message } : null
  }
  return repository().readMessageAt({
    scope: record.scope,
    projectId: record.projectId,
    sessionId: record.sessionId,
    seq,
  })
}

/**
 * Read a stored session's tail window instead of its full message list.
 *
 * `readSessionStateValue` materializes every message row; on a long session
 * that is several MB in a single response, which the caller then parses on the
 * main thread. The read-only view only needs enough to render the first screen
 * (the surface opens at the tail), so this returns the last `tailMessages`
 * rows plus the total count.
 *
 * Returns the body state (without `messages`) alongside the window; callers add
 * `messagesSummary` so the existing split-session reconciliation path applies.
 */
export async function readSessionStateTail(sessionId, tailMessages) {
  const record = repository().findBySessionId(sessionId)
  if (!record) return null
  if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) {
    // Non-split bodies carry their messages inline; return them as-is (there is
    // nothing to page through) so behavior matches `readSessionStateValue`.
    return { state: record.state, messages: Array.isArray(record.state?.messages) ? record.state.messages : [], total: null }
  }
  const limit = Math.max(1, Math.min(Math.floor(tailMessages) || 1, MESSAGES_PAGE_LIMIT_MAX))
  const total = repository().messageCount({ scope: record.scope, projectId: record.projectId, sessionId: record.sessionId })
  const offset = Math.max(0, total - limit)
  const page = await heavyOp('readMessagesPage', {
    scope: record.scope,
    projectId: record.projectId,
    sessionId: record.sessionId,
    limit,
    offset,
  })
  return {
    state: record.state,
    messages: page.messages.map((row) => row.message),
    // Only report a total when the window is actually truncated. Returning the
    // count unconditionally would make a short session look truncated, and the
    // client would think older history exists behind it.
    total: total > page.messages.length ? total : null,
  }
}

/**
 * Resolve one stored attachment by its client-generated id.
 *
 * Message bodies are only reachable through the storage service; the live
 * session state is checked first by `server/message-attachment-lookup.mjs`.
 * The row scan uses `findMessageContaining` and verifies the exact id, so a
 * substring match can never return another attachment.
 */
export async function findSessionAttachmentRecord(sessionId, attachmentId) {
  if (typeof sessionId !== 'string' || !sessionId || typeof attachmentId !== 'string' || !attachmentId) return null
  const record = repository().findBySessionId(sessionId)
  if (!record) return null
  const scope = record.scope === 'project' ? 'project' : 'global'
  const projectId = scope === 'project' ? record.projectId : ''
  // Match the JSON-escaped id (quotes included) so ids containing quote or
  // backslash characters cannot be mistaken for a prefix of another value.
  const needle = JSON.stringify(attachmentId)
  for (const row of repository().findMessageContaining({ scope, projectId, sessionId, needle })) {
    if (!Array.isArray(row.message?.attachments)) continue
    const attachment = row.message.attachments.find((candidate) => candidate && candidate.id === attachmentId)
    if (attachment) return attachment
  }
  return null
}

function mergeMetadata(existing, update, sessionId) {
  const metadata = { ...existing, ...structuredClone(update), id: sessionId }
  for (const field of ['pinnedAt', 'archivedAt']) {
    if (Object.prototype.hasOwnProperty.call(update, field) && (update[field] === null || update[field] === undefined)) delete metadata[field]
  }
  return metadata
}

/**
 * Merge a metadata projection of `contextCompaction` into the state copy.
 *
 * The metadata projection is deliberately flat (session lists never need the
 * summary text), but `applyMetadataToState` replaces state fields wholesale —
 * so a metadata-only save (rename / pin / archive) used to downgrade the body's
 * full record to that flat subset. Keep the body-side rich fields when the
 * incoming projection does not carry them: `summaryMessage` and `history`
 * (one entry per compaction, never truncated).
 */
function mergeContextCompactionMetadata(current, incoming) {
  if (!isPlainObject(incoming)) return incoming
  if (!isPlainObject(current)) return incoming
  const merged = { ...incoming }
  for (const field of ['summaryMessage', 'history']) {
    if (!Object.prototype.hasOwnProperty.call(merged, field) && current[field] !== undefined) {
      merged[field] = current[field]
    }
  }
  return merged
}

function applyMetadataToState(existing, metadata) {
  const state = { ...existing.state }
  for (const field of [
    'title', 'titleSource', 'lastModified', 'stateVersion', 'thinkingLevel',
    'accessMode', 'yoloMode', 'source', 'taskStatus', 'taskStartedAt',
    'taskFinishedAt', 'contextCompaction', 'idleRetention', 'pinnedAt', 'archivedAt',
  ]) {
    if (!Object.prototype.hasOwnProperty.call(metadata, field)) continue
    if ((field === 'pinnedAt' || field === 'archivedAt') && (metadata[field] === undefined || metadata[field] === null)) delete state[field]
    else if (field === 'contextCompaction') state[field] = mergeContextCompactionMetadata(state[field], metadata[field])
    else state[field] = metadata[field]
  }
  return synchronize(state, metadata, existing.sessionId, existing)
}

function metadataBucketChanges(scope, projectId, updateFn) {
  // Metadata-only projection (readSessionMetadataBuckets shape): building the
  // bucket's current map must never materialize state bodies or message rows.
  const current = {}
  for (const bucket of readSessionMetadataBuckets()) {
    if (scope && (bucket.scope !== scope || (scope === 'project' && bucket.projectId !== projectId))) continue
    Object.assign(current, bucket.metadata)
  }
  const updated = updateFn(structuredClone(current))
  if (!isPlainObject(updated)) throw new TypeError('Updated metadata bucket must be a plain object')
  const upserts = []
  const deletes = []
  for (const sessionId of new Set([...Object.keys(current), ...Object.keys(updated)])) {
    const before = current[sessionId]
    const after = updated[sessionId]
    if (JSON.stringify(before) === JSON.stringify(after)) continue
    const existing = repository().findBySessionId(sessionId)
    if (after === undefined) {
      if (existing) deletes.push(existing)
      continue
    }
    if (!existing) {
      const error = new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
      error.statusCode = 409
      error.errorCode = 'SESSION_STATE_REQUIRED'
      throw error
    }
    const metadata = mergeMetadata(existing.metadata, after, sessionId)
    upserts.push({ record: applyMetadataToState(existing, metadata), expectedRevision: existing.revision })
  }
  return { updated, upserts, deletes }
}

export async function updateSessionMetadataBucket(scope, projectId, updateFn) {
  const changes = metadataBucketChanges(scope, projectId, updateFn)
  if (changes.deletes.length > 0) {
    const error = new TypeError('Metadata bucket updates cannot delete session bodies; use full session delete')
    error.errorCode = 'SESSION_FULL_DELETE_REQUIRED'
    error.statusCode = 409
    throw error
  }
  if (changes.upserts.length > 0) {
    await heavyOp('applyBatch', { upserts: changes.upserts })
  }
  return changes.updated
}

export function readSessionKeys({ prefix = '' } = {}) {
  return repository().sessionKeys().filter((key) => !prefix || key.startsWith(prefix))
}

export function hasSession(sessionId) {
  return repository().hasSession(sessionId)
}

export function readSessionIdentityRows() {
  return repository().sessionIdentityRows()
}

export async function readSessionStateStore(storeName, { scope, projectId } = {}) {
  // JSON-era provenance: 'sessions-metadata' has always been a metadata-only
  // bucket store ({sessionId: metadata}). Loading it must never materialize
  // state bodies or message rows — read the metadata-only projection straight
  // from the sessions table; without a filter this returns every bucket's map
  // merged, matching the JSON-era merged-store read contract.
  if (storeName === 'sessions-metadata') {
    const merged = {}
    for (const bucket of readSessionMetadataBuckets()) {
      if (scope && (bucket.scope !== scope || (scope === 'project' && bucket.projectId !== projectId))) continue
      Object.assign(merged, bucket.metadata)
    }
    return merged
  }
  const snapshot = await heavyOp('exportSnapshot')
  const records = snapshot.records.filter((record) => {
    if (!scope) return true
    if (record.scope !== scope) return false
    return scope !== 'project' || record.projectId === projectId
  })
  const entries = await Promise.all(records.map(async (record) => [record.sessionId, storeName === 'sessions' ? await assembleState(record) : record.metadata]))
  return Object.fromEntries(entries)
}

// Metadata bucket summaries straight from the authoritative sessions table
// (meta_json projection only — state bodies and message rows are never
// materialized; the historical OOM lesson). Consumed by session-index
// wiring and the storage facade's per-bucket metadata updates.
export function readSessionMetadataBuckets() {
  const rows = storage().prepare('SELECT scope, project_id, session_id, meta_json FROM sessions ORDER BY scope, project_id, session_id').all()
  const buckets = new Map()
  for (const row of rows) {
    const projectId = row.scope === 'project' ? row.project_id : null
    const key = `${row.scope}\0${projectId || ''}`
    if (!buckets.has(key)) buckets.set(key, { scope: row.scope, projectId, metadata: {} })
    buckets.get(key).metadata[row.session_id] = JSON.parse(row.meta_json)
  }
  return [...buckets.values()]
}

export async function saveSessionStatePair({ state, metadata, expectedRevision = null, expectedStateVersion = null, forceMessagesReplace = false, canPersist } = {}) {
  const resolvedMetadata = metadata ?? deriveMetadata(state)
  const options = { expectedRevision, expectedStateVersion, forceMessagesReplace, canPersist }
  if (expectedRevision === null || expectedRevision === undefined) {
    return savePair(state, resolvedMetadata, options)
  }
  return savePairChunked(state, resolvedMetadata, options)
}

export async function saveSessionBody(sessionId, value, { expectedRevision = null } = {}) {
  if (!isPlainObject(value)) throw new TypeError('Session body must be a plain object')
  const existing = repository().findBySessionId(sessionId)
  const state = { ...(existing?.state || {}), ...structuredClone(value), id: sessionId }
  const metadata = deriveMetadata(state, existing?.metadata || {})
  return savePair(state, metadata, { sessionId, expectedRevision: expectedRevision ?? existing?.revision ?? 0, fallback: existing })
}

export async function saveSessionMetadata(sessionId, value, { expectedRevision = null } = {}) {
  if (!isPlainObject(value)) throw new TypeError('Session metadata must be a plain object')
  const existing = repository().findBySessionId(sessionId)
  if (!existing) {
    const error = new Error(`Session state does not exist: ${sessionId}`)
    error.statusCode = 409
    error.errorCode = 'SESSION_STATE_REQUIRED'
    throw error
  }
  const metadata = mergeMetadata(existing.metadata, value, sessionId)
  const synchronized = applyMetadataToState(existing, metadata)
  return heavyOp('save', synchronized, { expectedRevision: expectedRevision ?? existing.revision })
}

export async function deleteSessionState(sessionId, { expectedRevision = null } = {}) {
  const existing = repository().findBySessionId(sessionId)
  if (!existing) return false
  return heavyOp('deleteBySessionId', sessionId, { expectedRevision: expectedRevision ?? existing.revision })
}

export async function replaceSessionStateStore(storeName, values) {
  if (!isPlainObject(values)) throw new TypeError('Session store must be a plain object')
  const snapshot = await heavyOp('exportSnapshot')
  const current = new Map(snapshot.records.map((record) => [record.sessionId, record]))
  const records = []
  if (storeName === 'sessions') {
    for (const [sessionId, state] of Object.entries(values)) {
      if (!isPlainObject(state)) throw new TypeError(`Invalid session body: ${sessionId}`)
      const existing = current.get(sessionId)
      const nextState = { ...(existing?.state || {}), ...state, id: sessionId }
      records.push(synchronize(nextState, deriveMetadata(nextState, existing?.metadata || {}), sessionId, existing))
    }
  } else if (storeName === 'sessions-metadata') {
    if (Object.keys(values).length !== current.size) {
      const error = new TypeError('Metadata replacement cannot create or remove session bodies')
      error.errorCode = 'SESSION_FULL_DELETE_REQUIRED'
      error.statusCode = 409
      throw error
    }
    for (const [sessionId, metadataValue] of Object.entries(values)) {
      const existing = current.get(sessionId)
      if (!existing || !isPlainObject(metadataValue)) {
        const error = new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
        error.statusCode = 409
        error.errorCode = 'SESSION_STATE_REQUIRED'
        throw error
      }
      const metadata = mergeMetadata(existing.metadata, metadataValue, sessionId)
      records.push(applyMetadataToState(existing, metadata))
    }
  } else {
    throw new TypeError(`Unsupported session state store: ${storeName}`)
  }
  await heavyOp('replaceAll', records)
  return values
}

export async function atomicSessionRecordUpdate(sessionId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existing = repository().findBySessionId(sessionId)
    if (!existing) return null
    const updated = await updateFn({
      state: structuredClone(await assembleState(existing)),
      metadata: structuredClone(existing.metadata),
      revision: existing.revision,
      stateVersion: existing.stateVersion,
    })
    if (!updated) return existing
    const state = updated.state ?? existing.state
    const metadata = updated.metadata ?? deriveMetadata(state, existing.metadata)
    try {
      return await savePair(state, metadata, {
        sessionId,
        expectedRevision: existing.revision,
        fallback: existing,
      })
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function atomicSessionStateUpdate(sessionId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existing = repository().findBySessionId(sessionId)
    if (!existing) return null
    const updated = await updateFn(structuredClone(await assembleState(existing)))
    try {
      return (await savePair(updated, deriveMetadata(updated, existing.metadata), { sessionId, expectedRevision: existing.revision, fallback: existing })).state
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function atomicSessionMetadataStateUpdate(scope, projectId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      return await updateSessionMetadataBucket(scope, projectId, updateFn)
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function applySessionBatch(operations) {
  if (!Array.isArray(operations) || operations.length === 0) throw new TypeError('Session batch operations are required')
  // SessionsStore.delete() (src/storage/stores/sessions-store.ts) emits a
  // `sessions` delete AND a `sessions-metadata` delete for the same key in one
  // transaction. The metadata delete is subsumed by the grouped full delete
  // (idempotent no-op); only a metadata delete without a paired body delete
  // stays rejected.
  const fullDeleteKeys = new Set(
    operations
      .filter((operation) => operation?.type === 'delete' && operation?.store === 'sessions')
      .map((operation) => operation.key),
  )
  const grouped = new Map()
  for (const operation of operations) {
    if (!['sessions', 'sessions-metadata'].includes(operation?.store)) throw new TypeError('Session batch only accepts sessions and sessions-metadata')
    if (!['set', 'delete'].includes(operation?.type)) throw new TypeError('Invalid session batch operation')
    if (typeof operation.key !== 'string' || !operation.key) throw new TypeError('Session batch key is required')
    const entry = grouped.get(operation.key) || { sessionId: operation.key }
    if (operation.type === 'delete') {
      if (operation.store === 'sessions-metadata') {
        if (!fullDeleteKeys.has(operation.key)) throw new TypeError('Metadata-only delete is not allowed')
      } else {
        entry.delete = true
      }
    } else if (operation.store === 'sessions') entry.state = operation.value
    else entry.metadata = operation.value
    if (operation.expectedRevision !== undefined) entry.expectedRevision = operation.expectedRevision
    if (operation.expectedStateVersion !== undefined) entry.expectedStateVersion = operation.expectedStateVersion
    grouped.set(operation.key, entry)
  }

  const upserts = []
  const deletes = []
  for (const entry of grouped.values()) {
    const existing = repository().findBySessionId(entry.sessionId)
    if (entry.delete) {
      if (existing) deletes.push({ ...existing, expectedRevision: entry.expectedRevision ?? existing.revision })
      continue
    }
    if (!entry.state && !existing) throw new TypeError(`Session body is required for a new session: ${entry.sessionId}`)
    if (entry.state !== undefined && !isPlainObject(entry.state)) throw new TypeError(`Invalid session body: ${entry.sessionId}`)
    if (entry.metadata !== undefined && !isPlainObject(entry.metadata)) throw new TypeError(`Invalid session metadata: ${entry.sessionId}`)
    const state = { ...(existing?.state || {}), ...(entry.state || {}), id: entry.sessionId }
    const plan = messageStoragePlan(state, existing)
    const derivedMetadata = deriveMetadata(state, existing?.metadata || {})
    const metadata = entry.metadata
      ? mergeMetadata(derivedMetadata, entry.metadata, entry.sessionId)
      : derivedMetadata
    if (plan.mode === 'replace' || plan.mode === 'append') {
      metadata.messageCount = plan.mode === 'append' ? state.messages.length : plan.messages.length
      if (metadata.preview === undefined) metadata.preview = previewFromMessages(state.messages)
    }
    const record = entry.metadata
      ? applyMetadataToState({
          ...(existing || {}),
          state,
          metadata: existing?.metadata || {},
          sessionId: entry.sessionId,
          stateVersion: existing?.stateVersion ?? state.stateVersion ?? metadata.stateVersion ?? 0,
          ...normalizeBucket(state, metadata),
        }, metadata)
      : synchronize(state, metadata, entry.sessionId, existing)
    const upsert = {
      // 与单条保存那条路（savePairWithPlan）同一个理由：body-only 已经证明存储
      // 的行就是要写的行（行数 + 尾部 digest + 中部采样 digest 全过），再把
      // messages 交给 repository 只会让 normalizeRecord 在主线程重编码每条消息，
      // 而且因为 record.messages 存在，messagesMode 会被判成 replace，把全部行
      // 删了重写——计划明明说「不用写」，实现却做了最重的那种写（decisions §41）。
      record: plan.mode === 'body-only' ? withoutMessages(record) : record,
      expectedRevision: entry.expectedRevision ?? existing?.revision ?? 0,
      expectedStateVersion: entry.expectedStateVersion,
    }
    if (plan.mode === 'replace' || plan.mode === 'append') {
      upsert.messages = plan.messages
      upsert.messagesMode = plan.mode
    }
    upserts.push(upsert)
  }
  // An idempotent batch (e.g. deleting sessions that are already gone) still
  // succeeds instead of tripping the repository's empty-change guard.
  if (upserts.length === 0 && deletes.length === 0) return { saved: 0, deleted: 0, revisions: [] }
  const result = await heavyOp('applyBatch', { upserts, deletes })
  return { saved: result.saved.length, deleted: result.deleted.filter(Boolean).length, revisions: result.saved.map((record) => ({ sessionId: record.sessionId, revision: record.revision, stateVersion: record.stateVersion })) }
}

export async function exportSessionStateSnapshot() {
  const snapshot = await heavyOp('exportSnapshot')
  const sessions = await Promise.all(snapshot.records.map(async (record) => [record.sessionId, await assembleState(record)]))
  return {
    sessions: Object.fromEntries(sessions),
    sessionsMetadata: Object.fromEntries(snapshot.records.map((record) => [record.sessionId, record.metadata])),
    count: snapshot.count,
    digest: snapshot.digest,
  }
}

export function normalizeSessionSnapshotValues({ sessions, sessionsMetadata }) {
  if (!isPlainObject(sessions) || !isPlainObject(sessionsMetadata)) throw new TypeError('sessions and sessionsMetadata must be objects')
  const records = []
  for (const [sessionId, state] of Object.entries(sessions)) {
    if (!isPlainObject(state)) throw new TypeError(`Invalid session body: ${sessionId}`)
    const metadata = sessionsMetadata[sessionId]
    records.push(synchronize(state, isPlainObject(metadata) ? metadata : deriveMetadata({ ...state, id: sessionId }), sessionId))
  }
  for (const sessionId of Object.keys(sessionsMetadata)) {
    if (!Object.prototype.hasOwnProperty.call(sessions, sessionId)) throw new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
  }
  return records
}

export async function replaceSessionStateSnapshot({ sessions, sessionsMetadata }, { merge = false } = {}) {
  if (!isPlainObject(sessions) || !isPlainObject(sessionsMetadata)) throw new TypeError('sessions and sessionsMetadata must be objects')
  const current = merge ? await exportSessionStateSnapshot() : { sessions: {}, sessionsMetadata: {} }
  const targetSessions = { ...current.sessions, ...sessions }
  const targetMetadata = { ...current.sessionsMetadata, ...sessionsMetadata }
  const records = normalizeSessionSnapshotValues({ sessions: targetSessions, sessionsMetadata: targetMetadata })
  await heavyOp('replaceAll', records)
  return { sessions: records.length, sessionsMetadata: records.length }
}

export async function getSessionStateDiagnostics() {
  const state = readSessionStorageState()
  let integrity
  try {
    // Lightweight (SQL-level) integrity: startup diagnostics on large stores
    // must not re-parse every stored body. The result carries
    // `lightweight: true`; full per-row verification stays on maintenance
    // entry points (backup export/restore, downgrade tooling).
    integrity = await heavyOp('verifyIntegrity', { quickCheck: true })
  } catch (error) {
    integrity = { ok: false, error: error?.message || String(error) }
  }
  return { ...state, authority: 'sqlite', integrity }
}
