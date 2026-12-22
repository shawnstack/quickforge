import { isBotOwnedSessionId } from '../bots.mjs'
import { activeGoalStatus } from '../goal/engine.mjs'
import { agentSessions } from '../agent-session-store.mjs'
import { getActiveGlobalSseClientCount, getSessionContextUsage } from '../agent-session-events.mjs'
import { getCachedNextIntentsSettings, isNextIntentsSettingsCacheLoaded, readNextIntentsSettings } from './settings.mjs'
import { extractNextIntentsFromMessage } from './parser.mjs'
import { buildRuleNextIntents } from './rules.mjs'
import { predictNextIntentsWithSidecar } from './sidecar.mjs'

const MAX_COMBINED_INTENTS = 3
const DEFAULT_SIDECAR_DEBOUNCE_MS = 150
const MAX_SPLIT_PERSIST_MESSAGES = 120

const INTERACTIVE_CARD_RE = /<card\b[\s\S]*?<(?:button|input|choice|checklist|slider|rating|date|time|toggle)\b/i
const AUTOMATED_SOURCES = new Set(['scheduled', 'scheduled-task', 'workflow', 'subagent', 'bot', 'dreaming', 'heartbeat'])

/** Compute a stable signature identifying the tail assistant message of a turn. */
export function computeNextIntentsSignature(messages, assistantIndex) {
  if (!Array.isArray(messages) || assistantIndex < 0 || assistantIndex >= messages.length) return ''
  const msg = messages[assistantIndex]
  const identity = msg?.id || msg?.timestamp || ''
  return `${assistantIndex}:${identity}`
}

/** Check whether a session is non-interactive (bot, subagent, workflow, scheduled task, or active goal run). */
export function shouldSkipNextIntentsForSession(session) {
  if (!session) return true
  if (session.agentProfile) return true
  if (session.activeHeartbeat) return true
  if (session.goalRun) return true
  if (session.projectContext?.project?.kind === 'bot') return true
  if (session.sessionId && isBotOwnedSessionId(session.sessionId)) return true
  const source = typeof session.source === 'string' ? session.source.trim().toLowerCase() : ''
  if (source && (AUTOMATED_SOURCES.has(source) || source.includes('bot') || source.includes('subagent') || source.includes('workflow') || source.includes('scheduled'))) {
    return true
  }
  try {
    if (activeGoalStatus(session)) return true
  } catch {
    return false
  }
  return false
}

/** Collect all messages belonging to the most recent user-to-assistant turn. */
export function sliceLatestTurnMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return []
  let start = messages.length - 1
  while (start > 0) {
    const role = messages[start].role
    if (role === 'user' || role === 'user-with-attachments') break
    start -= 1
  }
  return messages.slice(start)
}

/** Find the index of the latest assistant message within the current turn. */
export function findLastTurnAssistantIndex(messages) {
  if (!Array.isArray(messages)) return -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const role = messages[index]?.role
    if (role === 'user' || role === 'user-with-attachments') return -1
    if (role === 'assistant') return index
  }
  return -1
}

/** Detect whether the current turn already asks the user via ask_user or interactive inline cards. */
export function turnHasBlockingInteraction(turnMessages = []) {
  for (let index = turnMessages.length - 1; index >= 0; index -= 1) {
    const msg = turnMessages[index]
    if (msg?.role !== 'assistant') continue
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block?.type === 'toolCall' && block.name === 'ask_user') {
          return true
        }
        if (block?.type === 'text' && typeof block.text === 'string' && INTERACTIVE_CARD_RE.test(block.text)) {
          return true
        }
      }
    } else if (typeof msg.content === 'string' && INTERACTIVE_CARD_RE.test(msg.content)) {
      return true
    }
  }
  return false
}

/** Merge primary and secondary suggestion lists while deduplicating by normalized label and prompt. */
export function mergeNextIntents(primary = [], secondary = [], maxItems = MAX_COMBINED_INTENTS) {
  const merged = []
  const seen = new Set()
  for (const list of [primary, secondary]) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (!item || typeof item.label !== 'string') continue
      const label = item.label.trim()
      if (!label) continue
      const prompt = typeof item.prompt === 'string' && item.prompt.trim() ? item.prompt.trim() : label
      const key = `${label.toLowerCase()}::${prompt.toLowerCase()}`
      if (seen.has(key) || seen.has(label.toLowerCase())) continue
      seen.add(key)
      seen.add(label.toLowerCase())
      merged.push({
        id: item.id || `intent-${merged.length + 1}`,
        label,
        prompt,
        kind: item.kind === 'action' || item.kind === 'command' ? item.kind : 'followup',
        source: item.source === 'rule' ? 'rule' : 'model',
      })
      if (merged.length >= maxItems) return merged
    }
  }
  return merged
}

/** Cancel any pending debounced or in-flight sidecar prediction for the session. */
export function cancelPendingNextIntents(session) {
  if (!session) return
  session.nextIntentsGeneration = (session.nextIntentsGeneration || 0) + 1
  if (session.nextIntentsTimer) {
    clearTimeout(session.nextIntentsTimer)
    session.nextIntentsTimer = null
  }
  if (session.nextIntentsAbortController) {
    try {
      session.nextIntentsAbortController.abort()
    } catch {
      void 0
    }
    session.nextIntentsAbortController = null
  }
}

function attachNextIntentsDetails(messages, assistantIndex, payload) {
  const target = messages[assistantIndex]
  if (!target || target.role !== 'assistant') return
  const nextDetails = {
    ...(target.details && typeof target.details === 'object' ? target.details : {}),
    quickforgeNextIntents: payload,
  }
  messages[assistantIndex] = { ...target, details: nextDetails }
}

/** Pick the single best inline prediction, prioritizing model style-matched output over deterministic rules. */
export function pickInlinePrediction({ modelItems = [], ruleItems = [], mode = 'auto', endStatus = 'idle' } = {}) {
  const chooseFrom = (list) => {
    if (!Array.isArray(list)) return null
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const text = (typeof item.prompt === 'string' && item.prompt.trim() ? item.prompt : item.label || '')
        .replace(/\s+/g, ' ')
        .trim()
      if (text) {
        return { text, source: item.source === 'rule' ? 'rule' : 'model' }
      }
    }
    return null
  }

  if (endStatus !== 'idle' || mode === 'rules') {
    return chooseFrom(ruleItems)
  }
  return chooseFrom(modelItems) || chooseFrom(ruleItems)
}

/**
 * Synchronously strip <next> trailers and compute rule/trailer intents BEFORE emitting agent_end and persisting.
 * Keeping this synchronous preserves strict event ordering and avoids a second DB rewrite.
 */
export function finalizeNextIntentsBeforePersistSync(session, { endStatus = 'idle', settingsOverride = null } = {}) {
  const messages = session?.agent?.state?.messages
  if (!Array.isArray(messages) || messages.length === 0) {
    return { signature: '', items: [], prediction: null, shouldScheduleSidecar: false, settings: null, turnMessages: [], allMessages: [] }
  }

  const assistantIndex = findLastTurnAssistantIndex(messages)
  if (assistantIndex < 0) {
    return { signature: '', items: [], prediction: null, shouldScheduleSidecar: false, settings: null, turnMessages: [], allMessages: [] }
  }

  let trailerItems = []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const msg = messages[index]
    if (msg?.role === 'user' || msg?.role === 'user-with-attachments') break
    if (msg?.role !== 'assistant') continue
    const extracted = extractNextIntentsFromMessage(msg)
    if (extracted.changed) {
      messages[index] = { ...msg, content: extracted.content }
      if (index === assistantIndex && extracted.items.length > 0) {
        trailerItems = extracted.items
      }
    }
  }

  const signature = computeNextIntentsSignature(messages, assistantIndex)
  const settings = settingsOverride || getCachedNextIntentsSettings()

  if (!settings.enabled || shouldSkipNextIntentsForSession(session)) {
    return { signature, items: [], prediction: null, shouldScheduleSidecar: false, settings, turnMessages: [], allMessages: [] }
  }

  const turnMessages = sliceLatestTurnMessages(messages)
  if (endStatus === 'idle' && turnHasBlockingInteraction(turnMessages)) {
    return { signature, items: [], prediction: null, shouldScheduleSidecar: false, settings, turnMessages, allMessages: [] }
  }

  const contextUsage = getSessionContextUsage(session)
  const ruleItems = buildRuleNextIntents({
    turnMessages,
    endStatus,
    contextUsage,
    planMode: Boolean(session.planMode),
  })

  if (endStatus !== 'idle' || settings.mode === 'rules') {
    const items = mergeNextIntents(ruleItems, [], MAX_COMBINED_INTENTS)
    const prediction = pickInlinePrediction({ modelItems: [], ruleItems: items, mode: settings.mode, endStatus })
    if (items.length > 0 || prediction) {
      attachNextIntentsDetails(messages, assistantIndex, {
        version: 1,
        signature,
        mode: settings.mode,
        items,
        prediction,
      })
    }
    return { signature, items, prediction, shouldScheduleSidecar: false, settings, turnMessages, allMessages: [] }
  }

  if (settings.mode === 'auto') {
    const items = mergeNextIntents(ruleItems, trailerItems, MAX_COMBINED_INTENTS)
    const prediction = pickInlinePrediction({ modelItems: trailerItems, ruleItems, mode: 'auto', endStatus })
    if (items.length > 0 || prediction) {
      attachNextIntentsDetails(messages, assistantIndex, {
        version: 1,
        signature,
        mode: 'auto',
        items,
        prediction,
      })
    }
    return { signature, items, prediction, shouldScheduleSidecar: false, settings, turnMessages, allMessages: [] }
  }

  const initialPrediction = pickInlinePrediction({ modelItems: [], ruleItems, mode: 'sidecar', endStatus })
  if (ruleItems.length > 0 || initialPrediction) {
    attachNextIntentsDetails(messages, assistantIndex, {
      version: 1,
      signature,
      mode: 'sidecar',
      items: ruleItems,
      prediction: initialPrediction,
    })
  }

  return {
    signature,
    items: ruleItems,
    prediction: initialPrediction,
    shouldScheduleSidecar: true,
    settings,
    turnMessages,
    allMessages: messages.slice(),
  }
}

/** Async wrapper ensuring the settings cache is hydrated before finalizing turn intents. */
export async function finalizeNextIntentsBeforePersist(session, { endStatus = 'idle', settingsOverride = null } = {}) {
  const settings = settingsOverride || (isNextIntentsSettingsCacheLoaded() ? getCachedNextIntentsSettings() : await readNextIntentsSettings())
  return finalizeNextIntentsBeforePersistSync(session, { endStatus, settingsOverride: settings })
}

function hasLiveClient(session) {
  return Boolean(
    session.sseConnected
    || (session.eventBus?.listenerCount?.('agent_event') > 0)
    || (getActiveGlobalSseClientCount() > 0),
  )
}

/**
 * Schedule an asynchronous debounced sidecar prediction that cancels on new turns
 * and rejects stale responses whose generation or tail signature no longer match.
 */
export function scheduleSidecarNextIntents(session, {
  signature,
  turnMessages,
  allMessages = turnMessages,
  ruleItems = [],
  settings,
  emitSessionEvent,
  scheduleSessionPersist,
  debounceMs = DEFAULT_SIDECAR_DEBOUNCE_MS,
  predictor = predictNextIntentsWithSidecar,
  requireLiveClient = true,
  isSessionActive = (candidate) => agentSessions.get(candidate.sessionId) === candidate,
}) {
  if (!session || !signature || !settings?.enabled || settings.mode !== 'sidecar') return
  if (requireLiveClient && !hasLiveClient(session)) {
    return
  }

  cancelPendingNextIntents(session)
  const generationId = session.nextIntentsGeneration
  const abortController = new AbortController()
  session.nextIntentsAbortController = abortController

  const runPrediction = async () => {
    session.nextIntentsTimer = null
    if (session.nextIntentsGeneration !== generationId || abortController.signal.aborted) return
    if (!isSessionActive(session) || session.agent?.state?.isStreaming) return

    const predicted = await predictor({
      session,
      settings,
      turnMessages,
      allMessages,
      signal: abortController.signal,
    })

    if (session.nextIntentsGeneration !== generationId || abortController.signal.aborted) return
    if (!isSessionActive(session) || session.agent?.state?.isStreaming) return

    const liveMessages = session.agent?.state?.messages
    const liveAssistantIndex = findLastTurnAssistantIndex(liveMessages)
    if (liveAssistantIndex < 0) return
    if (computeNextIntentsSignature(liveMessages, liveAssistantIndex) !== signature) return

    const merged = mergeNextIntents(ruleItems, predicted, MAX_COMBINED_INTENTS)
    const prediction = pickInlinePrediction({ modelItems: predicted, ruleItems, mode: 'sidecar', endStatus: 'idle' })
    if (merged.length === 0 && !prediction) return

    attachNextIntentsDetails(liveMessages, liveAssistantIndex, {
      version: 1,
      signature,
      mode: 'sidecar',
      items: merged,
      prediction,
    })

    emitSessionEvent?.(session, {
      type: 'next_intents_updated',
      sessionId: session.sessionId,
      signature,
      items: merged,
      prediction,
    })

    const isLargeSplitHistory = session.persistedMessageStorage === 'split' && liveMessages.length > MAX_SPLIT_PERSIST_MESSAGES
    if (!isLargeSplitHistory) {
      scheduleSessionPersist?.(session)
    }
  }

  if (debounceMs <= 0) {
    void runPrediction()
    return
  }

  session.nextIntentsTimer = setTimeout(() => {
    void runPrediction()
  }, debounceMs)
}
