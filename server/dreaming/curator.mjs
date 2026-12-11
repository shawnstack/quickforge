import { Agent } from '@earendil-works/pi-agent-core'
import { streamSimpleWithAiHttpLogging } from '../ai-http-logger.mjs'
import { readStore } from '../storage.mjs'
import { serverConvertToLlm, lastAssistantText } from '../message-converters.mjs'
import { logger } from '../utils/logger.mjs'
import {
  MEMORY_NOTE_TOOL_NAMES,
  memoryNoteTools,
  toolListMemoryNotes,
  toolMoveMemoryNote,
  toolReadMemoryNote,
  toolWriteMemoryNote,
} from '../tools/memory-notes.mjs'
import {
  CURATOR_SYSTEM_PROMPT,
  HOUSEKEEPING_SYSTEM_PROMPT,
  buildCuratorUserPrompt,
  buildHousekeepingUserPrompt,
} from './prompt.mjs'

export const CURATOR_MAX_TOOL_CALLS = 60
export const CURATOR_TIMEOUT_MS = 10 * 60 * 1000

const CURATOR_HANDLERS = {
  list_memory_notes: (params, options) => toolListMemoryNotes(params, options),
  // 整理员读经验是为了改写和去重，不是「照着某条经验解决了问题」；计进去会把
  // 每一次整理都算成使用，让设置页上的「用过几次」失去意义。
  read_memory_note: (params, options) => toolReadMemoryNote(params, { ...options, countUsage: false }),
  write_memory_note: (params, options) => toolWriteMemoryNote(params, options),
  move_memory_note: (params, options) => toolMoveMemoryNote(params, options),
}

async function getApiKey(provider) {
  const keys = await readStore('provider-keys')
  return keys?.[provider] || undefined
}

/**
 * Turn the shared definitions into Agent tools.
 *
 * `wrapToolDefinition` would do this too, but it needs a project context and a
 * permission callback, neither of which exists in a background run. Wrapping by
 * hand keeps the curator free of the chat wiring.
 */
function buildCuratorTools(record, toolOptions = {}) {
  return memoryNoteTools.map((definition) => ({
    name: definition.name,
    label: definition.label,
    description: definition.description,
    parameters: definition.parameters,
    execute: async (_toolCallId, params) => {
      const handler = CURATOR_HANDLERS[definition.name]
      const result = await handler(params || {}, toolOptions)
      record.action(definition.name, params || {}, result.details)
      return {
        content: [{ type: 'text', text: result.content }],
        details: result.details,
      }
    },
  }))
}

/**
 * What the run reports afterwards.
 *
 * Kept as "the tool calls that had an effect" rather than "the diff of the
 * folder": the folders are restored from a snapshot if anything goes wrong, so
 * this is for the human reading the run page, not for rollback.
 */
function createRecord() {
  const actions = []
  return {
    actions,
    action(name, params, details) {
      const type = details?.type
      if (type === 'memory_note_written') {
        actions.push({
          kind: 'write',
          scope: details.scope,
          name: details.name,
          title: details.title,
          chars: details.chars,
        })
        return
      }
      if (type === 'memory_note_moved') {
        actions.push({
          kind: details.archived ? 'archive' : 'rename',
          scope: details.scope,
          from: String(params.from ?? ''),
          name: details.name,
        })
      }
    },
  }
}

export function curatorSessionIdFor(runId, sessionId) {
  return `dreaming:${runId}:${sessionId}`
}

export function housekeepingSessionIdFor(runId) {
  return `dreaming:${runId}:housekeeping`
}

/**
 * The curator's only safety gate.
 *
 * Two rules, both enforced here rather than in the prompt: it may use the memory
 * tools and nothing else, and it has a tool-call budget. Exported so the rules can
 * be tested without driving a model: a gate that only works when the model
 * behaves is not a gate.
 */
export function createCuratorToolGuard({ maxToolCalls = CURATOR_MAX_TOOL_CALLS } = {}) {
  const state = { toolCalls: 0, blocked: [] }
  return {
    state,
    beforeToolCall: async (context) => {
      const toolName = context?.toolCall?.name
      if (!MEMORY_NOTE_TOOL_NAMES.includes(toolName)) {
        state.blocked.push({ tool: toolName, reason: 'not_allowed' })
        return { block: true, reason: `The memory curator may only use ${MEMORY_NOTE_TOOL_NAMES.join(', ')}.` }
      }
      state.toolCalls += 1
      if (state.toolCalls > maxToolCalls) {
        state.blocked.push({ tool: toolName, reason: 'over_budget' })
        return { block: true, reason: `Tool-call budget of ${maxToolCalls} exhausted for this session.` }
      }
      return undefined
    },
  }
}

/**
 * Run one curator turn and return what it did.
 *
 * Never throws for "the model misbehaved": the caller processes sessions one at
 * a time precisely so that one bad session is a line in the report instead of a
 * failed night. Real infrastructure errors (no API key, aborted run) are also
 * returned, because the caller decides whether to stop the whole run.
 */
export async function runCuratorTurn({
  runId,
  model,
  session,
  transcript,
  periodFrom,
  periodTo,
  now = periodTo ?? Date.now(),
  contentLanguage = null,
  allowSensitive = true,
  allowWorkingMemoryScope = true,
  dataDir = undefined,
  maxToolCalls = CURATOR_MAX_TOOL_CALLS,
  timeoutMs = CURATOR_TIMEOUT_MS,
} = {}) {
  if (!model) return { ok: false, error: '未配置任何模型' }
  const record = createRecord()
  const startedAt = Date.now()
  const sessionId = curatorSessionIdFor(runId, session.sessionId)
  const guard = createCuratorToolGuard({ maxToolCalls })
  const toolOptions = {
    allowWorkingMemoryScope,
    ...(dataDir ? { dataDir } : {}),
  }

  const agent = new Agent({
    initialState: {
      systemPrompt: CURATOR_SYSTEM_PROMPT,
      model,
      messages: [],
      tools: buildCuratorTools(record, toolOptions),
    },
    streamFn: (streamModel, streamContext, streamOptions) => streamSimpleWithAiHttpLogging(
      streamModel,
      streamContext,
      {
        ...streamOptions,
        metadata: { ...(streamOptions?.metadata || {}), quickforgePurpose: 'dreaming' },
      },
    ),
    getApiKey,
    sessionId,
    convertToLlm: serverConvertToLlm,
    beforeToolCall: guard.beforeToolCall,
  })

  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      agent.abort()
    } catch {
      // Aborting an already-finished run is not an error.
    }
  }, timeoutMs)
  timer.unref?.()

  try {
    await agent.prompt({
      role: 'user',
      content: [{
        type: 'text',
        text: buildCuratorUserPrompt({
          session,
          transcript,
          periodFrom,
          periodTo,
          now,
          contentLanguage,
          allowSensitive,
          allowWorkingMemoryScope,
        }),
      }],
      timestamp: Date.now(),
    })
    const reply = lastAssistantText(agent.state.messages) || ''
    return {
      ok: true,
      sessionId: session.sessionId,
      agentSessionId: sessionId,
      reply: reply.slice(0, 4000),
      toolCalls: guard.state.toolCalls,
      blockedCalls: guard.state.blocked,
      actions: record.actions,
      counts: {
        written: record.actions.filter((action) => action.kind === 'write' && action.scope === 'working').length,
        experiences: record.actions.filter((action) => action.scope === 'experience').length,
        archived: record.actions.filter((action) => action.kind === 'archive').length,
      },
      timedOut,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('Dreaming curator turn failed:', message)
    return {
      ok: false,
      sessionId: session.sessionId,
      agentSessionId: sessionId,
      error: timedOut ? `单会话处理超时（>${Math.round(timeoutMs / 60000)} 分钟）` : message,
      toolCalls: guard.state.toolCalls,
      blockedCalls: guard.state.blocked,
      actions: record.actions,
      timedOut,
      durationMs: Date.now() - startedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Run the dedicated directory-wide housekeeping pass once per Dreaming run,
 * even when no new sessions occurred in the window.
 */
export async function runHousekeepingTurn({
  runId,
  model,
  periodFrom,
  periodTo,
  now = periodTo ?? Date.now(),
  sessionsProcessed = 0,
  contentLanguage = null,
  allowWorkingMemoryScope = true,
  dataDir = undefined,
  maxToolCalls = CURATOR_MAX_TOOL_CALLS,
  timeoutMs = CURATOR_TIMEOUT_MS,
} = {}) {
  if (!model) return { ok: false, error: '未配置任何模型' }
  const record = createRecord()
  const startedAt = Date.now()
  const sessionId = housekeepingSessionIdFor(runId)
  const guard = createCuratorToolGuard({ maxToolCalls })
  const toolOptions = {
    allowWorkingMemoryScope,
    ...(dataDir ? { dataDir } : {}),
  }

  const agent = new Agent({
    initialState: {
      systemPrompt: HOUSEKEEPING_SYSTEM_PROMPT,
      model,
      messages: [],
      tools: buildCuratorTools(record, toolOptions),
    },
    streamFn: (streamModel, streamContext, streamOptions) => streamSimpleWithAiHttpLogging(
      streamModel,
      streamContext,
      {
        ...streamOptions,
        metadata: { ...(streamOptions?.metadata || {}), quickforgePurpose: 'dreaming-housekeeping' },
      },
    ),
    getApiKey,
    sessionId,
    convertToLlm: serverConvertToLlm,
    beforeToolCall: guard.beforeToolCall,
  })

  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      agent.abort()
    } catch {
      void 0
    }
  }, timeoutMs)
  timer.unref?.()

  try {
    await agent.prompt({
      role: 'user',
      content: [{
        type: 'text',
        text: buildHousekeepingUserPrompt({
          periodFrom,
          periodTo,
          now,
          sessionsProcessed,
          contentLanguage,
          allowWorkingMemoryScope,
        }),
      }],
      timestamp: Date.now(),
    })
    const reply = lastAssistantText(agent.state.messages) || ''
    return {
      ok: true,
      sessionId: 'housekeeping',
      agentSessionId: sessionId,
      reply: reply.slice(0, 4000),
      toolCalls: guard.state.toolCalls,
      blockedCalls: guard.state.blocked,
      actions: record.actions,
      counts: {
        written: record.actions.filter((action) => action.kind === 'write' && action.scope === 'working').length,
        experiences: record.actions.filter((action) => action.scope === 'experience').length,
        archived: record.actions.filter((action) => action.kind === 'archive').length,
      },
      timedOut,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('Dreaming housekeeping turn failed:', message)
    return {
      ok: false,
      sessionId: 'housekeeping',
      agentSessionId: sessionId,
      error: timedOut ? `目录巡检超时（>${Math.round(timeoutMs / 60000)} 分钟）` : message,
      toolCalls: guard.state.toolCalls,
      blockedCalls: guard.state.blocked,
      actions: record.actions,
      timedOut,
      durationMs: Date.now() - startedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}
