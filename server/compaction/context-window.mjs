import {
  compactionMessageDetails,
  extractCompactSummaryText,
  isCompactionNoticeMessage,
  isCompactSummaryMessage,
} from '../conversation-compaction.mjs'
import { estimateContextUsage } from '../context-usage.mjs'

function isToolResultMessage(message) {
  return message?.role === 'toolResult'
}

export function userTextMessage(text, details) {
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
export function compactionCutoffMs(session, messages) {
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
export function withoutStaleProviderUsage(messages, compactedAt) {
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

export function minimumProviderUsageIndex(session, messages) {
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

function isCompactionMessage(message) {
  return isCompactSummaryMessage(message) || isCompactionNoticeMessage(message)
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
