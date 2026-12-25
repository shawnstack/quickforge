import {
  agentSessions,
  stashSubagentErrorDetails,
} from './agent-session-store.mjs'
import { runSubagent } from './agent-subagent-runner.mjs'
import { runWorkflow } from './agent-workflow-runner.mjs'
import { createAskUserPromise } from './agent-approval-orchestrator.mjs'
import { loadSkillToolContext } from './tools/index.mjs'
import { askUserTool, createSkillTools, globalMemoryTool, memoryNoteTools, workspaceTools } from './tools/definitions.mjs'
import { createMcpToolDefinitions } from './mcp/registry.mjs'
import { createPluginToolDefinitions } from './plugins/registry.mjs'
import { mergeSkills } from './skills.mjs'
import { isGlobalMemoryEnabled } from './global-memory.mjs'
import { isWorkingMemoryEnabled } from './working-memory.mjs'
import { hasExperiences } from './experiences.mjs'
import { MEMORY_READ_TOOL_NAMES } from './agent-profile-schema.mjs'
import { wrapToolDefinition, wrapMcpToolDefinition, wrapPluginToolDefinition, sessionSkillsContext } from './tool-wiring.mjs'
import { createCommandToolPermissions } from './approval-store.mjs'
import { createGoalControlTools, createGoalReportTool, activeGoalStatus } from './goal/engine.mjs'
import { currentSessionTurnId } from './agent-turn-ids.mjs'
import { deliverBackgroundCommandNotification } from './agent-background-commands.mjs'
import { isSessionExternalReadPathAuthorized } from './external-read-paths.mjs'
import { isSubagentWorktreeIsolationAllowed, readWorktreeSettings } from './worktree-settings.mjs'

// ---------------------------------------------------------------------------
// Tool definitions (server-side, no REST roundtrip)
// ---------------------------------------------------------------------------

function wrapSubagentToolDefinition(definition, parentSessionId) {
  return {
    ...definition,
    execute: async (toolCallId, params, signal, onUpdate) => {
      const parentSession = agentSessions.get(parentSessionId)
      if (!parentSession) throw new Error('Parent session is no longer active.')
      try {
        const result = await runSubagent(parentSession, toolCallId, params || {}, signal, onUpdate)
        return {
          content: [{ type: 'text', text: result.content }],
          details: result.details,
        }
      } catch (error) {
        if (error && typeof error === 'object' && error.quickforgeSubagentDetails) {
          stashSubagentErrorDetails(toolCallId, error.quickforgeSubagentDetails)
        }
        throw error
      }
    },
  }
}

export function workflowApprovalArgs(args) {
  const record = args && typeof args === 'object' ? args : {}
  const script = typeof record.script === 'string' ? record.script : ''
  return {
    script,
    ...(record.args !== undefined ? { args: record.args } : {}),
    ...(record.options !== undefined ? { options: record.options } : {}),
  }
}

function wrapWorkflowToolDefinition(definition, parentSessionId) {
  return {
    ...definition,
    execute: async (toolCallId, params, signal, onUpdate) => {
      const parentSession = agentSessions.get(parentSessionId)
      if (!parentSession) throw new Error('Parent session is no longer active.')
      try {
        const result = await runWorkflow(parentSession, toolCallId, params || {}, signal, onUpdate)
        return {
          content: [{ type: 'text', text: result.content }],
          details: result.details,
        }
      } catch (error) {
        if (error && typeof error === 'object' && error.quickforgeWorkflowDetails) {
          stashSubagentErrorDetails(toolCallId, error.quickforgeWorkflowDetails)
        }
        throw error
      }
    },
  }
}

/** Whether a session source has an interactive UI able to render and answer ask_user cards. */
export function supportsInteractiveAsk(source) {
  return source !== 'acp' && source !== 'scheduled'
}

function wrapAskUserToolDefinition(definition, parentSessionId) {
  return {
    ...definition,
    execute: async (toolCallId, params, signal) => {
      const session = agentSessions.get(parentSessionId)
      if (!session) {
        return {
          content: [{ type: 'text', text: 'No active session for ask_user.' }],
          details: { askId: null, skipped: true },
        }
      }
      return createAskUserPromise(session, toolCallId, params || {}, { signal })
    },
  }
}

function subagentToolForSettings(definition, allowWorktreeIsolation) {
  if (allowWorktreeIsolation) return definition
  const properties = definition?.parameters?.properties
  if (!properties || !Object.prototype.hasOwnProperty.call(properties, 'isolation')) return definition
  const { isolation: _removed, ...restProperties } = properties
  return {
    ...definition,
    parameters: {
      ...definition.parameters,
      properties: restProperties,
    },
  }
}

function workflowToolForSettings(definition, allowWorktreeIsolation) {
  if (allowWorktreeIsolation || typeof definition?.description !== 'string') return definition
  return {
    ...definition,
    description: definition.description.replace(
      ', isolation ("worktree" to run in an isolated temporary Git worktree)',
      '',
    ),
  }
}

function wrapWorkspaceToolDefinition(definition, context, toolPermissions, options = {}) {
  const allowWorktreeIsolation = options.allowWorktreeIsolation !== false
  if (definition.name === 'run_subagent') {
    return wrapSubagentToolDefinition(subagentToolForSettings(definition, allowWorktreeIsolation), options.parentSessionId)
  }
  if (definition.name === 'run_workflow') {
    return wrapWorkflowToolDefinition(workflowToolForSettings(definition, allowWorktreeIsolation), options.parentSessionId)
  }
  if (definition.name === 'ask_user') return wrapAskUserToolDefinition(definition, options.parentSessionId)
  return wrapToolDefinition(definition, context, toolPermissions)
}

// 内部共享导出：给 toolContext 装「活」的 turnId 访问器，供测试做行为断言。
// 注意不能用对象展开 `...{ get turnId() {...} }`——展开会立即求值 getter
// 并把结果固化成普通属性，使每会话构建一次的 toolContext 永久停在构建时的
// turnId（主 Agent 路径恒为 null，轮级撤销因此不可见）。
export function attachTurnIdGetter(context, getTurnId) {
  if (!getTurnId) return context
  Object.defineProperty(context, 'turnId', {
    get: () => getTurnId() || null,
    enumerable: true,
    configurable: true,
  })
  return context
}

// 内部共享导出（模块拆分临时暴露给 agent-subagent-runner，工具构建块迁移后收回）
export async function createServerTools(projectId, projectContext, skillsContext, includeWorkspaceTools, toolPermissions, options = {}) {
  const {
    allowedToolNames = null,
    includeSubagentTool = true,
    includeWorkflowTool = true,
    includeAskUserTool = true,
    includeMcpTools = true,
    includePluginTools = true,
    includeSkillTools = true,
    mcpWaitForConnections = true,
    parentSessionId = null,
    sessionId = null,
    scope = 'global',
    getTurnId = null,
  } = options
  const allowedTools = allowedToolNames ? new Set(allowedToolNames) : null
  const isAllowed = (definition) => !allowedTools || allowedTools.has(definition.name)

  const skillToolContext = await loadSkillToolContext({
    globalSkillNames: skillsContext.globalSkillNames,
    projectSkillNames: skillsContext.projectSkillNames,
    workspaceRoot: projectContext?.workspaceRoot,
  })
  const skillTools = includeSkillTools
    ? await createSkillTools({
        globalSkillNames: skillsContext.globalSkillNames,
        projectSkillNames: skillsContext.projectSkillNames,
        workspaceRoot: projectContext?.workspaceRoot,
        resolvedSkills: mergeSkills(skillToolContext.globalSkills, skillToolContext.projectSkills),
      })
    : []
  const workingMemoryEnabled = await isWorkingMemoryEnabled()
  const experiencesAvailable = workingMemoryEnabled ? true : await hasExperiences().catch(() => false)
  const toolContext = {
    ...projectContext,
    ...skillToolContext,
    allowWorkingMemoryScope: workingMemoryEnabled,
    projectName: projectContext?.project?.name || null,
    ...(sessionId ? { sessionId, scope, projectId } : {}),
    ...(sessionId && !projectContext?.isRemote
      ? {
          isAuthorizedExternalReadPath: (realPath) => isSessionExternalReadPathAuthorized(agentSessions.get(sessionId), realPath),
        }
      : {}),
    onBackgroundCommandExit: (notification) => {
      const session = agentSessions.get(notification?.sessionId || sessionId)
      if (!session || notification?.sessionId !== session.sessionId) return
      deliverBackgroundCommandNotification(session, notification)
    },
  }
  attachTurnIdGetter(toolContext, getTurnId)
  const tools = skillTools
    .filter(isAllowed)
    .map((definition) => wrapToolDefinition(definition, toolContext, toolPermissions))

  const isBotProject = projectContext?.project?.kind === 'bot'
  const isBotToolPolicy = isBotProject || String(sessionId || '').startsWith('bot-')
  if (!allowedTools && (isBotProject || await isGlobalMemoryEnabled())) {
    tools.push(wrapToolDefinition(globalMemoryTool, toolContext, toolPermissions))
  }

  if (workingMemoryEnabled) {
    for (const definition of memoryNoteTools) {
      if (isAllowed(definition)) tools.push(wrapToolDefinition(definition, toolContext, toolPermissions))
    }
  } else if (experiencesAvailable) {
    for (const definition of memoryNoteTools) {
      if (MEMORY_READ_TOOL_NAMES.includes(definition.name) && isAllowed(definition)) {
        tools.push(wrapToolDefinition(definition, toolContext, toolPermissions))
      }
    }
  }

  if (includeAskUserTool && parentSessionId) {
    const askDefinition = askUserTool || workspaceTools.find((definition) => definition.name === 'ask_user')
    if (askDefinition && isAllowed(askDefinition)) {
      tools.push(wrapAskUserToolDefinition(askDefinition, parentSessionId))
    }
  }

  if (includeWorkspaceTools && projectContext) {
    const worktreeSettings = await readWorktreeSettings()
    const allowWorktreeIsolation = isSubagentWorktreeIsolationAllowed(worktreeSettings)
    const definitions = workspaceTools.filter((definition) => (
      definition.name !== 'ask_user'
      && (!isBotToolPolicy || definition.name !== 'todo_write')
      && (includeSubagentTool || definition.name !== 'run_subagent')
      && (includeWorkflowTool || definition.name !== 'run_workflow')
    ))
    tools.push(...definitions
      .filter(isAllowed)
      .map((definition) => wrapWorkspaceToolDefinition(definition, toolContext, toolPermissions, {
        parentSessionId,
        allowWorktreeIsolation,
      })))
  }

  if (includeMcpTools) {
    const mcpTools = await createMcpToolDefinitions({ waitForConnections: mcpWaitForConnections })
    tools.push(...mcpTools.filter(isAllowed).map((definition) => wrapMcpToolDefinition(definition, toolPermissions)))
  }

  if (includePluginTools) {
    const pluginTools = await createPluginToolDefinitions(projectContext)
    tools.push(...pluginTools.filter(isAllowed).map((definition) => wrapPluginToolDefinition(definition, toolContext, toolPermissions)))
  }

  return tools
}

/**
 * Mount the goal tools that belong to this session's engine.
 *
 * Always runs against a registered session: the engine is decided from the live
 * goal, so a not-yet-registered resolver used to fall back to `legacy` and leak
 * the v1 `goal_report` tool into restored v2 sessions (where every `goal_report`
 * action is rejected, which made the model's completion report disappear while
 * the round driver kept scheduling rounds).
 */
export function appendGoalTools(session) {
  if (!session || session.projectContext?.project?.kind === 'bot' || String(session.sessionId || '').startsWith('bot-') || (session.source && session.source !== 'scheduled')) return
  const tools = session.agent?.state?.tools
  if (!Array.isArray(tools)) return
  const names = new Set(tools.map((tool) => tool?.name).filter(Boolean))
  const reportTool = activeGoalStatus(session) ? createGoalReportTool(session) : null
  if (reportTool && !names.has(reportTool.name)) {
    tools.push(reportTool)
    names.add(reportTool.name)
  }
  if (!(session.goalEngine === 'v2' || session.goal?.phase)) return
  for (const tool of createGoalControlTools(session)) {
    if (!names.has(tool.name)) {
      tools.push(tool)
      names.add(tool.name)
    }
  }
}

export async function rebuildSessionTools(session) {
  const profileToolNames = Array.isArray(session.agentProfile?.allowedTools) ? session.agentProfile.allowedTools : null
  session.agent.state.tools = await createServerTools(
    session.projectId,
    session.projectContext,
    sessionSkillsContext(session),
    !!session.projectContext,
    createCommandToolPermissions(session),
    session.agentProfile
      ? {
          allowedToolNames: profileToolNames,
          includeSubagentTool: false,
          includeWorkflowTool: false,
          includeAskUserTool: false,
          includeMcpTools: false,
          parentSessionId: session.sessionId,
          sessionId: session.sessionId,
          scope: session.scope,
          getTurnId: () => currentSessionTurnId(session.sessionId),
        }
      : {
          includeAskUserTool: supportsInteractiveAsk(session.source),
          parentSessionId: session.sessionId,
          sessionId: session.sessionId,
          scope: session.scope,
          getTurnId: () => currentSessionTurnId(session.sessionId),
        },
  )
  appendGoalTools(session)
}
