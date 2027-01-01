import { promises as fs } from 'node:fs'
import { Agent } from '@earendil-works/pi-agent-core'
import { agentSessions } from './agent-session-store.mjs'
import { streamSimpleWithAiHttpLogging } from './ai-http-logger.mjs'
import { isBotOwnedSessionId } from './bots.mjs'
import {
  ALLOWED_STOP_REASONS,
  buildReflectionDiagnostics,
  buildReflectionSystemPrompt,
  buildReflectionUserPrompt,
  classifyReflectionError,
  parseReflectionOutput,
  sanitizeReflectionText,
} from './bot-reflection-prompt.mjs'
import { containsSensitiveMemory, writeWorkspaceMemoryFile } from './global-memory.mjs'
import { lastAssistantText, serverConvertToLlm } from './message-converters.mjs'
import { resolveImplicitModelPreference, resolveModelBinding } from './model-catalog.mjs'
import { readSessionStateRecord } from './session-state-service.mjs'
import { readStore } from './storage.mjs'
import { workspaceTools } from './tools/definitions.mjs'
import { toolGrepFiles, toolReadFile } from './tools/file-search.mjs'
import { toolEditFile, toolWriteFile } from './tools/file-write.mjs'
import { toolRunCommand } from './tools/run-command.mjs'
import { createTextDiff } from './utils/text-diff.mjs'
import { logger } from './utils/logger.mjs'
import { assertSafeWorkspacePath, resolveWorkspacePath, toWorkspaceRelative } from './utils/workspace.mjs'

export { buildReflectionSystemPrompt, parseReflectionOutput }

export const REFLECTION_LIGHT_TIMEOUT_MS = 4 * 60 * 1000
export const REFLECTION_DEEP_TIMEOUT_MS = 8 * 60 * 1000
export const REFLECTION_LIGHT_MAX_TOOL_CALLS = 20
export const REFLECTION_DEEP_MAX_TOOL_CALLS = 40
export const REFLECTION_LIGHT_MAX_TOKENS = 2048
export const REFLECTION_DEEP_MAX_TOKENS = 6144
export const REFLECTION_FIRST_EVENT_TIMEOUT_MS = 120 * 1000
export const REFLECTION_IDLE_TIMEOUT_MS = 180 * 1000
export const REFLECTION_MAX_RETRIES = 2

const MAX_MEMORY_BYTES = 16 * 1024
const MAX_COMMAND_TIMEOUT_MS = 120 * 1000
const DEFAULT_COMMAND_TIMEOUT_MS = 60 * 1000
const READ_ONLY_TOOL_NAMES = ['read_file', 'grep_files']
const READ_WRITE_TOOL_NAMES = ['read_file', 'grep_files', 'edit_file', 'write_file', 'run_command']
const WRITE_TOOL_SET = new Set(['edit_file', 'write_file', 'run_command'])

function reflectionError(message, { diagnostics, cause = null } = {}) {
  const error = new Error(message)
  error.reflectionStage = diagnostics?.failureStage || 'analyze'
  error.reflectionReason = diagnostics?.errorCode || 'UNKNOWN_ERROR'
  error.reflectionDiagnostics = diagnostics || null
  if (cause) error.cause = cause
  return error
}

function normalizeLineEndings(text) {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
}

function convertLineEndings(text, ending) {
  const normalized = normalizeLineEndings(text)
  return ending === '\r\n' ? normalized.replaceAll('\n', '\r\n') : normalized
}

async function writeLockedBotMemory(file, nextText, relativePath, oldText = '', existed = true) {
  if (Buffer.byteLength(nextText, 'utf8') > MAX_MEMORY_BYTES) {
    throw Object.assign(new Error('MEMORY.md exceeds the 16 KiB limit; please condense it further.'), { statusCode: 400 })
  }
  if (containsSensitiveMemory(nextText)) {
    throw Object.assign(new Error('Sensitive credentials or secrets cannot be written to MEMORY.md.'), { statusCode: 400 })
  }
  await writeWorkspaceMemoryFile(file, nextText)
  const diff = createTextDiff(oldText, nextText, relativePath, { oldExists: existed })
  return {
    content: `${existed ? 'Wrote' : 'Created'} ${relativePath} (+${diff.addedLines} -${diff.removedLines})`,
    details: { path: relativePath, bytes: Buffer.byteLength(nextText, 'utf8'), created: !existed, diff },
  }
}

async function handleReflectionWriteFile(params, context, runtime) {
  const file = resolveWorkspacePath(params?.path, context)
  await assertSafeWorkspacePath(file, context, { forWrite: true })
  const rel = toWorkspaceRelative(file, context)
  if (rel === 'MEMORY.md') {
    let oldText = ''
    let existed = true
    try {
      oldText = await fs.readFile(file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      existed = false
    }
    return writeLockedBotMemory(file, String(params?.content ?? ''), rel, oldText, existed)
  }
  return toolWriteFile(params, context, runtime)
}

async function handleReflectionEditFile(params, context, runtime) {
  const file = resolveWorkspacePath(params?.path, context)
  await assertSafeWorkspacePath(file, context)
  const rel = toWorkspaceRelative(file, context)
  if (rel === 'MEMORY.md') {
    const text = await fs.readFile(file, 'utf8')
    const ending = text.includes('\r\n') ? '\r\n' : '\n'
    const oldText = convertLineEndings(String(params?.oldText ?? ''), ending)
    const newText = convertLineEndings(String(params?.newText ?? ''), ending)
    if (!oldText) throw Object.assign(new Error('oldText is required'), { statusCode: 400 })
    const first = text.indexOf(oldText)
    if (first === -1 || text.indexOf(oldText, first + oldText.length) !== -1) {
      throw Object.assign(new Error('oldText must match exactly once in MEMORY.md'), { statusCode: 400 })
    }
    const nextText = text.replace(oldText, () => newText)
    return writeLockedBotMemory(file, nextText, rel, text, true)
  }
  return toolEditFile(params, context, runtime)
}

async function handleReflectionRunCommand(params, context, runtime) {
  const requestedTimeout = Number(params?.timeoutMs)
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? Math.min(Math.max(1000, requestedTimeout), MAX_COMMAND_TIMEOUT_MS)
    : DEFAULT_COMMAND_TIMEOUT_MS
  return toolRunCommand({
    ...params,
    run_in_background: false,
    timeoutMs,
    idleTimeoutMs: Math.min(timeoutMs, 60_000),
  }, context, runtime)
}

/**
 * 自省 Subagent 工具门禁：限制允许工具集合、工具调用预算以及中断信号。
 * 导出供单元测试直接验证。
 */
export function createReflectionToolGuard({
  allowWrite = true,
  maxToolCalls = REFLECTION_DEEP_MAX_TOOL_CALLS,
  signal = null,
  onAction = null,
} = {}) {
  const allowed = allowWrite ? READ_WRITE_TOOL_NAMES : READ_ONLY_TOOL_NAMES
  const allowedSet = new Set(allowed)
  const state = { toolCalls: 0, writeCalls: 0, commandCalls: 0, blocked: [] }

  return {
    state,
    allowedTools: allowed,
    beforeToolCall: async (context) => {
      const toolName = context?.toolCall?.name
      if (signal?.aborted) {
        state.blocked.push({ tool: toolName, reason: 'aborted' })
        return { block: true, reason: 'Reflection has been interrupted.' }
      }
      if (!allowedSet.has(toolName)) {
        state.blocked.push({ tool: toolName, reason: 'not_allowed' })
        return { block: true, reason: `This reflection run may only use: ${allowed.join(', ')}.` }
      }
      state.toolCalls += 1
      if (state.toolCalls > maxToolCalls) {
        state.blocked.push({ tool: toolName, reason: 'over_budget' })
        return {
          block: true,
          reason: `Tool-call budget of ${maxToolCalls} exhausted. Stop calling tools and return your final JSON summary now.`,
        }
      }
      if (toolName === 'run_command') state.commandCalls += 1
      if (WRITE_TOOL_SET.has(toolName)) state.writeCalls += 1
      onAction?.({
        toolName,
        isWrite: WRITE_TOOL_SET.has(toolName),
        toolCalls: state.toolCalls,
        writeCalls: state.writeCalls,
      })
      return undefined
    },
  }
}

function buildReflectionTools(bot, { allowWrite, signal, record }) {
  const allowedSet = new Set(allowWrite ? READ_WRITE_TOOL_NAMES : READ_ONLY_TOOL_NAMES)
  const toolContext = {
    workspaceRoot: bot.workspacePath,
    scope: 'project',
    projectId: bot.projectId || `bot-${bot.id}`,
    project: {
      id: bot.projectId || `bot-${bot.id}`,
      name: bot.name || bot.id,
      kind: 'bot',
      path: bot.workspacePath,
    },
    sessionId: null,
  }

  const handlers = {
    read_file: (params, ctx) => toolReadFile(params, ctx),
    grep_files: (params, ctx) => toolGrepFiles(params, ctx),
    write_file: (params, ctx, runtime) => handleReflectionWriteFile(params, ctx, runtime),
    edit_file: (params, ctx, runtime) => handleReflectionEditFile(params, ctx, runtime),
    run_command: (params, ctx, runtime) => handleReflectionRunCommand(params, ctx, runtime),
  }

  return workspaceTools
    .filter((def) => allowedSet.has(def.name))
    .map((def) => ({
      name: def.name,
      label: def.label,
      description: def.name === 'run_command'
        ? 'Run a synchronous shell command inside this bot workspace to inspect directory contents, run syntax checks/tests, or clean up files. Background processes are disabled.'
        : def.description,
      parameters: def.parameters,
      execute: async (toolCallId, params, toolSignal) => {
        const handler = handlers[def.name]
        const effectiveSignal = signal && toolSignal
          ? AbortSignal.any([signal, toolSignal])
          : (signal || toolSignal || null)
        const result = await handler(params || {}, toolContext, {
          signal: effectiveSignal,
          toolCallId,
        })
        record.push({
          tool: def.name,
          path: typeof params?.path === 'string' ? params.path : undefined,
          command: def.name === 'run_command' ? sanitizeReflectionText(params?.command, 160) : undefined,
        })
        return {
          content: [{ type: 'text', text: result.content }],
          details: result.details,
        }
      },
    }))
}

async function reflectionModel(bot, signal) {
  const context = { source: 'bot-reflection', botId: bot.id }
  let session
  if (isBotOwnedSessionId(bot.sessionId)) {
    session = agentSessions.get(bot.sessionId)
    if (!session) {
      try {
        session = readSessionStateRecord(bot.sessionId)?.state
      } catch {
        session = null
      }
    }
  }
  for (const config of [session, bot]) {
    signal?.throwIfAborted?.()
    if (!config?.modelRef && !config?.model) continue
    try {
      const input = config.modelRef ? { modelRef: config.modelRef } : { model: config.model }
      const binding = await resolveModelBinding(input, { context, forExecution: true, legacySnapshot: config.model })
      if (binding?.model) return binding.model
    } catch {
      continue
    }
  }
  signal?.throwIfAborted?.()
  const settings = await readStore('settings')
  return resolveImplicitModelPreference(settings?.['active-model'] ?? null, context)
}

async function getApiKey(provider) {
  const keys = await readStore('provider-keys')
  return keys?.[provider] || undefined
}

function findTerminalAssistantStopReason(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i]
    if (msg?.role !== 'assistant') continue
    return ALLOWED_STOP_REASONS.has(msg.stopReason) ? msg.stopReason : null
  }
  return null
}

/**
 * 启动独立自省 Subagent：允许在 Bot 工作区内自主读/搜/改文件与运行验证命令，
 * 具备工具预算、总超时、首字/空闲超时与重试保护，并返回结构化复盘结果与工具轨迹。
 */
export async function analyzeReflection(bot, source, {
  depth = 'deep',
  mode = bot?.reflection?.mode ?? 'safe',
  signal = null,
  previous = null,
  followUp = null,
  onProgress = null,
  timeoutMs: customTimeoutMs = null,
  maxToolCalls: customMaxToolCalls = null,
} = {}) {
  const startedAt = Date.now()
  if (depth !== 'light' && depth !== 'deep') {
    const diagnostics = buildReflectionDiagnostics({
      failureStage: 'validate',
      errorCode: 'INVALID_DEPTH',
      elapsedMs: Date.now() - startedAt,
    })
    logger.warn('Bot reflection analysis failed', { botId: bot?.id ?? null, ...diagnostics })
    throw reflectionError('无效的自省深度参数。', { diagnostics })
  }
  const allowWrite = mode !== 'review'
  const timeoutMs = Number.isFinite(customTimeoutMs) && customTimeoutMs > 0
    ? customTimeoutMs
    : (depth === 'deep' ? REFLECTION_DEEP_TIMEOUT_MS : REFLECTION_LIGHT_TIMEOUT_MS)
  const maxToolCalls = Number.isFinite(customMaxToolCalls) && customMaxToolCalls > 0
    ? customMaxToolCalls
    : (depth === 'deep' ? REFLECTION_DEEP_MAX_TOOL_CALLS : REFLECTION_LIGHT_MAX_TOOL_CALLS)

  const deadline = startedAt + timeoutMs
  const timeoutController = new AbortController()
  let timedOut = false
  const timeoutTimer = setTimeout(() => {
    timedOut = true
    timeoutController.abort(new DOMException('Reflection subagent timeout', 'TimeoutError'))
  }, timeoutMs)
  timeoutTimer.unref?.()

  const combined = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal
  const actions = []
  let agent = null
  let resolvedModel = null
  const onCombinedAbort = () => {
    try {
      agent?.abort?.()
    } catch {
      // Aborting an already-settled agent is a no-op.
    }
  }
  combined.addEventListener('abort', onCombinedAbort, { once: true })

  try {
    combined.throwIfAborted()
    resolvedModel = await reflectionModel(bot, combined)
    combined.throwIfAborted()
    if (!resolvedModel) {
      throw reflectionError('请先配置可用的自省模型。', {
        diagnostics: buildReflectionDiagnostics({
          failureStage: 'resolve_model',
          errorCode: 'NO_MODEL',
          elapsedMs: Date.now() - startedAt,
          depth,
        }),
      })
    }

    const guard = createReflectionToolGuard({
      allowWrite,
      maxToolCalls,
      signal: combined,
      onAction: (info) => {
        onProgress?.({
          stage: info.isWrite ? 'organize' : 'analyze',
          toolCalls: info.toolCalls,
          writeCalls: info.writeCalls,
          toolName: info.toolName,
        })
      },
    })
    const tools = buildReflectionTools(bot, { allowWrite, signal: combined, record: actions })
    const reasoning = resolvedModel.reasoning === true ? 'low' : undefined
    const desiredMaxTokens = depth === 'deep' ? REFLECTION_DEEP_MAX_TOKENS : REFLECTION_LIGHT_MAX_TOKENS
    const subagentSessionId = `bot-reflection:${bot.id}:${startedAt}`

    agent = new Agent({
      initialState: {
        systemPrompt: buildReflectionSystemPrompt({ depth, allowWrite }),
        model: resolvedModel,
        messages: [],
        tools,
      },
      streamFn: (streamModel, streamContext, streamOptions) => {
        const remainingMs = deadline - Date.now()
        if (remainingMs <= 0) {
          throw new DOMException('Reflection subagent timeout', 'TimeoutError')
        }
        const modelMaxTokens = Number(streamModel?.maxTokens)
        const maxTokens = Number.isFinite(modelMaxTokens) && modelMaxTokens > 0
          ? Math.min(desiredMaxTokens, modelMaxTokens)
          : desiredMaxTokens
        return streamSimpleWithAiHttpLogging(streamModel, streamContext, {
          ...streamOptions,
          ...(reasoning ? { reasoning } : {}),
          maxTokens,
          maxRetries: REFLECTION_MAX_RETRIES,
          firstEventTimeoutMs: Math.min(REFLECTION_FIRST_EVENT_TIMEOUT_MS, remainingMs),
          idleTimeoutMs: Math.min(REFLECTION_IDLE_TIMEOUT_MS, remainingMs),
          totalTimeoutMs: remainingMs,
          signal: streamOptions?.signal
            ? AbortSignal.any([combined, streamOptions.signal])
            : combined,
          metadata: {
            ...(streamOptions?.metadata || {}),
            quickforgePurpose: 'bot-reflection',
          },
        })
      },
      getApiKey,
      sessionId: subagentSessionId,
      convertToLlm: serverConvertToLlm,
      beforeToolCall: guard.beforeToolCall,
    })

    await agent.prompt({
      role: 'user',
      content: [{
        type: 'text',
        text: buildReflectionUserPrompt(bot, source, { previous, followUp, allowWrite }),
      }],
      timestamp: Date.now(),
    })

    if (signal?.aborted) signal.throwIfAborted()

    const replyText = lastAssistantText(agent.state.messages) || ''
    const outputChars = replyText.length
    const terminalStopReason = findTerminalAssistantStopReason(agent.state.messages)

    if (timedOut) {
      if (replyText || actions.length > 0) {
        logger.warn('Bot reflection subagent reached timeout after partial progress', {
          botId: bot.id,
          depth,
          toolCalls: guard.state.toolCalls,
          outputChars,
          stopReason: terminalStopReason,
          elapsedMs: Date.now() - startedAt,
          provider: resolvedModel.provider,
          model: resolvedModel.id,
        })
      } else {
        throw reflectionError('自省代理执行超时，请稍后重试或调整模型配置。', {
          diagnostics: buildReflectionDiagnostics({
            failureStage: 'model_call',
            stopReason: terminalStopReason,
            timeoutType: 'subagent_total',
            errorCode: 'SUBAGENT_TIMEOUT',
            elapsedMs: Date.now() - startedAt,
            depth,
            model: resolvedModel,
          }),
        })
      }
    }

    if ((terminalStopReason === 'error' || terminalStopReason === 'aborted') && !replyText && actions.length === 0) {
      throw reflectionError('自省模型调用失败，请检查模型配置后重试。', {
        diagnostics: buildReflectionDiagnostics({
          failureStage: 'stop_reason',
          stopReason: terminalStopReason,
          timeoutType: terminalStopReason === 'aborted' ? 'abort' : null,
          errorCode: terminalStopReason === 'aborted' ? 'STOP_REASON_ABORTED' : 'STOP_REASON_ERROR',
          elapsedMs: Date.now() - startedAt,
          depth,
          model: resolvedModel,
        }),
      })
    }

    let parsed
    try {
      parsed = parseReflectionOutput(replyText, {
        actions,
        allowWrite,
        memory: source?.memory ?? null,
        logContext: { botId: bot.id, depth, provider: resolvedModel.provider, model: resolvedModel.id },
      })
    } catch (parseError) {
      const baseDiag = parseError?.reflectionDiagnostics || {}
      const isLengthTruncated = terminalStopReason === 'length'
      throw reflectionError(parseError?.message || '自省结果格式不符或包含不安全内容。', {
        diagnostics: buildReflectionDiagnostics({
          failureStage: isLengthTruncated ? 'stop_reason' : (baseDiag.failureStage || 'parse_output'),
          stopReason: terminalStopReason,
          outputChars,
          fieldName: baseDiag.fieldName ?? null,
          errorCode: isLengthTruncated ? 'STOP_REASON_LENGTH' : (baseDiag.errorCode || 'PARSE_OUTPUT_FAILED'),
          elapsedMs: Date.now() - startedAt,
          depth,
          model: resolvedModel,
        }),
        cause: parseError,
      })
    }

    return {
      ...parsed,
      toolCalls: guard.state.toolCalls,
      writeCalls: guard.state.writeCalls,
      actions: actions.slice(0, 80),
      model: `${resolvedModel.provider}/${resolvedModel.id}`,
      durationMs: Date.now() - startedAt,
      timedOut,
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    const elapsedMs = Date.now() - startedAt
    const wrapped = error?.reflectionDiagnostics
      ? reflectionError(error.message, {
        diagnostics: buildReflectionDiagnostics({
          ...error.reflectionDiagnostics,
          elapsedMs,
          depth: error.reflectionDiagnostics.depth ?? depth,
          model: resolvedModel || { provider: error.reflectionDiagnostics.provider, id: error.reflectionDiagnostics.model },
        }),
        cause: error.cause || error,
      })
      : reflectionError(
        timedOut ? '自省代理执行超时，请稍后重试。' : '自省模型调用失败，请检查模型配置后重试。',
        {
          diagnostics: buildReflectionDiagnostics({
            failureStage: 'model_call',
            ...classifyReflectionError(error, { timedOut }),
            elapsedMs,
            depth,
            model: resolvedModel,
          }),
          cause: error,
        },
      )
    logger.warn('Bot reflection analysis failed', { botId: bot?.id ?? null, ...wrapped.reflectionDiagnostics })
    throw wrapped
  } finally {
    clearTimeout(timeoutTimer)
    combined.removeEventListener('abort', onCombinedAbort)
  }
}
