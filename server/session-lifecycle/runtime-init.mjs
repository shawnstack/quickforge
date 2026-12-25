import { EventEmitter } from 'node:events'
import { agentProfileSnapshot } from '../agent-profiles.mjs'
import { modelBindingFromModel, resolveImplicitModelPreference, resolveModelBinding } from '../model-catalog.mjs'
import {
  modelReferenceSnapshot,
  resolveAgentProfileModel,
  resolveAgentProfileThinkingLevel,
} from '../agent-profile-schema.mjs'
import { projectContextFromId, defaultGlobalWorkspaceContext, readProjectConfig } from '../project-config.mjs'
import {
  createGitWorktree,
  assertValidProjectWorktree,
  assertValidRemoteProjectWorktree,
  deriveRemoteWorktreeBackend,
  isManagedWorktreePath,
  sameWorktreePath,
} from '../worktree-service.mjs'
import { createRemoteGitWorktree } from '../ssh/remote-worktree.mjs'
import { getRemoteInstructionsSyncKey } from '../ssh/project-helpers.mjs'
import { sshConnectionManager } from '../ssh/connection-manager.mjs'
import { readWorktreeSettings } from '../worktree-settings.mjs'
import { readStore } from '../storage.mjs'
import { getGlobalMemoryRevision, getWorkspaceMemoryRevision, isGlobalMemoryEnabled } from '../global-memory.mjs'
import { getWorkingMemoryRevision, isWorkingMemoryEnabled } from '../working-memory.mjs'
import { getExperiencesRevision } from '../experiences.mjs'
import { getPluginsRevision } from '../plugins/runtime-state.mjs'
import { getNextIntentsSettingsRevision } from '../next-intents/settings.mjs'
import { buildSystemPrompt } from '../session-utils.mjs'
import { goalViewV2, normalizeGoalV2 } from '../goal/state.mjs'
import { sessionSkillsContext } from '../tool-wiring.mjs'
import { normalizePosixPath } from '../workspace-backend/index.mjs'
import { normalizePersistedExternalReadPaths } from '../external-read-paths.mjs'

export function agentProfileSystemPrompt(agentProfile) {
  return agentProfile?.systemPrompt
    ? `\n\n<agent_profile_instructions>\nAgent Profile: ${agentProfile.label || agentProfile.name}\n${agentProfile.systemPrompt}\n</agent_profile_instructions>`
    : ''
}

function allowsNextIntentsPrompt(agentProfile, source) {
  if (agentProfile) return false
  const normalized = typeof source === 'string' ? source.trim().toLowerCase() : ''
  if (!normalized) return true
  return !(
    normalized.includes('bot')
    || normalized.includes('subagent')
    || normalized.includes('workflow')
    || normalized.includes('scheduled')
    || normalized === 'dreaming'
    || normalized === 'heartbeat'
  )
}

export function applyWorktreeToProjectContext(baseContext, worktree) {
  if (!baseContext || !worktree || worktree.status === 'missing' || !worktree.path) return baseContext
  if (baseContext.isRemote) {
    const mainRoot = normalizePosixPath(baseContext.mainWorkspaceRoot || baseContext.workspaceRoot || '/')
    const nextPath = normalizePosixPath(worktree.path)
    if (nextPath === mainRoot) return baseContext
    return {
      ...baseContext,
      workspaceRoot: nextPath,
      mainWorkspaceRoot: mainRoot,
      isWorktree: true,
      worktreePath: nextPath,
      worktreeBranch: worktree.branch,
      backend: deriveRemoteWorktreeBackend(baseContext, nextPath),
    }
  }
  if (sameWorktreePath(worktree.path, baseContext.workspaceRoot)) return baseContext
  return {
    ...baseContext,
    workspaceRoot: worktree.path,
    mainWorkspaceRoot: baseContext.mainWorkspaceRoot || baseContext.workspaceRoot,
    isWorktree: true,
    worktreePath: worktree.path,
    worktreeBranch: worktree.branch,
  }
}

export async function resolveSessionWorktree(baseContext, rawWorktree) {
  const isRemote = Boolean(baseContext?.isRemote)
  if (!rawWorktree || typeof rawWorktree !== 'object' || (!isRemote && !baseContext?.project?.path)) {
    return { projectContext: baseContext, worktree: null }
  }

  const resolveManaged = async (matched, fallbackManaged) => {
    if (isRemote) return fallbackManaged || matched.managed === true
    const settings = await readWorktreeSettings()
    return fallbackManaged || isManagedWorktreePath(matched.path, settings.rootDir ? [settings.rootDir] : [])
  }

  if (rawWorktree.mode === 'new') {
    const created = isRemote
      ? await createRemoteGitWorktree(baseContext, { branch: rawWorktree.branch, baseBranch: rawWorktree.baseBranch })
      : await createGitWorktree(baseContext.project, {
          branch: rawWorktree.branch,
          baseBranch: rawWorktree.baseBranch,
          copyIgnoredFiles: rawWorktree.copyIgnoredFiles,
          setupCommand: rawWorktree.setupCommand,
        })
    const worktree = { path: created.path, branch: created.branch, baseBranch: created.baseBranch, managed: created.managed, createdAt: created.createdAt, status: 'active' }
    return { projectContext: applyWorktreeToProjectContext(baseContext, worktree), worktree }
  }

  if (rawWorktree.mode === 'attach') {
    const matched = isRemote
      ? await assertValidRemoteProjectWorktree(baseContext, rawWorktree.path)
      : await assertValidProjectWorktree(baseContext.workspaceRoot, rawWorktree.path)
    if (matched.isMain) return { projectContext: baseContext, worktree: null }
    const worktree = {
      path: matched.path,
      branch: matched.branch || rawWorktree.branch,
      baseBranch: typeof rawWorktree.baseBranch === 'string' && rawWorktree.baseBranch.trim() ? rawWorktree.baseBranch.trim() : undefined,
      managed: await resolveManaged(matched, false),
      createdAt: new Date().toISOString(),
      status: 'active',
    }
    return { projectContext: applyWorktreeToProjectContext(baseContext, worktree), worktree }
  }

  if (typeof rawWorktree.path === 'string' && rawWorktree.path.trim()) {
    try {
      const matched = isRemote
        ? await assertValidRemoteProjectWorktree(baseContext, rawWorktree.path, { allowMissing: true })
        : await assertValidProjectWorktree(baseContext.workspaceRoot, rawWorktree.path, { allowMissing: true })
      if (matched.exists && !matched.isMain) {
        const worktree = {
          path: matched.path,
          branch: matched.branch || rawWorktree.branch,
          baseBranch: rawWorktree.baseBranch,
          managed: await resolveManaged(matched, rawWorktree.managed === true),
          createdAt: rawWorktree.createdAt,
          status: 'active',
        }
        return { projectContext: applyWorktreeToProjectContext(baseContext, worktree), worktree }
      }
    } catch {
      void 0
    }
    return {
      projectContext: baseContext,
      worktree: {
        path: rawWorktree.path,
        branch: rawWorktree.branch,
        baseBranch: rawWorktree.baseBranch,
        managed: rawWorktree.managed === true || (!isRemote && isManagedWorktreePath(rawWorktree.path)),
        createdAt: rawWorktree.createdAt,
        status: 'missing',
      },
    }
  }

  return { projectContext: baseContext, worktree: null }
}

export async function resolvedSessionSystemPrompt(
  projectId,
  agentProfile,
  source = null,
  projectContext = null,
  worktree = null,
  options = {},
) {
  const allowNextIntents = allowsNextIntentsPrompt(agentProfile, source)
  const promptOptions = {
    allowNextIntents,
    ...(projectContext?.isRemote ? { projectContext } : {}),
    ...(options?.connectRemoteIfNeeded ? { connectRemoteIfNeeded: true } : {}),
    ...(worktree && worktree.status !== 'missing' && worktree.path
      ? { workspaceRoot: projectContext?.workspaceRoot || worktree.path, worktree }
      : {}),
  }
  return `${await buildSystemPrompt(projectId, promptOptions)}${agentProfileSystemPrompt(agentProfile)}`
}

function skillsSelectionForSession(config, projectId) {
  const project = projectId ? config.projects.find((item) => item.id === projectId) : null
  return {
    globalSkillNames: Array.isArray(config.globalSkills) ? config.globalSkills : [],
    projectSkillNames: Array.isArray(project?.skills) ? project.skills : [],
  }
}

function sameSkillSelection(a, b) {
  const sorted = (names) => (Array.isArray(names) ? [...names].sort() : [])
  const sameList = (left, right) => {
    const a2 = sorted(left)
    const b2 = sorted(right)
    return a2.length === b2.length && a2.every((name, index) => name === b2[index])
  }
  return sameList(a?.globalSkillNames, b?.globalSkillNames)
    && sameList(a?.projectSkillNames, b?.projectSkillNames)
}

/**
 * Re-resolve the session's model binding against the live catalog before a turn executes.
 */
export async function refreshSessionModelBinding(session) {
  if (!session?.model || (!session.modelRef && session.resolvePersistedModel !== true)) return session
  const binding = await resolveModelBinding(
    session.modelRef ? { modelRef: session.modelRef } : { model: session.model },
    {
      context: session.modelAccessContext || {},
      currentModel: session.model,
      allowCurrentHidden: true,
      forExecution: true,
      legacySnapshot: session.model,
    },
  )
  session.model = binding.model
  session.modelRef = binding.modelRef
  session.resolvePersistedModel = true
  session.agent.state.model = binding.model
  return session
}

/** Resolve the right MEMORY.md revision for either a bot workspace or a regular global session. */
async function memoryRevisionForProjectContext(projectContext, memoryEnabled) {
  if (projectContext?.project?.kind === 'bot' && projectContext?.workspaceRoot) {
    return getWorkspaceMemoryRevision(projectContext.workspaceRoot)
  }
  return memoryEnabled ? getGlobalMemoryRevision() : null
}

/**
 * Reconcile model, memory, and skill snapshots against current config at a turn boundary.
 * Returns true when prompt/tools changed and the caller must rebuild session tools.
 */
export async function reconcileSessionRuntimeConfig(session) {
  await refreshSessionModelBinding(session)

  const memoryEnabled = await isGlobalMemoryEnabled()
  const memoryRevision = await memoryRevisionForProjectContext(session.projectContext, memoryEnabled)
  const workingMemoryEnabled = await isWorkingMemoryEnabled()
  const workingMemoryRevision = workingMemoryEnabled ? await getWorkingMemoryRevision() : null
  const experiencesRevision = await getExperiencesRevision().catch(() => null)
  const pluginsRevision = getPluginsRevision()
  const nextIntentsRevision = getNextIntentsSettingsRevision()
  const skillsSelection = skillsSelectionForSession(await readProjectConfig(), session.projectId)

  let nextRemoteInstructionsKey = session.remoteInstructionsKey ?? null
  let remoteInstructionsChanged = false
  if (session.projectContext?.isRemote && session.managedSystemPrompt !== false) {
    const hostId = session.projectContext.remote?.hostId
    let liveRemoteKey = getRemoteInstructionsSyncKey(session.projectContext)
    if (!liveRemoteKey && hostId) {
      await sshConnectionManager.ensureConnected(hostId).catch(() => {})
      liveRemoteKey = getRemoteInstructionsSyncKey(session.projectContext)
    }
    if (liveRemoteKey && liveRemoteKey !== session.remoteInstructionsKey) {
      nextRemoteInstructionsKey = liveRemoteKey
      remoteInstructionsChanged = true
    }
  }

  const memoryChanged = session.memoryEnabled !== memoryEnabled || session.memoryRevision !== memoryRevision
  const workingMemoryChanged = session.workingMemoryEnabled !== workingMemoryEnabled || session.workingMemoryRevision !== workingMemoryRevision
  const experiencesChanged = session.experiencesRevision !== experiencesRevision
  const pluginsChanged = session.pluginsRevision !== pluginsRevision
  const nextIntentsChanged = session.nextIntentsRevision !== nextIntentsRevision
  const skillsChanged = !sameSkillSelection(sessionSkillsContext(session), skillsSelection)
  const configChanged = memoryChanged || workingMemoryChanged || experiencesChanged || pluginsChanged || nextIntentsChanged || skillsChanged
  if (!configChanged && !remoteInstructionsChanged) return false

  session.memoryEnabled = memoryEnabled
  session.memoryRevision = memoryRevision
  session.workingMemoryEnabled = workingMemoryEnabled
  session.workingMemoryRevision = workingMemoryRevision
  session.experiencesRevision = experiencesRevision
  session.pluginsRevision = pluginsRevision
  session.nextIntentsRevision = nextIntentsRevision
  session.globalSkillNames = skillsSelection.globalSkillNames
  session.projectSkillNames = skillsSelection.projectSkillNames
  if (remoteInstructionsChanged) {
    session.remoteInstructionsKey = nextRemoteInstructionsKey
  }

  if (session.managedSystemPrompt !== false) {
    session.agent.state.systemPrompt = await resolvedSessionSystemPrompt(
      session.projectId,
      session.agentProfile,
      session.source,
      session.projectContext,
      session.worktree,
      { connectRemoteIfNeeded: remoteInstructionsChanged },
    )
  }
  return configChanged
}

/**
 * Resolve project, skills, prompt, model, thinking level, goal, and memory snapshots for a new agent session.
 */
export async function resolveSessionCreationContext({
  sessionId,
  scope = 'global',
  projectId,
  worktree: rawWorktree = null,
  systemPrompt,
  model,
  modelRef,
  modelAccessContext,
  thinkingLevel,
  agentProfile,
  source = null,
  restoredGoal,
}) {
  const initialGoal = normalizeGoalV2(restoredGoal, { sessionId })
    ? goalViewV2(normalizeGoalV2(restoredGoal, { sessionId }), { activation: 'disarmed', runtime: 'idle' })
    : null

  let projectContext = null
  if (projectId) {
    try {
      projectContext = await projectContextFromId(projectId)
    } catch {
      projectContext = null
    }
  }
  projectContext ??= defaultGlobalWorkspaceContext()

  let resolvedWorktree = null
  if (scope === 'project' && projectId && rawWorktree) {
    const worktreeResolution = await resolveSessionWorktree(projectContext, rawWorktree)
    projectContext = worktreeResolution.projectContext
    resolvedWorktree = worktreeResolution.worktree
  }

  const projectConfig = await readProjectConfig()
  const configuredProject = projectId
    ? projectConfig.projects.find((project) => project.id === projectId)
    : null
  const skillsContext = {
    globalSkillNames: projectConfig.globalSkills,
    projectSkillNames: configuredProject?.skills,
  }
  const resolvedSystemPrompt = systemPrompt ?? await resolvedSessionSystemPrompt(
    projectId,
    agentProfile,
    source,
    projectContext,
    resolvedWorktree,
  )

  let resolvedAgentProfile = agentProfile
  let resolvedModel = model
  let resolvedModelRef = modelRef
  if (!resolvedModel) {
    try {
      const settings = await readStore('settings')
      const raw = settings?.['active-model']
      resolvedModel = await resolveImplicitModelPreference(raw, modelAccessContext || {})
    } catch {
      resolvedModel = model
    }
  }
  if (agentProfile?.model?.mode === 'fixed') {
    const profileBinding = await resolveAgentProfileModel(agentProfile, resolvedModel, readStore, modelAccessContext || {})
    resolvedModel = profileBinding.model
    resolvedModelRef = profileBinding.modelRef || null
    resolvedAgentProfile = {
      ...agentProfile,
      model: modelReferenceSnapshot(agentProfile.model),
    }
  }
  if (resolvedAgentProfile && !resolvedModel) throw new Error('No active model is configured for the agent session.')
  const resolvedBinding = resolvedModel
    ? (resolvedModelRef
        ? { model: resolvedModel, modelRef: resolvedModelRef }
        : model
          ? { model: resolvedModel, modelRef: null }
          : await modelBindingFromModel(resolvedModel))
    : { model: resolvedModel, modelRef: null }
  resolvedModel = resolvedBinding.model
  const resolvedThinkingLevel = agentProfile
    ? resolveAgentProfileThinkingLevel(agentProfile, thinkingLevel, resolvedModel)
    : thinkingLevel

  const initialMemoryEnabled = await isGlobalMemoryEnabled()
  const initialMemoryRevision = await memoryRevisionForProjectContext(projectContext, initialMemoryEnabled)
  const initialWorkingMemoryEnabled = await isWorkingMemoryEnabled()
  const initialWorkingMemoryRevision = initialWorkingMemoryEnabled ? await getWorkingMemoryRevision() : null
  const initialExperiencesRevision = await getExperiencesRevision().catch(() => null)
  const initialPluginsRevision = getPluginsRevision()
  const initialNextIntentsRevision = getNextIntentsSettingsRevision()

  const initialRemoteInstructionsKey = systemPrompt == null
    ? getRemoteInstructionsSyncKey(projectContext)
    : null

  return {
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
  }
}

/**
 * Construct the initial in-memory session record attached to an Agent instance.
 */
export function createSessionRecord({
  sessionId,
  agent,
  projectContext,
  projectId,
  worktree = null,
  initialRemoteInstructionsKey = null,
  source,
  accessMode,
  resolvedYoloMode,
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
  initialExperiencesRevision = null,
  initialPluginsRevision = null,
  initialNextIntentsRevision = null,
  systemPrompt,
  initialGoal,
}) {
  const eventBus = new EventEmitter()
  eventBus.setMaxListeners(100)

  return {
    sessionId,
    agent,
    projectContext,
    projectId,
    worktree: worktree || null,
    remoteInstructionsKey: initialRemoteInstructionsKey || null,
    authorizedExternalReadPaths: normalizePersistedExternalReadPaths(config.authorizedExternalReadPaths),
    source: typeof source === 'string' && source.trim() ? source.trim() : null,
    accessMode,
    yoloMode: resolvedYoloMode,
    model: resolvedModel,
    modelRef: resolvedBinding.modelRef,
    modelAccessContext: modelAccessContext || null,
    resolvePersistedModel: resolvePersistedModel === true || Boolean(resolvedBinding.modelRef),
    thinkingLevel: resolvedThinkingLevel,
    scope,
    title,
    titleSource,
    createdAt,
    lastModified,
    globalSkillNames: skillsContext.globalSkillNames,
    projectSkillNames: skillsContext.projectSkillNames,
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    activeCommandName: null,
    activeCommandPermissions: null,
    activeCommandPrompt: null,
    activeCapabilityPrompt: null,
    activeTransientContextPrompt: null,
    eventBus,
    idleTimer: null,
    persistTimer: null,
    titleGenerationId: 0,
    titleGenerationPromise: null,
    titleGenerationPromiseId: null,
    sessionCreatedEmitted: messages.length > 0,
    toolTimings: new Map(),
    runtimeToolExecutions: new Map(),
    getApiKey,
    contextCompaction,
    agentProfile: resolvedAgentProfile ? agentProfileSnapshot(resolvedAgentProfile) : null,
    idleRetention,
    lastTransformedContextMessages: null,
    autoCompacting: false,
    compactionNotice: null,
    stateVersion: Number.isFinite(stateVersion) ? Math.max(0, stateVersion) : 0,
    persistedStateVersion: Number.isFinite(config.persistedStateVersion) ? Math.max(0, config.persistedStateVersion) : null,
    persistedStorageRevision: Number.isFinite(config.persistedStorageRevision) ? Math.max(0, config.persistedStorageRevision) : null,
    persistedStateJson: typeof config.persistedStateJson === 'string' ? config.persistedStateJson : null,
    persistedMessageStorage: config.persistedMessageStorage === 'split' ? 'split' : null,
    persistedMessageCount: Number.isInteger(config.persistedMessageCount) && config.persistedMessageCount >= 0 ? config.persistedMessageCount : null,
    deliveredMessageCount: Number.isInteger(config.persistedMessageCount) && config.persistedMessageCount >= 0 ? config.persistedMessageCount : 0,
    persistedTailDigest: typeof config.persistedTailDigest === 'string' ? config.persistedTailDigest : null,
    persistConflictCount: 0,
    persistDegraded: null,
    memoryEnabled: initialMemoryEnabled,
    memoryRevision: initialMemoryRevision,
    workingMemoryEnabled: initialWorkingMemoryEnabled,
    workingMemoryRevision: initialWorkingMemoryRevision,
    experiencesRevision: initialExperiencesRevision,
    pluginsRevision: initialPluginsRevision,
    nextIntentsRevision: initialNextIntentsRevision,
    nextIntentsGeneration: 0,
    nextIntentsTimer: null,
    nextIntentsAbortController: null,
    managedSystemPrompt: systemPrompt == null,
    goal: initialGoal,
    goalEvents: Array.isArray(config.goalEvents) ? config.goalEvents : null,
    goalRun: null,
    goalStats: null,
    goalContinuationPending: false,
    goalContinuationAfterTurn: false,
    goalRunSettling: false,
    goalAbortGeneration: 0,
    goalTrustedToolCalls: new Map(),
    sseConnected: false,
    abortPending: false,
    abortEndEmitted: false,
  }
}
