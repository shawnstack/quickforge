import { sendJson, readJsonBody } from '../../utils/response.mjs'
import { logger } from '../../utils/logger.mjs'
import { projectMessagesForClient, projectStateForClient, sessionAttachmentUrlFor } from '../../client-attachments.mjs'
import { resolveModelBinding } from '../../model-catalog.mjs'
import {
  createAgent,
  runPrompt,
  abortRun,
  steerAgent,
  followUpAgent,
  getSessionState,
  getSessionStatus,
  getSessionContextBudget,
  destroyAgent,
  restoreAgent,
  ensureFullyMaterialized,
  updateSessionAccessMode,
  updateSessionTitle,
  updateSessionYoloMode,
  updateSessionModel,
  updateSessionThinkingLevel,
  approveToolCall,
  rejectToolCall,
  answerAsk,
  abortToolCall,
  continueSession,
  requestSessionCompaction,
  stripSplitSessionState,
} from '../../agent-manager.mjs'
import { agentSessions } from '../../agent-session-store.mjs'
import { isGoalAction } from '../../goal/engine.mjs'
import { assertSessionWriteAccess, isSelfSessionRequest } from './lease.mjs'
import { withSessionOperation } from '../../session-operation-lock.mjs'
import { readProjectConfig } from '../../project-config.mjs'
import { recordBotManagedProject } from '../../bots.mjs'

const RESTORE_ONLY_AGENT_CONFIG_FIELDS = [
  'restoredGoal',
  'authorizedExternalReadPaths',
  'persistedStateVersion',
  'persistedStorageRevision',
  'persistedStateJson',
  'persistedMessageStorage',
  'persistedMessageCount',
  'persistedTailDigest',
]

function clientAgentConfig(body) {
  const config = { ...(body && typeof body === 'object' ? body : {}) }
  for (const field of RESTORE_ONLY_AGENT_CONFIG_FIELDS) delete config[field]
  return config
}

async function recordBotSpawnProject(req, config) {
  const parentSessionId = req.headers['x-quickforge-agent-session']
  if (typeof parentSessionId !== 'string' || !parentSessionId || config.scope !== 'project' || typeof config.projectId !== 'string' || !config.projectId) return
  const projectConfig = await readProjectConfig()
  const project = projectConfig.projects.find((item) => item.id === config.projectId)
  if (!project || project.kind === 'bot') return
  await recordBotManagedProject(parentSessionId, config.projectId)
}

/** Handle session creation, restoration, queries, settings, prompts, and run controls. */
export async function handleSessionCoreRoute(req, res, url, context, sessionId, subPath, parts) {
  if (req.method === 'POST' && subPath === 'prompt') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = await runPrompt(sessionId, message, body?.selectedCapabilities, body?.command, null, context, body?.contextReferences)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'goal') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const action = body?.action
    if (!isGoalAction(action)) {
      const error = new Error('Invalid goal action. Expected one of: confirm, pause, resume, extend_resume, cancel, revise, accept')
      error.statusCode = 400
      error.errorCode = 'GOAL_ACTION_INVALID'
      throw error
    }
    const session = await restoreAgent(sessionId)
    if (!session) {
      const error = new Error('Session not found')
      error.statusCode = 404
      error.errorCode = 'SESSION_NOT_FOUND'
      throw error
    }
    const { handleGoalAction, isGoalModeAvailable } = await import('../../goal/engine.mjs')
    const requestSource = context && typeof context === 'object' ? context.source ?? null : null
    if (!isGoalModeAvailable(session, requestSource)) {
      const error = new Error('Goal mode is not available for this session.')
      error.statusCode = 409
      error.errorCode = 'GOAL_UNAVAILABLE'
      throw error
    }
    const goal = action === 'extend_resume'
      ? await handleGoalAction(session, action, undefined, requestSource, body)
      : await handleGoalAction(session, action, body?.objective, requestSource)
    sendJson(res, 200, { goal })
    return true
  }

  if (req.method === 'POST' && subPath === 'abort') {
    assertSessionWriteAccess(req, sessionId)
    const result = await abortRun(sessionId)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'restore') {
    const startedAt = performance.now()
    const session = await restoreAgent(sessionId)
    if (!session) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    const state = getSessionState(sessionId)
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    logger.debug(`Restored session ${sessionId} for client`, {
      sessionId,
      messageCount: state.messages?.length ?? 0,
      durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    })
    sendJson(res, 200, projectStateForClient(stripSplitSessionState(state), sessionAttachmentUrlFor(sessionId)))
    return true
  }

  if (req.method === 'GET' && subPath === 'state') {
    let state = getSessionState(sessionId)
    if (!state) {
      await restoreAgent(sessionId)
      state = getSessionState(sessionId)
    }
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, projectStateForClient(stripSplitSessionState(state), sessionAttachmentUrlFor(sessionId)))
    return true
  }

  if (req.method === 'GET' && subPath === 'context-usage') {
    let budget = getSessionContextBudget(sessionId)
    if (!budget) {
      await restoreAgent(sessionId)
      budget = getSessionContextBudget(sessionId)
    }
    if (!budget) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, budget)
    return true
  }

  if (req.method === 'POST' && subPath === 'compact') {
    const body = await readJsonBody(req)
    const result = await requestSessionCompaction(sessionId, {
      reason: body?.reason,
      selfRequest: isSelfSessionRequest(req, sessionId),
      assertWriteAccess: () => assertSessionWriteAccess(req, sessionId),
    })
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'GET' && subPath === 'messages') {
    let state = getSessionState(sessionId)
    if (!state) {
      await restoreAgent(sessionId)
      state = getSessionState(sessionId)
    }
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    const resident = agentSessions.get(sessionId)
    if (resident && Number.isInteger(resident.unmaterializedPrefixCount) && resident.unmaterializedPrefixCount > 0) {
      await ensureFullyMaterialized(resident)
      state = getSessionState(sessionId)
    }
    const messages = Array.isArray(state.messages) ? state.messages : []
    const params = new URLSearchParams(url.search)
    const fromParam = Number(params.get('from') ?? params.get('after'))
    const from = Number.isInteger(fromParam) && fromParam >= 0 ? fromParam : 0
    const limitParam = Number(params.get('limit'))
    const limit = Number.isInteger(limitParam) && limitParam >= 1 ? Math.min(limitParam, 5000) : 5000
    const page = messages.slice(from, from + limit)
    sendJson(res, 200, {
      from,
      after: from,
      count: messages.length,
      total: messages.length,
      logVersion: Number.isInteger(state.logVersion) ? state.logVersion : 0,
      hasMore: from + page.length < messages.length,
      messages: projectMessagesForClient(page, sessionAttachmentUrlFor(sessionId), { sessionId, baseSeq: from }),
    })
    return true
  }

  if (req.method === 'GET' && subPath === 'status') {
    let status = getSessionStatus(sessionId)
    if (!status) {
      await restoreAgent(sessionId)
      status = getSessionStatus(sessionId)
    }
    if (!status) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, status)
    return true
  }

  if (req.method === 'POST' && parts.length === 3) {
    const body = await readJsonBody(req)
    const clientConfig = clientAgentConfig(body)
    let config
    if (clientConfig.modelRef || clientConfig.model) {
      const binding = await resolveModelBinding(clientConfig, { context, legacySnapshot: clientConfig.model })
      config = { ...clientConfig, model: binding.model, modelRef: binding.modelRef, modelAccessContext: context, resolvePersistedModel: true }
    } else {
      config = { ...clientConfig, modelAccessContext: context, resolvePersistedModel: true }
    }
    const session = await createAgent(sessionId, config)
    try {
      await recordBotSpawnProject(req, config)
    } catch (error) {
      logger.warn(`Failed to record Bot managed project for ${sessionId}:`, error)
    }
    sendJson(res, 200, {
      sessionId: session.sessionId,
      status: session.status,
      scope: session.scope,
      title: session.title,
      source: session.source || undefined,
      accessMode: session.accessMode,
      yoloMode: session.yoloMode,
      worktree: session.worktree || null,
      remote: session.projectContext?.remote || null,
    })
    return true
  }

  if (req.method === 'POST' && subPath === 'worktree/detach') {
    assertSessionWriteAccess(req, sessionId)
    const { detachSessionWorktree } = await import('../../agent-session-lifecycle.mjs')
    const result = await detachSessionWorktree(sessionId)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'worktree/recreate') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const { recreateSessionWorktree } = await import('../../agent-session-lifecycle.mjs')
    const result = await recreateSessionWorktree(sessionId, body || {})
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'DELETE' && parts.length === 3) {
    assertSessionWriteAccess(req, sessionId)
    const active = agentSessions.get(sessionId)
    if (active?.agent?.state?.isStreaming || active?.abortPending || active?.goalRunSettling) {
      throw Object.assign(new Error('Generation is still running. Stop it or wait until it finishes.'), {
        statusCode: 409,
        errorCode: 'GENERATION_ALREADY_RUNNING',
      })
    }
    await withSessionOperation(sessionId, 'destroy', () => destroyAgent(sessionId))
    sendJson(res, 200, { ok: true })
    return true
  }

  if (req.method === 'POST' && subPath === 'title') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionTitle(sessionId, body?.title)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'access-mode') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionAccessMode(sessionId, body?.accessMode)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'yolo-mode') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionYoloMode(sessionId, body?.yoloMode === true)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'model') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    let state = getSessionState(sessionId)
    if (!state) {
      const session = await restoreAgent(sessionId)
      if (!session) throw Object.assign(new Error('Session not found'), { statusCode: 404 })
      state = getSessionState(sessionId)
    }
    const currentModel = state?.model
    const binding = await resolveModelBinding(body, {
      context,
      currentModel,
      allowCurrentHidden: true,
      legacySnapshot: body?.model,
    })
    const result = await updateSessionModel(sessionId, binding.model, binding.modelRef)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'thinking-level') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const thinkingLevel = body?.thinkingLevel
    if (!thinkingLevel) {
      const error = new Error('Missing thinkingLevel in request body')
      error.statusCode = 400
      throw error
    }
    const result = await updateSessionThinkingLevel(sessionId, thinkingLevel)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'continue') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await continueSession(sessionId, context, body?.message, { fromSeq: body?.fromSeq })
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'steer') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = steerAgent(sessionId, message, context)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'follow-up') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = followUpAgent(sessionId, message, context)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'approve-tool') {
    const body = await readJsonBody(req)
    const result = approveToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'reject-tool') {
    const body = await readJsonBody(req)
    const result = rejectToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'answer-ask') {
    const body = await readJsonBody(req)
    const result = answerAsk(sessionId, body?.askId, { answers: body?.answers, skipped: body?.skipped === true, remark: body?.remark })
    sendJson(res, 200, result)
    return true
  }

  if (req.method === 'POST' && subPath === 'abort-tool') {
    const body = await readJsonBody(req)
    const result = abortToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return true
  }

  return false
}
