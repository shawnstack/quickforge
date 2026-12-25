import { atomicUpdate, readSessionValue } from '../storage.mjs'
import { readSessionStateRecord, storedMessagesState, sessionMessagesTailDigest } from '../session-state-service.mjs'
import { logger } from '../utils/logger.mjs'
import { goalViewV2, normalizeGoalV2 } from '../goal/state.mjs'
import { normalizeAccessMode } from '../agent-access-mode.mjs'
import { stripStorageOwnedStateFields, canonicalStateJson } from '../agent-persistence.mjs'
import { agentSessions, pendingRestores } from '../agent-session-store.mjs'
import { isBotOwnedSessionId } from '../bots.mjs'
import { normalizePersistedExternalReadPaths } from '../external-read-paths.mjs'

const SLOW_RESTORE_LOG_MS = 1000
const pendingMaterializations = new WeakMap()

function storedMessagesExtendLocalHistory(localMessages, storedMessages) {
  if (!Array.isArray(localMessages) || !Array.isArray(storedMessages) || storedMessages.length <= localMessages.length) return false
  return localMessages.every((message, index) => {
    const local = { ...message }
    const stored = { ...storedMessages[index] }
    delete local.processFinishedAt
    delete stored.processFinishedAt
    return JSON.stringify(local) === JSON.stringify(stored)
  })
}

/**
 * Hydrate any unmaterialized prefix messages from storage before full-history operations run.
 */
export async function ensureFullyMaterialized(session) {
  const localMessages = Array.isArray(session?.agent?.state?.messages) ? session.agent.state.messages : []
  const missingPrefix = session?.unmaterializedPrefixCount
  if (!Number.isInteger(missingPrefix) || missingPrefix <= 0) return localMessages

  const inFlight = pendingMaterializations.get(session)
  if (inFlight) return inFlight

  const materialization = (async () => {
    const stored = await readSessionValue(session.sessionId)
    if (!stored || !Array.isArray(stored.messages)) {
      throw new Error(`Cannot materialize session ${session.sessionId}: stored transcript is unreadable`)
    }
    const current = Array.isArray(session.agent.state.messages) ? session.agent.state.messages : []
    const prefixLength = Math.max(0, stored.messages.length - current.length)
    session.agent.state.messages = prefixLength > 0
      ? [...stored.messages.slice(0, prefixLength), ...current]
      : current
    session.unmaterializedPrefixCount = 0
    return session.agent.state.messages
  })()

  pendingMaterializations.set(session, materialization)
  try {
    return await materialization
  } finally {
    pendingMaterializations.delete(session)
  }
}

function isSplitStorageUnchanged(sessionId, session) {
  if (session.persistedStorageRevision === null
    || session.persistedMessageStorage !== 'split'
    || session.persistedMessageCount === null) {
    return false
  }
  try {
    const record = readSessionStateRecord(sessionId)
    if (!record
      || record.revision !== session.persistedStorageRevision
      || record.state?.messageStorage !== 'split') {
      return false
    }
    const stored = storedMessagesState(sessionId)
    return stored.count === session.persistedMessageCount
      && stored.tailDigest === session.persistedTailDigest
  } catch {
    return false
  }
}

/**
 * Refresh an idle in-memory session when storage has newer state or appended history.
 */
export async function syncSessionFromStorageWith(sessionId, { restoreAgent, resetIdleTimer }) {
  const session = agentSessions.get(sessionId)
  if (!session) return restoreAgent(sessionId)
  if (session.agent.state.isStreaming) return session
  if (isSplitStorageUnchanged(sessionId, session)) return session

  try {
    const stored = await readSessionValue(sessionId)
    if (!stored || !Array.isArray(stored.messages)) return session

    const localMessages = Array.isArray(session.agent.state.messages) ? session.agent.state.messages : []
    const storedStateVersion = Number.isFinite(stored.stateVersion) ? stored.stateVersion : 0
    const localStateVersion = Number.isFinite(session.stateVersion) ? session.stateVersion : 0
    const storedLastModified = Date.parse(stored.lastModified || '')
    const localLastModified = Date.parse(session.lastModified || '')
    const hasNewerVersion = storedStateVersion > localStateVersion
    const storedExtendsLocalHistory = storedMessagesExtendLocalHistory(localMessages, stored.messages)
    const hasMoreMessages = storedExtendsLocalHistory
    const hasNewerActivityAtSameVersion = storedStateVersion === localStateVersion
      && stored.messages.length === localMessages.length
      && Number.isFinite(storedLastModified)
      && (!Number.isFinite(localLastModified) || storedLastModified > localLastModified)

    if (!hasNewerVersion && !hasMoreMessages && !hasNewerActivityAtSameVersion) return session

    session.agent.state.messages = stored.messages
    session.title = stored.title || session.title
    session.titleSource = stored.titleSource || session.titleSource
    session.source = stored.source || session.source
    session.lastModified = stored.lastModified || session.lastModified
    session.status = stored.taskStatus || 'idle'
    session.startedAt = stored.taskStartedAt || null
    session.finishedAt = stored.taskFinishedAt || null
    session.contextCompaction = stored.contextCompaction || null
    session.authorizedExternalReadPaths = normalizePersistedExternalReadPaths([
      ...(Array.isArray(stored.authorizedExternalReadPaths) ? stored.authorizedExternalReadPaths : []),
      ...(Array.isArray(session.authorizedExternalReadPaths) ? session.authorizedExternalReadPaths : []),
    ])
    const normalizedGoal = normalizeGoalV2(stored.goal, { sessionId })
    const storedGoal = normalizedGoal ? goalViewV2(normalizedGoal, { activation: session.goal?.activation || 'disarmed', runtime: session.goal?.runtime || 'idle' }) : null
    if (storedGoal && (!session.goal || storedGoal.revision > session.goal.revision)) {
      session.goal = storedGoal
    }
    session.stateVersion = Math.max(localStateVersion, storedStateVersion)
    session.runtimeToolExecutions?.clear()
    resetIdleTimer(session)
    return session
  } catch (error) {
    logger.warn(`Failed to sync session ${sessionId} from storage:`, error?.message || error, { sessionId })
    return session
  }
}

async function restoreAgentUnlocked(sessionId, createAgent) {
  const startedAt = Date.now()
  try {
    const sessionData = await readSessionValue(sessionId)
    const readMs = Date.now() - startedAt
    if (!sessionData) {
      logger.warn(`Cannot restore session ${sessionId}: no stored data found`, { sessionId })
      return null
    }

    logger.info(`Restoring session ${sessionId} from storage (scope: ${sessionData.scope}, messages: ${sessionData.messages?.length ?? 0})`, { sessionId, scope: sessionData.scope, messageCount: sessionData.messages?.length ?? 0, readMs })

    const record = readSessionStateRecord(sessionId)
    const storedMessages = record?.state?.messageStorage === 'split'
      ? storedMessagesState(sessionId)
      : null
    const recordMs = Date.now() - startedAt - readMs

    const createStartedAt = Date.now()
    const restored = await createAgent(sessionId, {
      scope: sessionData.scope || 'global',
      projectId: sessionData.projectId || null,
      worktree: sessionData.worktree || null,
      executionTarget: sessionData.executionTarget || null,
      source: sessionData.source || null,
      accessMode: normalizeAccessMode(sessionData.accessMode, sessionData.yoloMode),
      yoloMode: sessionData.yoloMode || false,
      model: sessionData.model,
      modelRef: sessionData.modelRef || null,
      resolvePersistedModel: true,
      mcpToolsMode: 'cached',
      thinkingLevel: sessionData.thinkingLevel || 'off',
      messages: sessionData.messages || [],
      title: sessionData.title || 'New chat',
      titleSource: sessionData.titleSource || (sessionData.title && sessionData.title !== 'New chat' ? 'ai' : 'default'),
      createdAt: sessionData.createdAt,
      lastModified: sessionData.lastModified,
      contextCompaction: sessionData.contextCompaction || null,
      idleRetention: isBotOwnedSessionId(sessionId) && sessionData.idleRetention === 'always'
        ? null
        : (sessionData.idleRetention || null),
      stateVersion: sessionData.stateVersion,
      persistedStateVersion: sessionData.stateVersion,
      persistedStorageRevision: record?.revision ?? null,
      persistedStateJson: canonicalStateJson(stripStorageOwnedStateFields(record?.state || {})),
      persistedMessageStorage: record?.state?.messageStorage === 'split' ? 'split' : null,
      persistedMessageCount: storedMessages?.count ?? (Array.isArray(sessionData.messages) ? sessionData.messages.length : 0),
      persistedTailDigest: storedMessages?.tailDigest || sessionMessagesTailDigest(sessionData.messages),
      restoredGoal: sessionData.goal || null,
      authorizedExternalReadPaths: sessionData.authorizedExternalReadPaths,
      goalEvents: Array.isArray(sessionData.goalEvents) ? sessionData.goalEvents : null,
    })
    const createMs = Date.now() - createStartedAt
    const restoreMs = Date.now() - startedAt
    if (restoreMs >= SLOW_RESTORE_LOG_MS) {
      logger.warn(`Slow session restore ${sessionId}: ${restoreMs}ms`, {
        sessionId,
        restoreMs,
        readMs,
        recordMs,
        createMs,
        messageCount: sessionData.messages?.length ?? 0,
      })
    }
    return restored
  } catch (err) {
    logger.error(`Failed to restore agent ${sessionId}:`, err, { sessionId })
    if (err?.statusCode === 503) throw err
    throw Object.assign(new Error('Failed to restore session. Please try again.', { cause: err }), {
      statusCode: 500,
      errorCode: 'SESSION_RESTORE_FAILED',
    })
  }
}

/**
 * Restore an agent session from persisted storage while coalescing concurrent calls.
 */
export function restoreAgentWith(sessionId, createAgent) {
  const existing = agentSessions.get(sessionId)
  if (existing) return existing

  const inFlight = pendingRestores.get(sessionId)
  if (inFlight) return inFlight

  const restorePromise = restoreAgentUnlocked(sessionId, createAgent).finally(() => {
    pendingRestores.delete(sessionId)
  })
  pendingRestores.set(sessionId, restorePromise)
  return restorePromise
}

/**
 * Reset stale `taskStatus: 'running'` entries in persisted session metadata on startup.
 */
export async function resetStaleTaskStatuses() {
  try {
    let changed = false
    await atomicUpdate('sessions-metadata', (metadataStore) => {
      for (const [id, meta] of Object.entries(metadataStore)) {
        if (meta && meta.taskStatus === 'running') {
          metadataStore[id] = { ...meta, taskStatus: 'idle', taskFinishedAt: meta.taskFinishedAt ?? new Date().toISOString() }
          changed = true
        }
      }
      return metadataStore
    })
    if (changed) {
      logger.info('Reset stale task statuses in persisted metadata')
    }
  } catch (err) {
    logger.error('Failed to reset stale task statuses:', err)
  }
}
