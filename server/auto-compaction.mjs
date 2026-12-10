import { readStore } from './storage.mjs'
import {
  compactConversation,
  compactionMessageDetails,
  extractCompactSummaryText,
  isCompactionNoticeMessage,
  isCompactSummaryMessage,
  saveCompactBackup,
} from './conversation-compaction.mjs'
import { estimateContextUsage, evaluateContextCompactionGate } from './context-usage.mjs'
import { isBotOwnedSessionId } from './bots.mjs'

export const AUTO_COMPACT_SETTINGS_KEY = 'auto-compact-settings'

export const DEFAULT_AUTO_COMPACT_SETTINGS = {
  enabled: true,
  thresholdPercent: 80,
}

export const TURN_SUMMARY_SETTINGS_KEY = 'turn-summary-settings'
export const TURN_SUMMARY_SUGGESTED_MIN = 5
export const TURN_SUMMARY_SUGGESTED_MAX = 100
export const TURN_SUMMARY_FORCE_MAX = 200

export const DEFAULT_TURN_SUMMARY_SETTINGS = {
  enabled: false,
  suggestedTurns: 40,
  forceTurns: 60,
}

/**
 * 压缩历史：每一次压缩一条记录，不设上限。
 *
 * 滚动压缩（rolling compaction）每次只把「上一版摘要 + 上次切点之后的增量」
 * 交给模型，但每次压缩都是一段独立的过程，所以每次压缩都往
 * `contextCompaction.history` 追加一条自带当次摘要与用量的记录，而不是覆盖，
 * 也不按条数丢弃——截断会让第 N 次之后的压缩记录凭空消失。
 *
 * 代价：`body_json` 随压缩次数线性增长（每条记录 ≈ 一份当次摘要）。摘要消息
 * 本身也在 `messages` 里，因此这里不再额外做去重或截断。
 */

function clampNumber(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

export function normalizeAutoCompactSettings(value) {
  if (!value || typeof value !== 'object') return { ...DEFAULT_AUTO_COMPACT_SETTINGS }
  return {
    enabled: value.enabled !== false,
    thresholdPercent: clampNumber(value.thresholdPercent, DEFAULT_AUTO_COMPACT_SETTINGS.thresholdPercent, 50, 95),
  }
}

export async function readAutoCompactSettings() {
  const settings = await readStore('settings')
  return normalizeAutoCompactSettings(settings?.[AUTO_COMPACT_SETTINGS_KEY])
}

/** 归一化按轮次总结设置；与前端口径一致，供服务端判断 bot 自动原地整理阈值。 */
export function normalizeTurnSummarySettings(value) {
  if (!value || typeof value !== 'object') return { ...DEFAULT_TURN_SUMMARY_SETTINGS }
  const suggestedTurns = clampNumber(
    value.suggestedTurns,
    DEFAULT_TURN_SUMMARY_SETTINGS.suggestedTurns,
    TURN_SUMMARY_SUGGESTED_MIN,
    TURN_SUMMARY_SUGGESTED_MAX,
  )
  const rawForce = value.forceTurns
  let forceTurns
  if (rawForce === undefined || rawForce === null || rawForce === '') {
    forceTurns = Math.min(
      TURN_SUMMARY_FORCE_MAX,
      Math.max(suggestedTurns + 1, DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns),
    )
  } else {
    const parsedForce = Number(rawForce)
    if (!Number.isFinite(parsedForce)) {
      forceTurns = Math.min(
        TURN_SUMMARY_FORCE_MAX,
        Math.max(suggestedTurns + 1, DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns),
      )
    } else if (Math.round(parsedForce) <= 0) {
      forceTurns = 0
    } else {
      forceTurns = Math.min(TURN_SUMMARY_FORCE_MAX, Math.max(suggestedTurns + 1, Math.round(parsedForce)))
    }
  }
  return {
    enabled: value.enabled === true,
    suggestedTurns,
    forceTurns,
  }
}

export async function readTurnSummarySettings() {
  const settings = await readStore('settings')
  return normalizeTurnSummarySettings(settings?.[TURN_SUMMARY_SETTINGS_KEY])
}

export const FORCE_COMPACTION_TTL_MS = 10 * 60 * 1000

export const FORCE_COMPACT_SUMMARY_INTRO = [
  'This session compacted its own context on request.',
  'Treat the following summary as the authoritative replacement for earlier history.',
  'It was produced while work was in progress, so keep task state, decisions, open questions and the next concrete step; if information is missing, ask for clarification instead of guessing.',
].join(' ')

export function requestForceCompaction(session, { reason = 'agent_request', requestedAt = Date.now() } = {}) {
  if (!session) return false
  session.forceCompaction = { reason, requestedAt }
  return true
}

/**
 * 取出并清空标记（一次性）。过期标记直接作废：登记后如果这一轮根本没走到
 * 下一次模型请求（被中止、被关闭），它不该在几小时后的某个 run 上突然生效。
 */
export function takeForceCompactionRequest(session, now = Date.now()) {
  const request = session?.forceCompaction
  if (!request) return null
  session.forceCompaction = null
  const requestedAt = Number(request.requestedAt) || 0
  if (!requestedAt || now - requestedAt > FORCE_COMPACTION_TTL_MS) return null
  return request
}

export const COMPACTION_NOTICE_PHASES = Object.freeze({
  SUMMARIZING: 'summarizing',
})

/**
 * Publish the in-flight notice. `null` clears it.
 *
 * Failure is deliberately NOT a server-owned phase: it is transient and is
 * already carried by `auto_compact_failed`, which the surface renders
 * ephemerally. Keeping it out of the projection means the notice can never go
 * stale on the server side.
 */
export function setCompactionNotice(session, notice, emitSessionEvent) {
  const next = notice ?? null
  const previous = session.compactionNotice ?? null
  if (previous === next) return
  session.compactionNotice = next
  emitSessionEvent?.(session, {
    type: 'auto_compact_state',
    compactionNotice: next,
  })
}

/** Clear the notice only when one is published (avoids empty events). */
export function clearCompactionNotice(session, emitSessionEvent) {
  setCompactionNotice(session, null, emitSessionEvent)
}

function isToolResultMessage(message) {
  return message?.role === 'toolResult'
}

function userTextMessage(text, details) {
  return {
    role: 'user',
    content: [{ type: 'text', text }],
    timestamp: Date.now(),
    ...(details ? { details } : {}),
  }
}

/**
 * 压缩后派生下标的坐标空间换算。
 *
 * pi-agent-core 的 run loop 用的是 run 启动时的消息快照副本，之后只往
 * `agent.state.messages` push；就地压缩插入的摘要消息因此只存在于 state，
 * 不在 run 内后续 `transformContext` 收到的数组里。此时 state 恰好比传入
 * 数组多一条、且摘要正好落在 `compactedUpToIndex - 1` —— 返回 1，调用方
 * 把派生下标平移回传入数组的坐标空间。其余情况（下一次 run 的快照已包含
 * 摘要、旧会话迁移前的 state、无压缩）返回 0。
 *
 * 返回 1 也意味着传入数组里即使有摘要，也只可能是更早的旧摘要（run 启动前
 * 就在快照里），见 `summaryIndexInMessages`。
 */
function compactionSnapshotShift(session, messages) {
  const compaction = session?.contextCompaction
  const stateMessages = session?.agent?.state?.messages
  if (!compaction?.summaryMessage || !Array.isArray(stateMessages)) return 0
  const messagesLength = Array.isArray(messages) ? messages.length : 0
  if (stateMessages.length !== messagesLength + 1) return 0
  if (messages?.includes(compaction.summaryMessage)) return 0
  const summaryIndex = Math.max(0, Number(compaction.compactedUpToIndex) || 0) - 1
  return stateMessages[summaryIndex] === compaction.summaryMessage ? 1 : 0
}

/** `compactedUpToIndex`（state 坐标空间）换算到传入数组空间并 clamp。 */
function compactedUpToIn(session, messages) {
  const source = Array.isArray(messages) ? messages : []
  const shift = compactionSnapshotShift(session, source)
  const stored = Math.max(0, Number(session?.contextCompaction?.compactedUpToIndex) || 0)
  return Math.min(source.length, Math.max(0, stored - shift))
}

/**
 * 本次要并入摘要的源消息：上一版摘要（滚动压缩）+ 上次切点之后的全部增量。
 * 压缩点固定是当前数组末尾，所以增量就是「自上次压缩以来的所有消息」。
 */
export function buildCompactionSourceMessages(session, messages) {
  const source = Array.isArray(messages) ? messages : []
  const previousSummary = session.contextCompaction?.summaryMessage
  const sourceMessages = previousSummary
    ? [userTextMessage([
        'Existing rolling compact summary from earlier conversation history:',
        '',
        '<compact_summary>',
        extractCompactSummaryText(previousSummary),
        '</compact_summary>',
      ].join('\n'), compactionMessageDetails('summary'))]
    : []
  sourceMessages.push(...source.slice(compactedUpToIn(session, source)))
  return sourceMessages
}

/** 把 messages 换成新数组：与 agent-manager 的 updateSessionMessages 同一语义。 */
function replaceSessionMessages(session, messages) {
  if (session?.agent?.state) session.agent.state.messages = messages
}

/** 数组里最后一条压缩摘要消息的下标；没有则 -1。 */
export function lastCompactionMessageIndex(messages) {
  const source = Array.isArray(messages) ? messages : []
  for (let index = source.length - 1; index >= 0; index -= 1) {
    if (isCompactSummaryMessage(source[index])) return index
  }
  return -1
}

/**
 * 当前压缩点在传入数组里的下标；当前摘要不在这个数组里时返回 -1。
 *
 * run 内再次压缩时，快照里还留着 run 启动前的旧摘要，新摘要只在 state 里。
 * 这时不能按「最后一条摘要」切片，否则模型收到的仍是旧摘要加全部后续消息，
 * 上下文不会变小，下一次请求前又会触发压缩。
 */
function summaryIndexInMessages(session, messages) {
  return compactionSnapshotShift(session, messages) ? -1 : lastCompactionMessageIndex(messages)
}

/**
 * 截断/重试之后把压缩下标对齐到当前数组（tail 起点 = 压缩消息下标 + 1）。
 * 位置语义由消息表达，这里只维护派生索引，供用量估算与诊断使用。
 *
 * 滚动压缩每压一次就往数组追加一条摘要，旧摘要仍留在原处。所以回撤/重试可能
 * 截掉「当前」那条摘要，而数组里还剩下更早的一条：下标跟着数组走的同时，
 * `summaryMessage` 也必须换成现存的那条。否则下一次压缩会把已被删除的摘要
 * 当成 `previousSummary` 再喂一遍，用户已经回撤掉的内容会重新出现在新摘要里。
 */
export function syncCompactionIndex(session, compactionIndex, messageCount, summaryMessage) {
  const compaction = session?.contextCompaction
  if (!compaction) return
  session.contextCompaction = {
    ...compaction,
    summaryMessage: summaryMessage ?? compaction.summaryMessage,
    compactedUpToIndex: Math.max(0, Number(compactionIndex) + 1),
    sourceMessageCount: Math.max(0, Number(messageCount) || 0),
  }
}

/**
 * 模型上下文：压缩摘要本身就是一条消息，从最后一条压缩消息开始读即可。
 *
 * 传入数组里找不到摘要消息时走只读兼容分支，把摘要拼回虚拟数组的开头：
 * run 内快照的摘要只在 state 里（见 `compactionSnapshotShift`，下标需平移）。
 * 只有 contextCompaction、消息数组里没有摘要的旧会话不做迁移，同样落到这里。
 */
export function buildAutoCompactLoopMessages(session, messages) {
  const source = Array.isArray(messages) ? messages : []
  const compactionIndex = summaryIndexInMessages(session, source)
  if (compactionIndex >= 0) return source.slice(compactionIndex)

  const summaryMessage = session?.contextCompaction?.summaryMessage
  if (!summaryMessage) return source
  let tailStart = compactedUpToIn(session, source)
  while (tailStart < source.length && isToolResultMessage(source[tailStart])) tailStart += 1
  return [summaryMessage, ...source.slice(tailStart)]
}

function messageTimestampMs(message) {
  const value = message?.timestamp
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

/**
 * 压缩发生时刻（毫秒）。
 *
 * 元数据里的 `compactedAt` 优先；只有消息里的摘要时（`/summary` 新会话、fork 出来的
 * 压缩会话）退回摘要消息自己的时间戳——摘要消息就是压缩发生那一刻创建的。
 */
function compactionCutoffMs(session, messages) {
  const stored = Date.parse(session?.contextCompaction?.compactedAt || '')
  if (Number.isFinite(stored) && stored > 0) return stored
  const source = Array.isArray(messages) ? messages : []
  const index = lastCompactionMessageIndex(source)
  const summaryMessage = index >= 0 ? source[index] : session?.contextCompaction?.summaryMessage
  return messageTimestampMs(summaryMessage)
}

/**
 * 遮掉压缩点之前产生、却被 tail 原样保留的 assistant usage。
 *
 * `/summary` 的 keepTurns 与 fork 出来的压缩会话会把压缩前的消息原样带在摘要后面，
 * 这些消息还带着压缩前那次请求的 provider usage。估算上下文时若沿用它，占用会停在
 * 压缩前的量级——界面显示“已压缩”，百分比却不下降。只有压缩之后产生的回复才继续
 * 参与 provider 口径。返回新数组是为了不修改会话里的消息本身。
 */
function withoutStaleProviderUsage(messages, compactedAt) {
  if (!(Number(compactedAt) > 0)) return messages
  let changed = false
  const next = (Array.isArray(messages) ? messages : []).map((message) => {
    if (message?.role !== 'assistant' || !message.usage) return message
    const timestamp = messageTimestampMs(message)
    if (!(timestamp > 0) || timestamp > compactedAt) return message
    changed = true
    const { usage: _usage, ...rest } = message
    return rest
  })
  return changed ? next : messages
}

function minimumProviderUsageIndex(session, messages) {
  const source = Array.isArray(messages) ? messages : []
  const compactionIndex = summaryIndexInMessages(session, source)
  const summaryMessage = compactionIndex >= 0
    ? source[compactionIndex]
    : session?.contextCompaction?.summaryMessage
  if (!summaryMessage) return 0

  let tailStart = compactionIndex >= 0
    ? compactionIndex + 1
    : compactedUpToIn(session, source)
  while (tailStart < source.length && isToolResultMessage(source[tailStart])) tailStart += 1

  const compactedAt = compactionCutoffMs(session, source)
  if (compactedAt > 0) {
    const firstNewMessageIndex = source.findIndex((message) => messageTimestampMs(message) > compactedAt)
    if (firstNewMessageIndex >= 0) return Math.max(1, firstNewMessageIndex - tailStart + 1)
  }

  const sourceMessageCount = Number(session?.contextCompaction?.sourceMessageCount)
  if (Number.isFinite(sourceMessageCount) && sourceMessageCount > 0 && source.length >= sourceMessageCount) {
    return Math.max(1, sourceMessageCount - tailStart + 1)
  }
  return source.length - tailStart + 1
}

/**
 * 压缩之后是否出现了新内容（决定要不要再压一次）。
 *
 * 压缩点的权威表达是「消息里的摘要」（方案 B），`contextCompaction` 只是派生
 * 索引：`/summary` 新建的会话与 fork 出来的压缩会话只有摘要消息、没有元数据。
 * 只认元数据会把它们当成「从未压缩」，于是明明没有新内容也会先空压一次。
 * 这里与 `minimumProviderUsageIndex()` 同源：先按消息里的摘要定界，再用压缩
 * 时刻（`compactionCutoffMs`）判断哪些内容是压缩之后才产生的。
 *
 * 注意不能只看数组长度：`/summary` 与 fork 会把压缩前的最近几轮原样带在摘要
 * 后面，长度一直「比压缩后多」，但那些消息的时间戳早于压缩时刻。
 */
export function hasNewMessagesSinceCompaction(session, messages) {
  const source = Array.isArray(messages) ? messages : []
  const compactionIndex = summaryIndexInMessages(session, source)
  const metadata = session?.contextCompaction
  if (compactionIndex < 0 && !metadata?.summaryMessage) return true

  const sourceMessageCount = Number(metadata?.sourceMessageCount)
  if (Number.isFinite(sourceMessageCount) && sourceMessageCount > 0 && source.length > sourceMessageCount) return true

  const compactedAt = compactionCutoffMs(session, source)
  if (compactedAt > 0) {
    return source.some((message) => !isCompactionMessage(message) && messageTimestampMs(message) > compactedAt)
  }

  if (compactionIndex >= 0) {
    return source.slice(compactionIndex + 1).some((message) => !isCompactionMessage(message))
  }
  return false
}

function isCompactionMessage(message) {
  return isCompactSummaryMessage(message) || isCompactionNoticeMessage(message)
}

/**
 * 压缩点 = 压缩发生的那一刻，即当时的消息数组末尾。
 *
 * 分割线是一条真实消息（方案 B），界面位置就是数组下标；摘要边界与线的
 * 位置共用同一个下标，因此「线落在压缩发生点」意味着：到那一刻为止的
 * 全部历史（含本轮已执行完的 tool 调用与当前用户请求）都并入摘要，之后
 * 产生的新消息天然排在线下方——与排队消息被消费时插入数组尾部的位置
 * 逻辑一致，只是渲染成时间线分割线而不是消息气泡。当前用户请求不在线
 * 下重复保留，由摘要承载（COMPACT_SYSTEM_PROMPT 要求保留 user's final
 * goal 与 current task state）。
 *
 * 代价：压缩刚完成时线在列表末尾、下方暂时为空，直到下一条流式消息
 * 出现。这是接受的过渡态。曾用 `AUTO_COMPACT_MIN_TAIL_USER_TURNS=1` 把
 * 切点前移到当前用户回合起点来避免它，代价是线被抬到用户消息上方、远离
 * 压缩实际发生的位置——那正是本次改回压缩点锚定的原因。
 */
export async function compactSessionInPlace({
  session,
  messages,
  usage,
  thresholdPercent,
  emitSessionEvent,
  persistSession,
  reason = 'manual_compact',
  summaryIntro = 'The previous conversation has been compacted. Treat the following summary as the authoritative replacement for earlier history. If information is missing, ask for clarification instead of guessing.',
  onBeforePersist,
}) {
  const source = Array.isArray(messages) ? messages : []
  const sourceMessages = buildCompactionSourceMessages(session, source)
  if (sourceMessages.length < 2) {
    return { compacted: false, usage, reason: 'not_enough_history' }
  }

  const result = await compactConversation({
    messages: sourceMessages,
    model: session.model,
    thinkingLevel: session.thinkingLevel,
    getApiKey: session.getApiKey,
    keepTurns: 0,
  })

  if (result.skipped) return { compacted: false, usage, reason: result.reason || 'skipped' }

  await saveCompactBackup(session.sessionId, sourceMessages)
  const compactedAt = new Date().toISOString()
  const summaryMessage = userTextMessage([
    summaryIntro,
    '',
    '<compact_summary>',
    result.summary,
    '</compact_summary>',
  ].join('\n'), compactionMessageDetails('summary'))
  const tailStart = source.length
  const nextMessages = [...source, summaryMessage]
  replaceSessionMessages(session, nextMessages)
  const compactedUpToIndex = nextMessages.length
  const historyEntry = {
    compactedAt,
    occurredAtIndex: tailStart,
    boundaryIndex: tailStart,
    summaryMessage,
    sourceMessageCount: source.length,
    usageBefore: usage,
    thresholdPercent,
  }
  const previousHistory = Array.isArray(session.contextCompaction?.history) ? session.contextCompaction.history : []
  session.contextCompaction = {
    summaryMessage,
    compactedUpToIndex,
    compactedAt,
    sourceMessageCount: nextMessages.length,
    usageBefore: usage,
    thresholdPercent,
    history: [...previousHistory, historyEntry],
  }
  session.botTurnCompactAttemptedAtTurn = 0
  onBeforePersist?.({ result, sourceMessages, tailStart, summaryMessage, messages: nextMessages })
  await persistSession?.(session, { forceMessagesReplace: true })
  const contextUsage = estimateSessionContextUsage(session, nextMessages)
  emitSessionEvent?.(session, {
    type: 'auto_compact_completed',
    reason,
    usage,
    thresholdPercent,
    contextCompaction: session.contextCompaction,
    contextUsage,
  })
  emitSessionEvent?.(session, {
    type: 'messages_replaced',
    reason,
    messages: nextMessages,
    contextCompaction: session.contextCompaction,
    contextUsage,
  })
  return { compacted: true, usage, result, sourceMessages, tailStart, messages: nextMessages }
}

export function estimateSessionContextUsage(session, messages = session?.agent?.state?.messages ?? []) {
  if (!session?.agent?.state) return null
  const sourceMessages = Array.isArray(messages) ? messages : []
  const contextWindow = Number(session.model?.contextWindow) || 0
  if (sourceMessages.length === 0) {
    return {
      inputTokens: 0,
      inputTokenSource: 'unavailable',
      contextWindow,
      percent: 0,
      isCompacted: false,
      originalMessageCount: 0,
      effectiveMessageCount: 0,
      breakdown: {
        systemPromptTokens: 0,
        messagesTokens: 0,
        toolsTokens: 0,
      },
    }
  }

  const lastMessage = sourceMessages[sourceMessages.length - 1]
  const cacheKey = {
    messages,
    messagesLength: sourceMessages.length,
    lastMessage,
    model: session.model,
    systemPrompt: session.agent.state.systemPrompt,
    tools: session.agent.state.tools,
    contextCompaction: session.contextCompaction,
  }
  const cached = session._contextUsageCache
  if (
    cached &&
    cached.key.messages === cacheKey.messages &&
    cached.key.messagesLength === cacheKey.messagesLength &&
    cached.key.lastMessage === cacheKey.lastMessage &&
    cached.key.model === cacheKey.model &&
    cached.key.systemPrompt === cacheKey.systemPrompt &&
    cached.key.tools === cacheKey.tools &&
    cached.key.contextCompaction === cacheKey.contextCompaction
  ) {
    return cached.value
  }

  const loopMessages = buildAutoCompactLoopMessages(session, sourceMessages)
  const estimateMessages = withoutStaleProviderUsage(loopMessages, compactionCutoffMs(session, sourceMessages))
  const value = estimateContextUsage({
    systemPrompt: session.agent.state.systemPrompt,
    messages: estimateMessages,
    tools: session.agent.state.tools,
    model: session.model,
    minimumProviderUsageIndex: minimumProviderUsageIndex(session, sourceMessages),
  })
  value.isCompacted = loopMessages !== sourceMessages
  value.originalMessageCount = sourceMessages.length
  value.effectiveMessageCount = loopMessages.length
  if (session.contextCompaction?.summaryMessage) {
    value.compactedUpToIndex = Math.min(sourceMessages.length, Math.max(0, Number(session.contextCompaction.compactedUpToIndex) || 0))
  }

  session._contextUsageCache = { key: cacheKey, value }
  return value
}

export async function maybeAutoCompactSession({ session, messages, signal, emitSessionEvent, persistSession, logger }) {
  if (!session || session.autoCompacting) return { compacted: false }
  if (signal?.aborted) return { compacted: false, reason: 'aborted' }

  const forced = takeForceCompactionRequest(session)

  const settings = await readAutoCompactSettings()
  if (!settings.enabled) return { compacted: false, reason: 'disabled', forced: Boolean(forced) }

  const loopMessages = buildAutoCompactLoopMessages(session, messages)
  const usage = estimateContextUsage({
    systemPrompt: session.agent.state.systemPrompt,
    messages: withoutStaleProviderUsage(loopMessages, compactionCutoffMs(session, messages)),
    tools: session.agent.state.tools,
    model: session.model,
    minimumProviderUsageIndex: minimumProviderUsageIndex(session, messages),
  })
  const gate = forced
    ? { shouldCompact: true, reason: null }
    : evaluateContextCompactionGate(usage, settings.thresholdPercent)
  if (!gate.shouldCompact) return { compacted: false, usage, reason: gate.reason }

  if (!hasNewMessagesSinceCompaction(session, messages)) {
    return { compacted: false, usage, reason: 'not_enough_new_messages' }
  }

  const sourceMessages = buildCompactionSourceMessages(session, messages)
  if (sourceMessages.length < 2) {
    return { compacted: false, usage, reason: 'not_enough_history' }
  }

  session.autoCompacting = true
  setCompactionNotice(session, {
    phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
    usage,
    thresholdPercent: settings.thresholdPercent,
    requestedAt: new Date().toISOString(),
  }, emitSessionEvent)

  try {
    const result = await compactSessionInPlace({
      session,
      messages,
      usage,
      thresholdPercent: settings.thresholdPercent,
      emitSessionEvent,
      persistSession,
      reason: forced ? 'agent_compact' : 'auto_compact',
      summaryIntro: forced
        ? FORCE_COMPACT_SUMMARY_INTRO
        : 'The previous conversation has been automatically compacted. Treat the following summary as the authoritative replacement for earlier history. If information is missing, ask for clarification instead of guessing.',
    })
    if (!result.compacted) return result
    return { compacted: true, usage, forced: Boolean(forced), reason: forced ? 'agent_compact' : 'auto_compact' }
  } catch (error) {
    logger?.warn?.(`Auto compact failed for session ${session.sessionId}:`, error?.message || error, { sessionId: session.sessionId })
    emitSessionEvent?.(session, {
      type: 'auto_compact_failed',
      usage,
      thresholdPercent: settings.thresholdPercent,
      error: error?.message || String(error),
    })
    return { compacted: false, usage, reason: 'error', error }
  } finally {
    session.autoCompacting = false
    setCompactionNotice(session, null, emitSessionEvent)
  }
}

export const BOT_TURN_AUTO_COMPACT_SUMMARY_INTRO = [
  'The previous conversation has been automatically compacted after reaching the turn threshold.',
  'Treat the following summary as the authoritative replacement for earlier history.',
  'If information is missing, ask for clarification instead of guessing.',
].join(' ')

function isInternalNonConversationUserMessage(message) {
  if (!message || typeof message !== 'object' || message.role !== 'user') return false
  const metaGoalRun = message.metadata && typeof message.metadata === 'object' ? message.metadata.quickforgeGoalRun : null
  const detailGoalRun = message.details && typeof message.details === 'object' ? message.details.quickforgeGoalRun : null
  const goalKind = typeof metaGoalRun === 'string' ? metaGoalRun : (typeof detailGoalRun === 'string' ? detailGoalRun : null)
  if (goalKind === 'execution' || goalKind === 'planning') return true
  return Boolean(message.details && typeof message.details === 'object' && message.details.quickforgeBackgroundCommand)
}

/** 统计最近一次压缩摘要之后的对话轮次（含人工消息与 bot 心跳，排除摘要与内部续跑/后台通知）。 */
export function countTurnsSinceLastCompaction(session, messages = session?.agent?.state?.messages ?? []) {
  const loopMessages = buildAutoCompactLoopMessages(session, messages)
  let count = 0
  for (const message of loopMessages) {
    if (!message || typeof message !== 'object') continue
    if (message.role !== 'user' && message.role !== 'user-with-attachments') continue
    if (isCompactionMessage(message)) continue
    if (isInternalNonConversationUserMessage(message)) continue
    count += 1
  }
  return count
}

function isBotSessionBusyForTurnCompaction(session, isSessionActive) {
  if (!session?.agent?.state) return true
  if (isSessionActive && !isSessionActive(session)) return true
  return Boolean(
    session.autoCompacting
    || session.botTurnCompacting
    || session.agent.state.isStreaming
    || session.abortPending
    || session.activePromptPromise
    || session.goalRun,
  )
}

/**
 * Bot 会话轮末自动原地整理：开启按轮次设置且最近摘要后累计达到建议轮次时，
 * 直接走原地压缩收拢上下文，保留固定 bot 会话 ID 不变且无需用户确认。
 */
export async function maybeAutoCompactBotSessionByTurns({
  session,
  emitSessionEvent,
  persistSession,
  logger,
  isSessionActive,
  readTurnSettings,
  readCompactSettings,
}) {
  if (!session?.agent?.state || !isBotOwnedSessionId(session.sessionId)) {
    return { compacted: false, reason: 'not_bot_session' }
  }
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy' }
  }

  const turnSettings = await (readTurnSettings ? readTurnSettings() : readTurnSummarySettings())
  if (!turnSettings.enabled) {
    return { compacted: false, reason: 'disabled' }
  }
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy' }
  }

  const messages = session.agent.state.messages.slice()
  const turnCount = countTurnsSinceLastCompaction(session, messages)
  if (turnCount < turnSettings.suggestedTurns) {
    return { compacted: false, reason: 'below_turn_threshold', turnCount }
  }
  if (turnCount <= (Number(session.botTurnCompactAttemptedAtTurn) || 0)) {
    return { compacted: false, reason: 'already_attempted', turnCount }
  }
  if (!hasNewMessagesSinceCompaction(session, messages)) {
    return { compacted: false, reason: 'not_enough_new_messages', turnCount }
  }

  const compactSettings = await (readCompactSettings ? readCompactSettings() : readAutoCompactSettings())
    .catch(() => DEFAULT_AUTO_COMPACT_SETTINGS)
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy', turnCount }
  }

  const latestMessages = session.agent.state.messages.slice()
  const latestTurnCount = countTurnsSinceLastCompaction(session, latestMessages)
  if (latestTurnCount < turnSettings.suggestedTurns) {
    return { compacted: false, reason: 'below_turn_threshold', turnCount: latestTurnCount }
  }
  if (latestTurnCount <= (Number(session.botTurnCompactAttemptedAtTurn) || 0)) {
    return { compacted: false, reason: 'already_attempted', turnCount: latestTurnCount }
  }

  const usage = estimateSessionContextUsage(session, latestMessages)
  session.botTurnCompacting = true
  session.autoCompacting = true
  session.botTurnCompactAttemptedAtTurn = latestTurnCount
  session.status = 'running'
  session.startedAt = session.startedAt ?? new Date().toISOString()
  session.finishedAt = null
  session.agent.state.isStreaming = true
  session.agent.state.errorMessage = undefined
  emitSessionEvent?.(session, { type: 'agent_start' })
  setCompactionNotice(session, {
    phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
    usage,
    thresholdPercent: compactSettings.thresholdPercent,
    requestedAt: new Date().toISOString(),
  }, emitSessionEvent)

  const restoreIdle = () => {
    session.status = 'idle'
    session.finishedAt = new Date().toISOString()
    session.agent.state.isStreaming = false
    session.agent.state.streamingMessage = undefined
    session.agent.state.errorMessage = undefined
  }

  try {
    const result = await compactSessionInPlace({
      session,
      messages: latestMessages,
      usage,
      thresholdPercent: compactSettings.thresholdPercent,
      emitSessionEvent,
      persistSession,
      reason: 'bot_turn_auto_compact',
      summaryIntro: BOT_TURN_AUTO_COMPACT_SUMMARY_INTRO,
      onBeforePersist: restoreIdle,
    })

    if (!result.compacted) {
      restoreIdle()
      const unchanged = session.agent.state.messages
      emitSessionEvent?.(session, { type: 'agent_end', messages: unchanged, status: 'idle' })
      return { compacted: false, reason: result.reason || 'skipped', turnCount: latestTurnCount }
    }

    const nextMessages = session.agent.state.messages
    emitSessionEvent?.(session, { type: 'message_end', messages: nextMessages })
    emitSessionEvent?.(session, { type: 'agent_end', messages: nextMessages, status: 'idle' })
    return { compacted: true, reason: 'bot_turn_auto_compact', turnCount: latestTurnCount, usage }
  } catch (error) {
    restoreIdle()
    logger?.warn?.(`Bot turn auto compact failed for session ${session.sessionId}:`, error?.message || error, {
      sessionId: session.sessionId,
      turnCount: latestTurnCount,
    })
    emitSessionEvent?.(session, {
      type: 'auto_compact_failed',
      usage,
      thresholdPercent: compactSettings.thresholdPercent,
      error: error?.message || String(error),
    })
    emitSessionEvent?.(session, { type: 'agent_end', messages: session.agent.state.messages, status: 'idle' })
    return { compacted: false, reason: 'error', turnCount: latestTurnCount, error }
  } finally {
    session.autoCompacting = false
    session.botTurnCompacting = false
    clearCompactionNotice(session, emitSessionEvent)
  }
}
