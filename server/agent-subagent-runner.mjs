import { randomUUID } from 'node:crypto'
import { Agent } from '@earendil-works/pi-agent-core'
import { streamSimpleWithAiHttpLogging } from './ai-http-logger.mjs'
import { composeSubagentSystemPrompt, formatSubagentTask } from './subagents.mjs'
import { logger } from './utils/logger.mjs'
import { messageText, serverConvertToLlm } from './message-converters.mjs'
import { HANDOFF_LIMIT, failureMessage, safeExcerpt, terminalFailure } from './subagent/failure-handoff.mjs'
import { restoreReasoningContentInPayload } from './reasoning-cache.mjs'
import { sessionSkillsContext } from './tool-wiring.mjs'
import { safeReadTools, commandToolPermissionError } from './approval-store.mjs'
import { hasFullAccess, createServerTools, currentSessionTurnId } from './agent-manager.mjs'
import { createApprovalPromise } from './agent-approval-orchestrator.mjs'
import { emitSessionEvent } from './agent-session-events.mjs'
import { releaseBrowserHost } from './browser/index.mjs'
import {
  clampSubagentTimeoutMs,
  resolveEffectiveSubagentTools,
  resolveSubagentProfile,
  resolveSubagentRuntimeConfig,
  resolveWorkflowSubagentDefinition,
} from './subagent/config.mjs'
import {
  buildSubagentAbortedErrorMessage,
  buildSubagentFinalDetails,
  buildSubagentTimeoutErrorMessage,
  buildSubagentTraceDetails,
  buildSubagentWorkReport,
  withSubagentWorkReport,
} from './subagent/progress-report.mjs'
import {
  createGitWorktree,
  generateWorktreeBranchName,
  inspectWorktreeSafety,
  removeGitWorktree,
} from './worktree-service.mjs'
import {
  isSubagentWorktreeIsolationAllowed,
  readWorktreeSettings,
} from './worktree-settings.mjs'
import { createSubagentRemoteWorktree, settleSubagentRemoteWorktree } from './ssh/remote-worktree.mjs'

const SUBAGENT_TRACE_THROTTLE_MS = 150

/**
 * run_subagent 抛错时附带的结构化 details 暂存（toolCallId → { stashedAt, details }）。
 * pi-agent-core 将抛错的 execute 收口为纯文本错误结果（details 为空对象），父 Agent
 * 的 afterToolCall 从这里取回 details 注入 toolResult，使超时错误也携带完整过程
 * （messages/toolCalls/pendingToolCalls 等）持久化并在 Inspector 中可见。正常路径
 * afterToolCall 立即取走并删除；遗留条目仅按 TTL 兜底清理，防异常销毁泄漏。
 */
export async function runSubagent(parentSession, toolCallId, params, parentSignal, onUpdate) {
  const definition = await resolveSubagentProfile(parentSession, params?.subagent)
  if (!definition || !definition.enabledAsSubagent) {
    const error = new Error(`Unknown or disabled subagent: ${typeof params?.subagent === 'string' ? params.subagent : params?.subagent?.name || ''}`)
    error.statusCode = 400
    throw error
  }
  return executeSubagentRun(parentSession, toolCallId, definition, {
    task: params?.task,
    context: params?.context,
    expectedOutput: params?.expectedOutput,
  }, parentSignal, onUpdate, {
    isolation: params?.isolation === 'worktree' ? 'worktree' : undefined,
  })
}

/**
 * run_workflow 的单步 Agent 执行入口：复用 run_subagent 的完整生命周期
 * （工具集、审批、预算、超时、trace、部分成果回传），但按命名 Agent Profile
 * 解析，并允许按步覆盖 label/模型/预算。definition 先浅拷贝再覆盖，避免修改
 * getAgentProfile 返回的共享对象。
 *
 * 步骤失败以异常抛给 workflow runner；runner 捕获后把该 agent() 解析为 null，
 * 由脚本自行决定是否继续。
 */
export async function runWorkflowSubagent(parentSession, toolCallId, params, parentSignal, onUpdate) {
  if (parentSignal?.aborted) {
    const error = new Error(`Subagent ${String(params?.profile || 'general')} aborted with its workflow before start.`)
    error.statusCode = 409
    throw error
  }
  const { definition, schemaHint } = await resolveWorkflowSubagentDefinition(parentSession, params)
  return executeSubagentRun(parentSession, toolCallId, definition, {
    task: params?.prompt,
    context: params?.context,
    expectedOutput: params?.expectedOutput || schemaHint,
  }, parentSignal, onUpdate, {
    stepLabel: params?.label,
    workflowLabel: params?.workflowLabel,
    isolation: params?.isolation === 'worktree' ? 'worktree' : undefined,
    trace: false,
    workReport: false,
  })
}

/** 执行单个 subagent 完整生命周期：工具/模型初始化、实时 trace、审批、超时与中止收口及部分成果回传。 */
async function executeSubagentRun(parentSession, toolCallId, definition, params, parentSignal, onUpdate, options = {}) {
  const task = String(params?.task || '').trim()
  if (!task) {
    const error = new Error('task is required')
    error.statusCode = 400
    throw error
  }
  if (parentSignal?.aborted) {
    const error = new Error(`Subagent ${definition.name} aborted with parent run before start.`)
    error.statusCode = 409
    throw error
  }
  if (!parentSession.projectContext?.workspaceRoot) {
    throw new Error('Subagents require an active workspace.')
  }
  if (!parentSession.model) {
    throw new Error('No active model is configured for the parent session.')
  }

  const timeoutMs = clampSubagentTimeoutMs(definition.maxRuntimeMs)
  const effectiveAllowedTools = await resolveEffectiveSubagentTools(parentSession, definition)
  const subagentSessionId = `${parentSession.sessionId}:subagent:${definition.name}:${randomUUID()}`
  const startedAt = Date.now()
  const lifecycleContext = {
    parentSessionId: parentSession.sessionId,
    subagentSessionId,
    toolCallId,
    subagent: definition.name,
    timeoutMs,
  }
  let toolCalls = 0
  let terminalLifecycleLogged = false
  const logLifecycle = (level, lifecycleEvent, extra = {}) => {
    logger[level](`Subagent lifecycle: ${lifecycleEvent}`, {
      lifecycleEvent,
      ...lifecycleContext,
      durationMs: Date.now() - startedAt,
      toolCalls,
      ...extra,
    })
  }
  const logTerminalLifecycle = (level, lifecycleEvent, extra = {}) => {
    if (terminalLifecycleLogged) return
    terminalLifecycleLogged = true
    logLifecycle(level, lifecycleEvent, extra)
  }

  logLifecycle('info', 'started')

  let isolatedWorktree = null
  let isolatedWorktreeSettings = null
  let effectiveProjectContext = parentSession.projectContext
  let worktreeSettlement = null
  const mainRepoRoot = parentSession.projectContext?.mainWorkspaceRoot || parentSession.projectContext?.workspaceRoot

  const settleIsolatedWorktree = async () => {
    if (!isolatedWorktree || worktreeSettlement) return worktreeSettlement
    const wt = isolatedWorktree
    try {
      if (parentSession.projectContext?.isRemote) {
        worktreeSettlement = await settleSubagentRemoteWorktree(parentSession.projectContext, wt)
        return worktreeSettlement
      }
      const safety = await inspectWorktreeSafety(mainRepoRoot, wt.path, wt.baseBranch)
      const shouldClean = isolatedWorktreeSettings?.subagentCleanup !== 'never'
        && safety.exists
        && safety.dirtyCount === 0
        && safety.unmergedCommits === 0
      if (shouldClean) {
        await removeGitWorktree(mainRepoRoot, wt.path, { force: true, deleteBranch: true, baseBranch: wt.baseBranch })
        worktreeSettlement = { path: wt.path, branch: wt.branch, baseBranch: wt.baseBranch, cleaned: true, dirtyCount: 0, unmergedCommits: 0 }
      } else {
        worktreeSettlement = { path: wt.path, branch: wt.branch, baseBranch: wt.baseBranch, cleaned: false, dirtyCount: safety.dirtyCount, unmergedCommits: safety.unmergedCommits }
      }
    } catch (cleanupError) {
      logger.warn('Failed to settle isolated subagent worktree', {
        subagentSessionId,
        worktreePath: wt.path,
        error: cleanupError?.message || cleanupError,
      })
      worktreeSettlement = { path: wt.path, branch: wt.branch, baseBranch: wt.baseBranch, cleaned: false }
    }
    return worktreeSettlement
  }

  try {
    if (options.isolation === 'worktree') {
      isolatedWorktreeSettings = await readWorktreeSettings()
      if (!isSubagentWorktreeIsolationAllowed(isolatedWorktreeSettings)) {
        throw new Error('Git worktree isolation for subagents is disabled in settings.')
      }
      if (parentSession.projectContext?.isRemote) {
        const remoteWt = await createSubagentRemoteWorktree(parentSession.projectContext)
        isolatedWorktree = remoteWt.worktree
        effectiveProjectContext = remoteWt.projectContext
      } else {
        const baseProject = parentSession.projectContext?.project
          ? { ...parentSession.projectContext.project, path: mainRepoRoot }
          : { id: parentSession.projectId || 'subagent', name: 'workspace', path: mainRepoRoot }
        isolatedWorktree = await createGitWorktree(baseProject, {
          branch: generateWorktreeBranchName(isolatedWorktreeSettings.subagentBranchPrefix),
          runBootstrap: true,
          worktreeSettings: isolatedWorktreeSettings,
        })
        effectiveProjectContext = {
          ...parentSession.projectContext,
          workspaceRoot: isolatedWorktree.path,
          mainWorkspaceRoot: mainRepoRoot,
          isWorktree: true,
          worktreePath: isolatedWorktree.path,
          worktreeBranch: isolatedWorktree.branch,
        }
      }
    }

    const {
      model: subagentModel,
      thinkingLevel: subagentThinkingLevel,
      runtimeDetails: subagentRuntimeDetails,
    } = await resolveSubagentRuntimeConfig(parentSession, definition)
    let latestMessages = []
    let partialAssistant = ''
    const partialTools = new Map()
    let exceededBudget = false
    let latestPendingToolCalls = []
    let toolsForClient = []
    let lastTraceAt = 0
    let tracePending = false
    let traceTimer = null

    const tools = await createServerTools(
      parentSession.projectId,
      effectiveProjectContext,
      sessionSkillsContext(parentSession),
      true,
      (toolName) => {
        if (!effectiveAllowedTools.includes(toolName)) return `Subagent ${definition.name} is not allowed to use ${toolName}.`
        return commandToolPermissionError(parentSession, toolName)
      },
      {
        allowedToolNames: effectiveAllowedTools,
        includeSubagentTool: false,
        includeWorkflowTool: false,
        includeAskUserTool: false,
        includeMcpTools: definition.allowMcpTools === true,
        includePluginTools: false,
        includeSkillTools: definition.allowAgentSkills === true,
        sessionId: parentSession.sessionId,
        browserSessionId: `agent-browser:${subagentSessionId}`,
        scope: parentSession.scope,
        getTurnId: () => currentSessionTurnId(parentSession.sessionId),
      },
    )
    toolsForClient = tools.map(({ execute: _execute, prepareArguments: _prepareArguments, ...tool }) => tool)
    if (parentSignal?.aborted) {
      const error = new Error(`Subagent ${definition.name} aborted with parent run before start.`)
      error.statusCode = 409
      throw error
    }

    const buildDetailsInput = () => ({
      definition,
      options,
      subagentSessionId,
      parentSessionId: parentSession.sessionId,
      toolCallId,
      toolCalls,
      effectiveAllowedTools,
      timeoutMs,
      runtimeDetails: subagentRuntimeDetails,
      startedAt,
      latestMessages,
      toolsForClient,
      latestPendingToolCalls,
    })

    const emitSubagentTrace = () => {
      if (traceTimer) {
        clearTimeout(traceTimer)
        traceTimer = null
      }
      tracePending = false
      lastTraceAt = Date.now()
      onUpdate?.({
        content: [],
        details: {
          ...buildSubagentTraceDetails(buildDetailsInput()),
          ...(options.trace === false && partialTools.size ? { partial: [...partialTools.values()] } : {}),
        },
      })
    }

    const emitSubagentTraceThrottled = () => {
      const elapsed = Date.now() - lastTraceAt
      if (elapsed >= SUBAGENT_TRACE_THROTTLE_MS) {
        emitSubagentTrace()
        return
      }
      tracePending = true
      if (traceTimer) return
      traceTimer = setTimeout(() => {
        if (tracePending) emitSubagentTrace()
      }, SUBAGENT_TRACE_THROTTLE_MS - elapsed)
    }

    const buildTerminalSubagentDetails = (extra) => buildSubagentFinalDetails({
      ...buildDetailsInput(),
      includeToolCallId: true,
      extra,
    })

    const systemPrompt = composeSubagentSystemPrompt({
      definition,
      parentSystemPrompt: parentSession.agent.state.systemPrompt,
      projectContext: effectiveProjectContext,
      effectiveAllowedTools,
    })
    const userMessage = {
      role: 'user',
      content: [{ type: 'text', text: formatSubagentTask(params) }],
      timestamp: Date.now(),
    }
    const subagent = new Agent({
      initialState: {
        systemPrompt,
        model: subagentModel,
        thinkingLevel: subagentThinkingLevel,
        messages: [],
        tools,
      },
      streamFn: (streamModel, streamContext, streamOptions) => streamSimpleWithAiHttpLogging(streamModel, streamContext, {
        ...streamOptions,
        onStreamRetry: (info) => emitSessionEvent(parentSession, { type: 'model_stream_retry', ...info }),
        quickforgeInternalLogContext: lifecycleContext,
      }),
      getApiKey: parentSession.getApiKey,
      sessionId: subagentSessionId,
      convertToLlm: serverConvertToLlm,
      onPayload: (payload) => {
        restoreReasoningContentInPayload(payload, subagent.state.messages, subagent.state.model)
      },
      afterToolCall: async ({ result }) => {
        if (result?.isError === true) return { isError: true }
        return undefined
      },
      beforeToolCall: async (context) => {
        const toolName = context.toolCall?.name
        toolCalls += 1
        emitSubagentTrace()
        if (toolCalls > Number(definition.maxToolCalls || 300)) {
          exceededBudget = true
          return { block: true, reason: `Subagent ${definition.name} exceeded its tool-call budget.` }
        }
        if (!effectiveAllowedTools.includes(toolName)) {
          return { block: true, reason: `Subagent ${definition.name} is not allowed to use ${toolName}.` }
        }
        if (toolName === 'run_command' && context.args?.run_in_background === true) {
          return {
            block: true,
            reason: 'run_command with run_in_background is not supported inside a subagent; run it as a foreground command.',
          }
        }
        const commandPermissionError = commandToolPermissionError(parentSession, toolName)
        if (commandPermissionError) return { block: true, reason: commandPermissionError }
        if (toolName === 'activate_skill' || toolName === 'read_skill_resource') return undefined
        if (!hasFullAccess(parentSession)) {
          if (safeReadTools.has(toolName)) return undefined
          return createApprovalPromise(parentSession, context.toolCall?.id, toolName, context.args, {
            type: 'subagent',
            subagent: definition.name,
            label: options.stepLabel ? `${definition.label} · ${options.stepLabel}` : definition.label,
            ...(options.workflowLabel ? { workflowLabel: options.workflowLabel } : {}),
            sessionId: subagentSessionId,
          }, {
            signal: subagent.signal || parentSignal,
          })
        }
        return undefined
      },
    })

    subagent.subscribe((event) => {
      latestMessages = subagent.state.messages.slice()
      latestPendingToolCalls = Array.from(subagent.state.pendingToolCalls || [])
      if (event.type === 'message_update' && event.message?.role === 'assistant') {
        partialAssistant = messageText(event.message) || partialAssistant
      }
      if (event.type === 'message_end' && event.message?.role === 'assistant' && messageText(event.message)) partialAssistant = ''
      if (event.type === 'tool_execution_update' && messageText(event.partialResult)) {
        partialTools.set(event.toolCallId, {
          role: 'toolResult', toolCallId: event.toolCallId, toolName: event.toolName,
          content: event.partialResult.content, partial: true,
        })
      }
      if (event.type === 'message_end' && event.message?.role === 'toolResult' && !event.message.isError && messageText(event.message)) {
        partialTools.delete(event.message.toolCallId)
      }
      if (event.type === 'message_start' || event.type === 'message_update') {
        if (event.message?.role === 'assistant') {
          latestMessages = [...latestMessages, event.message]
        }
      }
      if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end' || event.type === 'message_end') {
        emitSubagentTrace()
      } else {
        emitSubagentTraceThrottled()
      }
    })

    let abortTrigger = null
    const timeout = setTimeout(() => {
      abortTrigger ||= { type: 'timeout', triggeredAt: Date.now() }
      logLifecycle('warn', 'timeout_triggered')
      subagent.abort()
    }, timeoutMs)
    const onParentAbort = () => {
      abortTrigger ||= { type: 'parent_abort', triggeredAt: Date.now() }
      logLifecycle('warn', 'parent_aborted')
      subagent.abort()
    }
    parentSignal?.addEventListener?.('abort', onParentAbort, { once: true })
    if (parentSignal?.aborted) onParentAbort()

    try {
      let promptOutcome = 'resolved'
      try {
        await subagent.prompt(userMessage)
      } catch (error) {
        promptOutcome = 'rejected'
        throw error
      } finally {
        if (abortTrigger) {
          logLifecycle('warn', 'settled_after_abort', {
            abortReason: abortTrigger.type,
            waitAfterAbortMs: Date.now() - abortTrigger.triggeredAt,
            outcome: promptOutcome,
          })
        }
      }
      const failure = terminalFailure(subagent.state, exceededBudget)
      if (abortTrigger || failure) {
        const [failureKind, reason] = failure || ['aborted', 'Stopped.']
        throw Object.assign(new Error(`Subagent ${definition.name} ${failureKind}: ${reason}`), { failureKind })
      }

      const content = messageText(subagent.state.messages.at(-1))
      const workReport = options.workReport === false ? '' : buildSubagentWorkReport({
        name: definition.name,
        messages: subagent.state.messages,
        pendingToolCalls: subagent.state.pendingToolCalls,
        phaseLabel: 'during this run',
        excludeIndex: subagent.state.messages.length - 1,
      })
      const settledWorktree = await settleIsolatedWorktree()
      let finalContent = options.workReport === false ? content : withSubagentWorkReport(content, workReport)
      if (settledWorktree && !settledWorktree.cleaned) {
        finalContent += `\n\n[Isolated Worktree Retained]\n- Branch: ${settledWorktree.branch}\n- Path: ${settledWorktree.path}\n- Uncommitted files: ${settledWorktree.dirtyCount ?? 0}, New commits: ${settledWorktree.unmergedCommits ?? 0}`
      }
      logTerminalLifecycle('info', 'completed')
      return {
        content: finalContent,
        details: {
          ...buildSubagentFinalDetails(buildDetailsInput()),
          ...(settledWorktree ? { worktree: settledWorktree } : {}),
        },
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause))
      const timedOut = abortTrigger?.type === 'timeout'
      const parentAborted = abortTrigger?.type === 'parent_abort'
      const failureKind = timedOut ? 'timeout' : parentAborted ? 'aborted' : error.failureKind || 'failed'
      const partial = [...partialTools.values()]
      if (partialAssistant) partial.push({ role: 'assistant', content: partialAssistant, partial: true })
      const messages = [...latestMessages, ...partial]
      const progress = { toolCalls, messages, pendingToolCalls: latestPendingToolCalls }
      const reason = timedOut ? buildSubagentTimeoutErrorMessage(definition.name, timeoutMs, progress)
        : parentAborted ? buildSubagentAbortedErrorMessage(definition.name, progress) : error.message
      const report = options.workReport === false ? '' : buildSubagentWorkReport({
        name: definition.name, messages, pendingToolCalls: latestPendingToolCalls,
        phaseLabel: timedOut ? 'before timeout' : parentAborted ? 'before abort' : 'before failure',
        includePending: !abortTrigger,
      })
      const worktree = await settleIsolatedWorktree()
      const retained = worktree && !worktree.cleaned ? `\nRetained worktree: ${worktree.branch} at ${worktree.path}` : ''
      error.message = options.workReport === false ? safeExcerpt(reason + retained, HANDOFF_LIMIT) : failureMessage(reason + retained, report, messages)
      error.quickforgeSubagentDetails = buildTerminalSubagentDetails({
        failureKind, ...(timedOut ? { timedOut: true } : {}), ...(failureKind === 'aborted' ? { aborted: true } : {}),
        ...(partial.length ? { partial } : {}), ...(worktree ? { worktree } : {}),
      })
      logTerminalLifecycle('warn', 'failed', {
        outcome: timedOut ? 'timeout' : parentAborted ? 'parent_aborted' : 'error',
        errorName: error.name,
      })
      throw error
    } finally {
      clearTimeout(timeout)
      parentSignal?.removeEventListener?.('abort', onParentAbort)
      await settleIsolatedWorktree()
      await releaseBrowserHost(`agent-browser:${subagentSessionId}`).catch(() => {})
      emitSubagentTrace()
    }
  } catch (error) {
    logTerminalLifecycle('warn', 'failed', {
      outcome: 'error',
      errorName: error instanceof Error ? error.name : typeof error,
    })
    throw error
  }
}
