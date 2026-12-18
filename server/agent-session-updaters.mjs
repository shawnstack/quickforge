import { agentSessions } from './agent-session-store.mjs'
import { restoreAgent, refreshSessionModelBinding } from './agent-session-lifecycle.mjs'
import { reconcileSessionRuntimeConfig, resolvedSessionSystemPrompt } from './session-lifecycle/runtime-init.mjs'
import { projectContextFromId, defaultGlobalWorkspaceContext } from './project-config.mjs'
import { normalizeExecutionTarget, resolveRemoteWorkspaceContext } from './workspace-backend/index.mjs'
import { getPluginsRevision } from './plugins/runtime-state.mjs'
import { rebuildSessionTools } from './agent-tool-assembly.mjs'
import { persistSession } from './agent-persistence.mjs'
import { emitSessionEvent } from './agent-session-events.mjs'
import {
  AGENT_ACCESS_MODE_DEFAULT,
  AGENT_ACCESS_MODE_FULL_ACCESS,
  normalizeAccessMode,
  yoloModeFromAccessMode,
} from './agent-access-mode.mjs'
import { subscribeMcpToolsetChanged } from './mcp/registry.mjs'
import { getSessionState } from './agent-manager.mjs'
import { findBotBySessionId, isBotOwnedSessionId, patchBotRecord } from './bots.mjs'
import { logger } from './utils/logger.mjs'

async function syncBotRecordFromSession(sessionId, patch) {
  if (!isBotOwnedSessionId(sessionId)) return
  try {
    const bot = await findBotBySessionId(sessionId)
    if (!bot) return
    await patchBotRecord(bot.id, patch)
  } catch (error) {
    logger.warn(`Failed to sync bot record from session ${sessionId}:`, error)
  }
}

const sessionMutationGenerations = new WeakMap()

/**
 * Claim ownership of an in-flight user-triggered session mutation. A persist
 * failure that lands late only rolls memory back while this token is still the
 * newest one, so a newer update of the same session is never clobbered.
 */
function beginSessionMutation(session) {
  const generation = (sessionMutationGenerations.get(session) || 0) + 1
  sessionMutationGenerations.set(session, generation)
  return generation
}

function ownsSessionMutation(session, generation) {
  return sessionMutationGenerations.get(session) === generation
}

function sessionPersistFailedError(message) {
  return Object.assign(new Error(message), {
    statusCode: 503,
    errorCode: 'SESSION_PERSIST_FAILED',
  })
}

export async function updateSessionTitle(sessionId, title) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }
  const normalizedTitle = typeof title === 'string' ? title.trim() : ''
  if (!normalizedTitle) {
    throw Object.assign(new Error('Title must not be empty'), { statusCode: 400 })
  }
  if (normalizedTitle.length > 200) {
    throw Object.assign(new Error('Title is too long'), { statusCode: 400 })
  }

  const previousTitle = session.title
  const previousTitleSource = session.titleSource
  const previousTitleGenerationId = session.titleGenerationId
  session.titleGenerationId += 1
  session.title = normalizedTitle
  session.titleSource = 'manual'
  const persisted = await persistSession(session)
  if (persisted === null) {
    if (session.titleGenerationId === previousTitleGenerationId + 1
      && session.title === normalizedTitle
      && session.titleSource === 'manual') {
      session.titleGenerationId = previousTitleGenerationId
      session.title = previousTitle
      session.titleSource = previousTitleSource
    }
    throw Object.assign(new Error('Failed to persist the session title. Try again.'), {
      statusCode: 503,
      errorCode: 'SESSION_PERSIST_FAILED',
    })
  }
  emitSessionEvent(session, { type: 'title_updated', title: normalizedTitle, titleSource: 'manual' })
  return { sessionId, title: normalizedTitle, titleSource: 'manual' }
}

export async function updateSessionAccessMode(sessionId, accessMode) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }

  const nextAccessMode = normalizeAccessMode(accessMode, session.accessMode)
  if (nextAccessMode === AGENT_ACCESS_MODE_FULL_ACCESS && session.projectContext?.remote?.disallowYolo) {
    throw Object.assign(
      new Error(`Remote SSH host "${session.projectContext.remote.hostName}" disallows full-access mode`),
      { statusCode: 403, errorCode: 'SSH_HOST_DISALLOW_YOLO' },
    )
  }

  const previousAccessMode = session.accessMode
  const previousYoloMode = session.yoloMode
  const mutation = beginSessionMutation(session)
  session.accessMode = nextAccessMode
  session.yoloMode = yoloModeFromAccessMode(session.accessMode)
  await rebuildSessionTools(session)
  const persisted = await persistSession(session)
  if (persisted === null) {
    if (ownsSessionMutation(session, mutation)) {
      session.accessMode = previousAccessMode
      session.yoloMode = previousYoloMode
    }
    throw sessionPersistFailedError('Failed to persist the access mode. Try again.')
  }

  const state = getSessionState(sessionId)
  emitSessionEvent(session, { type: 'state', ...state })
  await syncBotRecordFromSession(sessionId, { accessMode: session.accessMode })

  return { sessionId, accessMode: session.accessMode, yoloMode: session.yoloMode }
}

export async function updateSessionYoloMode(sessionId, yoloMode) {
  return updateSessionAccessMode(sessionId, yoloMode ? AGENT_ACCESS_MODE_FULL_ACCESS : AGENT_ACCESS_MODE_DEFAULT)
}

/** Switch or clear a session's remote SSH execution target and rebuild tools/system prompt. */
export async function updateSessionExecutionTarget(sessionId, rawTarget) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }
  if (session.agent?.state?.isStreaming) {
    throw Object.assign(new Error('Cannot switch execution target while session is running'), { statusCode: 409 })
  }

  const normalized = normalizeExecutionTarget(rawTarget)
  let baseContext = null
  if (session.projectId) {
    baseContext = await projectContextFromId(session.projectId).catch(() => null)
  }
  baseContext ??= defaultGlobalWorkspaceContext()

  const nextContext = normalized
    ? await resolveRemoteWorkspaceContext(baseContext, normalized)
    : baseContext

  const previousProjectContext = session.projectContext
  const previousExecutionTarget = session.executionTarget
  const previousAccessMode = session.accessMode
  const previousYoloMode = session.yoloMode
  const previousSystemPrompt = session.agent.state.systemPrompt
  const mutation = beginSessionMutation(session)
  session.projectContext = nextContext
  session.executionTarget = normalized || nextContext?.executionTarget || null
  if (nextContext?.remote?.disallowYolo && session.accessMode === AGENT_ACCESS_MODE_FULL_ACCESS) {
    session.accessMode = AGENT_ACCESS_MODE_DEFAULT
    session.yoloMode = false
  }
  if (session.managedSystemPrompt !== false) {
    session.agent.state.systemPrompt = await resolvedSessionSystemPrompt(
      session.projectId,
      session.agentProfile,
      session.source,
      session.projectContext,
      session.worktree,
    )
  }
  await rebuildSessionTools(session)
  const persisted = await persistSession(session)
  if (persisted === null) {
    if (ownsSessionMutation(session, mutation)) {
      session.projectContext = previousProjectContext
      session.executionTarget = previousExecutionTarget
      session.accessMode = previousAccessMode
      session.yoloMode = previousYoloMode
      session.agent.state.systemPrompt = previousSystemPrompt
      try {
        await rebuildSessionTools(session)
      } catch (error) {
        logger.warn(`Failed to rebuild session tools after rolling back the execution target for ${sessionId}: ${error?.message || error}`, { sessionId })
      }
    }
    throw sessionPersistFailedError('Failed to persist the execution target. Try again.')
  }

  const state = getSessionState(sessionId)
  emitSessionEvent(session, { type: 'state', ...state })
  return {
    sessionId,
    executionTarget: session.executionTarget,
    remote: session.projectContext?.remote || null,
    accessMode: session.accessMode,
    yoloMode: session.yoloMode,
  }
}

/**
 * Update the model for an existing session.
 * Syncs the model to both the session record (for persistence) and the agent state (for API calls).
 * Does NOT force persistence — normal lifecycle events (message_end, agent_end) will persist
 * the updated model.
 */
export async function updateSessionModel(sessionId, model, modelRef = null) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }
  if (!model) {
    throw Object.assign(new Error('Missing model'), { statusCode: 400 })
  }

  session.model = model
  session.modelRef = modelRef
  session.resolvePersistedModel = true
  session.agent.state.model = model
  await syncBotRecordFromSession(sessionId, { model, modelRef })

  return { sessionId, model, modelRef: modelRef || undefined }
}

/**
 * Update the thinking level for an existing session.
 */
export async function updateSessionThinkingLevel(sessionId, thinkingLevel) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }
  if (!thinkingLevel) {
    throw Object.assign(new Error('Missing thinkingLevel'), { statusCode: 400 })
  }

  session.thinkingLevel = thinkingLevel
  session.agent.state.thinkingLevel = thinkingLevel
  await syncBotRecordFromSession(sessionId, { thinkingLevel })

  return { sessionId, thinkingLevel }
}

export async function refreshAllSessionTools() {
  const result = []
  const currentPluginsRevision = getPluginsRevision()
  for (const [sessionId, session] of agentSessions) {
    try {
      if (
        !session.agent?.state?.isStreaming
        && typeof session.pluginsRevision === 'number'
        && session.pluginsRevision !== currentPluginsRevision
      ) {
        await reconcileSessionRuntimeConfig(session)
      }
      await rebuildSessionTools(session)
      const state = getSessionState(sessionId)
      emitSessionEvent(session, { type: 'state', ...state })
      result.push({ sessionId, ok: true, toolCount: session.agent.state.tools?.length || 0 })
    } catch (error) {
      logger.error(`Failed to refresh tools for session ${sessionId}:`, error, { sessionId })
      result.push({ sessionId, ok: false, error: error?.message || 'Failed to refresh tools' })
    }
  }
  return result
}

subscribeMcpToolsetChanged(() => {
  if (agentSessions.size === 0) return
  refreshAllSessionTools().catch((error) => {
    logger.warn(`Failed to refresh session tools after MCP toolset change: ${error?.message || error}`)
  })
})

/**
 * Refresh the model binding of every active session after model
 * configuration changes (custom providers, maxTokens, ...). Streaming sessions
 * are skipped (runPrompt re-resolves the binding on the next message). Only
 * sessions whose model actually changed get a state event.
 */
export async function refreshAllSessionModels() {
  for (const [sessionId, session] of agentSessions) {
    if (session.agent?.state?.isStreaming) continue
    try {
      const before = JSON.stringify(session.model ?? null)
      await refreshSessionModelBinding(session)
      const after = JSON.stringify(session.model ?? null)
      if (before === after) continue
      const state = getSessionState(sessionId)
      emitSessionEvent(session, { type: 'state', ...state })
    } catch (error) {
      logger.error(`Failed to refresh model for session ${sessionId}:`, error, { sessionId })
    }
  }
}
