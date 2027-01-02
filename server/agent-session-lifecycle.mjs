import { Agent } from '@earendil-works/pi-agent-core'
import { streamSimpleWithAiHttpLogging } from './ai-http-logger.mjs'
import { normalizeCapabilityPolicy } from './agent-profile-schema.mjs'
import { projectContextFromId } from './project-config.mjs'
import { createGitWorktree, sameWorktreePath } from './worktree-service.mjs'
import { readStore } from './storage.mjs'
import { logger } from './utils/logger.mjs'
import { serverConvertToLlm } from './message-converters.mjs'
import { restoreReasoningContentInPayload } from './reasoning-cache.mjs'
import {
  safeReadTools,
  pendingApprovals,
  commandToolPermissionError,
  createCommandToolPermissions,
} from './approval-store.mjs'
import { cancelPendingAsksForSession } from './ask-store.mjs'
import { createApprovalPromise } from './agent-approval-orchestrator.mjs'
import { isMcpToolName, isReadOnlyMcpTool } from './mcp/registry.mjs'
import { isPluginToolName } from './plugins/registry.mjs'
import {
  stopGoalForSession,
} from './goal/engine.mjs'
import {
  normalizeAccessMode,
  yoloModeFromAccessMode,
  hasFullAccess,
} from './agent-access-mode.mjs'
import { emitSessionEvent } from './agent-session-events.mjs'
import {
  persistSession,
  configureTranscriptMaterializer,
} from './agent-persistence.mjs'
import { clearSessionLease } from './agent-session-lease.mjs'
import { withSessionOperation } from './session-operation-lock.mjs'
import { stopBackgroundCommandTasksForSession } from './tools/index.mjs'
import { MEMORY_NOTE_TOOL_NAMES } from './tools/definitions.mjs'
import {
  agentSessions,
  takeStashedSubagentErrorDetails,
} from './agent-session-store.mjs'
import { createServerTools, rebuildSessionTools, appendGoalTools, supportsInteractiveAsk, workflowApprovalArgs } from './agent-tool-assembly.mjs'
import { transformSessionContext } from './agent-context-transform.mjs'
import { resetIdleTimer } from './agent-idle-recycler.mjs'
import { subscribeAgentSessionEvents } from './agent-run-events.mjs'
import { cancelPendingNextIntents } from './next-intents/service.mjs'
import { currentSessionTurnId } from './agent-turn-ids.mjs'
import { releaseBrowserHost } from './browser/index.mjs'
import {
  refreshSessionModelBinding,
  reconcileSessionRuntimeConfig,
  resolveSessionCreationContext,
  createSessionRecord,
  resolvedSessionSystemPrompt,
  applyWorktreeToProjectContext,
} from './session-lifecycle/runtime-init.mjs'
import {
  ensureFullyMaterialized,
  syncSessionFromStorageWith,
  restoreAgentWith,
  resetStaleTaskStatuses,
} from './session-lifecycle/storage-sync.mjs'

export {
  refreshSessionModelBinding,
  ensureFullyMaterialized,
  resetStaleTaskStatuses,
}

configureTranscriptMaterializer(ensureFullyMaterialized)

function runIgnoringError(fn) {
  try {
    return fn()
  } catch {
    return undefined
  }
}

/**
 * Reconcile a live session's model, memory, and skill snapshots at a turn boundary.
 */
export async function refreshSessionRuntime(session) {
  const needsToolRebuild = await reconcileSessionRuntimeConfig(session)
  if (needsToolRebuild) {
    await rebuildSessionTools(session)
  }
}

/**
 * Create or retrieve an Agent for a session.
 */
export async function createAgent(sessionId, config = {}) {
  const existing = agentSessions.get(sessionId)
  if (existing) {
    if (config.idleRetention !== undefined) existing.idleRetention = config.idleRetention
    resetIdleTimer(existing)
    return existing
  }

  const {
    scope = 'global',
    projectId = null,
    worktree: rawWorktree = null,
    source = null,
    accessMode: rawAccessMode,
    yoloMode = false,
    model = null,
    modelRef = null,
    modelAccessContext = null,
    resolvePersistedModel = false,
    thinkingLevel = 'off',
    messages = [],
    systemPrompt = null,
    title = 'New chat',
    titleSource = title === 'New chat' ? 'default' : 'manual',
    createdAt = new Date().toISOString(),
    lastModified = null,
    contextCompaction = null,
    agentProfile = null,
    idleRetention = null,
    stateVersion = 0,
    mcpToolsMode = 'await',
    restoredGoal = null,
  } = config
  const accessMode = normalizeAccessMode(rawAccessMode, yoloMode)
  const resolvedYoloMode = yoloModeFromAccessMode(accessMode)
  const mcpWaitForConnections = mcpToolsMode !== 'cached'

  const {
    initialGoal,
    projectContext,
    resolvedWorktree,
    initialRemoteInstructionsKey,
    skillsContext,
    resolvedSystemPrompt,
    resolvedAgentProfile,
    resolvedModel,
    resolvedBinding,
    resolvedThinkingLevel,
    initialMemoryEnabled,
    initialMemoryRevision,
    initialWorkingMemoryEnabled,
    initialWorkingMemoryRevision,
    initialExperiencesRevision,
    initialPluginsRevision,
    initialNextIntentsRevision,
  } = await resolveSessionCreationContext({
    sessionId,
    scope,
    projectId,
    worktree: rawWorktree,
    systemPrompt,
    model,
    modelRef,
    modelAccessContext,
    thinkingLevel,
    agentProfile,
    source,
    restoredGoal,
  })

  const effectiveAccessMode = projectContext?.remote?.disallowYolo ? 'default' : accessMode
  const effectiveYoloMode = yoloModeFromAccessMode(effectiveAccessMode)

  const profileToolNames = Array.isArray(agentProfile?.allowedTools) ? agentProfile.allowedTools : null
  const tools = await createServerTools(
    projectId,
    projectContext,
    skillsContext,
    !!projectContext,
    (toolName) => {
      if (profileToolNames && !profileToolNames.includes(toolName)) return `Agent profile ${agentProfile.name} is not allowed to use ${toolName}.`
      const session = agentSessions.get(sessionId)
      return session ? createCommandToolPermissions(session)(toolName) : null
    },
    agentProfile
      ? {
          allowedToolNames: profileToolNames,
          includeSubagentTool: false,
          includeWorkflowTool: false,
          includeAskUserTool: false,
          includeMcpTools: false,
          mcpWaitForConnections,
          parentSessionId: sessionId,
          sessionId,
          scope,
          getTurnId: () => currentSessionTurnId(sessionId),
        }
      : {
          includeAskUserTool: supportsInteractiveAsk(source),
          mcpWaitForConnections,
          parentSessionId: sessionId,
          sessionId,
          scope,
          getTurnId: () => currentSessionTurnId(sessionId),
        },
  )

  const getApiKey = async (provider) => {
    try {
      const keys = await readStore('provider-keys')
      return keys?.[provider] || undefined
    } catch {
      return undefined
    }
  }

  let session
  const agent = new Agent({
    initialState: {
      systemPrompt: resolvedSystemPrompt,
      model: resolvedModel,
      thinkingLevel: resolvedThinkingLevel,
      messages,
      tools,
    },
    streamFn: (streamModel, streamContext, streamOptions) => streamSimpleWithAiHttpLogging(streamModel, streamContext, {
      ...streamOptions,
      onStreamRetry: (info) => emitSessionEvent(session, { type: 'model_stream_retry', ...info }),
    }),
    getApiKey,
    sessionId,
    convertToLlm: serverConvertToLlm,
    onPayload: (payload) => {
      restoreReasoningContentInPayload(payload, session?.lastTransformedContextMessages || agent.state.messages, agent.state.model)
    },
    transformContext: (messages, signal) => transformSessionContext(session, messages, signal),
    afterToolCall: async ({ toolCall, isError, result }) => {
      if (result?.isError === true) return { isError: true }
      if (!isError || (toolCall?.name !== 'run_subagent' && toolCall?.name !== 'run_workflow')) return undefined
      const details = takeStashedSubagentErrorDetails(toolCall?.id)
      return details ? { details } : undefined
    },
    beforeToolCall: async (context) => {
      const toolName = context.toolCall?.name
      const toolCallId = context.toolCall?.id
      const currentSession = agentSessions.get(sessionId)
      const isBotSession = currentSession?.projectContext?.project?.kind === 'bot' || String(currentSession?.sessionId || sessionId).startsWith('bot-')
      if (isBotSession && ['todo_write', 'get_goal', 'create_goal', 'update_goal'].includes(toolName)) {
        return { block: true, reason: 'Bot sessions do not use Todo or Goal tools.' }
      }
      const commandPermissionError = commandToolPermissionError(currentSession, toolName)
      if (commandPermissionError) return { block: true, reason: commandPermissionError }
      const isSkillTool = toolName === 'activate_skill' || toolName === 'read_skill_resource'
      if (isSkillTool) return undefined
      if (
        toolName === 'ask_user'
        || toolName === 'todo_write'
        || toolName === 'get_goal'
        || toolName === 'create_goal'
        || toolName === 'update_goal'
      ) return undefined
      if (profileToolNames && !profileToolNames.includes(toolName)) return { block: true, reason: `Agent profile ${agentProfile.name} is not allowed to use ${toolName}.` }
      if (toolName === 'manage_global_memory') return undefined
      if (MEMORY_NOTE_TOOL_NAMES.includes(toolName)) return undefined
      if (toolName === 'run_subagent') {
        const requested = context.args?.subagent
        const policy = requested && typeof requested === 'object' ? normalizeCapabilityPolicy(requested.capabilityPolicy || 'readonly-research', Array.isArray(requested.tools) ? requested.tools : []) : null
        if (policy && ['code-edit', 'docs-edit'].includes(policy) && !hasFullAccess(currentSession)) {
          return { block: true, reason: `Temporary subagent capability policy ${policy} requires full access or approval.` }
        }
        return undefined
      }
      if (toolName === 'run_workflow') {
        if (!hasFullAccess(currentSession)) {
          return createApprovalPromise(currentSession, toolCallId, toolName, workflowApprovalArgs(context.args), {
            type: 'workflow',
            label: 'Workflow',
          })
        }
        return undefined
      }
      if (isMcpToolName(toolName) || isPluginToolName(toolName)) {
        if (!hasFullAccess(currentSession)) {
          if (isMcpToolName(toolName) && isReadOnlyMcpTool(toolName)) return undefined
          return createApprovalPromise(currentSession, toolCallId, toolName, context.args)
        }
        return undefined
      }
      if (!currentSession?.projectContext?.workspaceRoot) {
        return { block: true, reason: 'No active project. Select a project to use tools.' }
      }
      if (currentSession?.worktree?.status === 'missing' && !safeReadTools.has(toolName)) {
        return {
          block: true,
          reason: 'This session\'s Git worktree directory no longer exists on disk. Detach to the main workspace or recreate the worktree before making changes.',
        }
      }
      if (currentSession?.projectContext?.remote?.readOnly && (toolName === 'write_file' || toolName === 'edit_file')) {
        return {
          block: true,
          reason: `Remote SSH host "${currentSession.projectContext.remote.hostName}" is configured as read-only.`,
        }
      }
      if (!hasFullAccess(currentSession)) {
        if (safeReadTools.has(toolName)) return undefined
        return createApprovalPromise(currentSession, toolCallId, toolName, context.args)
      }
      return undefined
    },
  })

  session = createSessionRecord({
    sessionId,
    agent,
    projectContext,
    projectId,
    worktree: resolvedWorktree,
    initialRemoteInstructionsKey,
    source,
    accessMode: effectiveAccessMode,
    resolvedYoloMode: effectiveYoloMode,
    resolvedModel,
    resolvedBinding,
    modelAccessContext,
    resolvePersistedModel,
    resolvedThinkingLevel,
    scope,
    title,
    titleSource,
    createdAt,
    lastModified,
    skillsContext,
    messages,
    getApiKey,
    contextCompaction,
    resolvedAgentProfile,
    idleRetention,
    stateVersion,
    config,
    initialMemoryEnabled,
    initialMemoryRevision,
    initialWorkingMemoryEnabled,
    initialWorkingMemoryRevision,
    initialExperiencesRevision,
    initialPluginsRevision,
    initialNextIntentsRevision,
    systemPrompt,
    initialGoal,
  })

  subscribeAgentSessionEvents(session)

  agentSessions.set(sessionId, session)
  appendGoalTools(session)
  resetIdleTimer(session)

  if (messages.length > 0 && typeof config.persistedStateJson !== 'string') {
    try {
      await persistSession(session)
    } catch (err) {
      logger.error(`Failed to persist seeded session ${sessionId}:`, err, { sessionId })
    }
  }

  logger.info(`Created session ${sessionId} (scope: ${scope}, project: ${projectId || 'none'}, access: ${accessMode})`, { sessionId, scope, projectId: projectId || undefined, accessMode, yoloMode: resolvedYoloMode, idleRetention: idleRetention || undefined })
  return session
}

/**
 * Sync an idle in-memory session with newer persisted storage state.
 */
export async function syncSessionFromStorage(sessionId) {
  return syncSessionFromStorageWith(sessionId, { restoreAgent, resetIdleTimer })
}

/**
 * Destroy an agent session and release timers, tasks, approvals, and leases.
 */
export async function destroyAgent(sessionId) {
  const session = agentSessions.get(sessionId)
  if (!session) return

  logger.info(`Destroying session ${sessionId} (status: ${session.status})`, { sessionId, status: session.status })

  if (session.idleTimer) clearTimeout(session.idleTimer)
  if (session.persistTimer) {
    clearTimeout(session.persistTimer)
    session.persistTimer = null
  }
  session.toolTimings?.clear()
  cancelPendingNextIntents(session)
  stopGoalForSession(session)

  runIgnoringError(() => session.agent.abort())
  stopBackgroundCommandTasksForSession(sessionId)

  for (const [_toolCallId, approval] of pendingApprovals) {
    if (approval.sessionId === sessionId) approval.reject(new Error('Session destroyed'))
  }
  cancelPendingAsksForSession(sessionId, 'aborted')

  await persistSession(session).catch(() => undefined)

  session.eventBus.removeAllListeners()
  await releaseBrowserHost(`agent-browser:${sessionId}`).catch(() => {})
  agentSessions.delete(sessionId)
  clearSessionLease(sessionId, { force: true })
}

/**
 * Restore an agent session from persisted storage, sharing any in-flight restore.
 */
export function restoreAgent(sessionId) {
  return restoreAgentWith(sessionId, createAgent)
}

/**
 * List all active sessions.
 */
export function listSessions() {
  const result = []
  for (const [id, session] of agentSessions) {
    result.push({
      sessionId: id,
      scope: session.scope,
      status: session.status,
      title: session.title,
      source: session.source || undefined,
      idleRetention: session.idleRetention || undefined,
    })
  }
  return result
}

/**
 * Clean up all active agents on shutdown.
 */
export async function shutdown() {
  const ids = [...agentSessions.keys()]
  await Promise.all(ids.map((id) => destroyAgent(id)))
}

/**
 * Mark any live in-memory sessions bound to a removed worktree as missing and
 * notify connected SSE clients so the UI can surface recovery options.
 */
export function markWorktreeSessionsMissing(worktreePath) {
  if (!worktreePath) return 0
  let updated = 0
  for (const session of agentSessions.values()) {
    if (!session?.worktree?.path) continue
    if (!sameWorktreePath(session.worktree.path, worktreePath)) continue
    session.worktree = { ...session.worktree, status: 'missing' }
    emitSessionEvent(session, { type: 'worktree_updated', worktree: session.worktree })
    updated += 1
  }
  return updated
}

/**
 * Detach a session from its (possibly missing) worktree back to the project's
 * main workspace so the user can continue working seamlessly.
 */
export async function detachSessionWorktree(sessionId) {
  return withSessionOperation(sessionId, 'worktree', async () => {
    let session = agentSessions.get(sessionId)
    if (!session) session = await restoreAgent(sessionId)
    if (!session) {
      throw Object.assign(new Error('Session not found'), { statusCode: 404 })
    }
    if (session.agent.state.isStreaming || session.abortPending || session.goalRunSettling) {
      throw Object.assign(new Error('Generation is still running. Stop it or wait until it finishes.'), {
        statusCode: 409,
        errorCode: 'GENERATION_ALREADY_RUNNING',
      })
    }
    if (!session.projectId) {
      throw Object.assign(new Error('Session is not bound to a project'), { statusCode: 400 })
    }

    const baseContext = await projectContextFromId(session.projectId)
    session.worktree = null
    session.projectContext = baseContext
    if (session.managedSystemPrompt !== false) {
      session.agent.state.systemPrompt = await resolvedSessionSystemPrompt(
        session.projectId,
        session.agentProfile,
        session.source,
        session.projectContext,
        null,
      )
    }
    await rebuildSessionTools(session)
    await persistSession(session)
    emitSessionEvent(session, { type: 'worktree_updated', worktree: null })
    return { ok: true, worktree: null }
  })
}

/**
 * Recreate a missing worktree for a session using its original branch/baseBranch.
 */
export async function recreateSessionWorktree(sessionId, options = {}) {
  return withSessionOperation(sessionId, 'worktree', async () => {
    let session = agentSessions.get(sessionId)
    if (!session) session = await restoreAgent(sessionId)
    if (!session) {
      throw Object.assign(new Error('Session not found'), { statusCode: 404 })
    }
    if (session.agent.state.isStreaming || session.abortPending || session.goalRunSettling) {
      throw Object.assign(new Error('Generation is still running. Stop it or wait until it finishes.'), {
        statusCode: 409,
        errorCode: 'GENERATION_ALREADY_RUNNING',
      })
    }
    if (!session.projectId) {
      throw Object.assign(new Error('Session is not bound to a project'), { statusCode: 400 })
    }

    const baseContext = await projectContextFromId(session.projectId)
    const previous = session.worktree
    const created = await createGitWorktree(baseContext.project, {
      branch: typeof options.branch === 'string' && options.branch.trim() ? options.branch.trim() : previous?.branch,
      baseBranch: typeof options.baseBranch === 'string' && options.baseBranch.trim() ? options.baseBranch.trim() : previous?.baseBranch,
    })
    const nextWorktree = {
      path: created.path,
      branch: created.branch,
      baseBranch: created.baseBranch,
      managed: created.managed,
      createdAt: created.createdAt,
      status: 'active',
    }
    session.worktree = nextWorktree
    session.projectContext = applyWorktreeToProjectContext(baseContext, nextWorktree)
    if (session.managedSystemPrompt !== false) {
      session.agent.state.systemPrompt = await resolvedSessionSystemPrompt(
        session.projectId,
        session.agentProfile,
        session.source,
        session.projectContext,
        nextWorktree,
      )
    }
    await rebuildSessionTools(session)
    await persistSession(session)
    emitSessionEvent(session, { type: 'worktree_updated', worktree: nextWorktree })
    return { ok: true, worktree: nextWorktree, bootstrap: created.bootstrap }
  })
}
