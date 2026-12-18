export type BotProcessOpenRequest = {
  turnKey: string
  anchorMessageIndex: number
  anchorMessageId?: string
  anchorTimestamp?: number
}

export type BotProcessTurnAnchor = BotProcessOpenRequest

export type BotProcessTabPayload = BotProcessTurnAnchor & {
  turnNumber: number
}

export type BotProcessTurnRange = {
  startIndex: number
  endIndex: number
  anchorIndex: number
  turnNumber: number
}

type MessageRecord = Record<string, unknown>

function recordOf(value: unknown): MessageRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as MessageRecord
}

function isUserTurnBoundary(value: unknown): boolean {
  const record = recordOf(value)
  if (!record) return false
  return record.role === 'user' || record.role === 'user-with-attachments'
}

function messageIdOf(value: unknown): string | undefined {
  const record = recordOf(value)
  const id = record?.id
  return typeof id === 'string' && id.trim() ? id : undefined
}

function timestampOf(value: unknown): number | undefined {
  const record = recordOf(value)
  const timestamp = record?.timestamp
  return typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : undefined
}

function resolveAnchorIndex(messages: readonly unknown[], anchor: BotProcessTurnAnchor): number {
  const direct = messages[anchor.anchorMessageIndex]
  if (direct) {
    const id = messageIdOf(direct)
    const timestamp = timestampOf(direct)
    const idMatches = !anchor.anchorMessageId || id === anchor.anchorMessageId
    const timestampMatches = anchor.anchorTimestamp === undefined || timestamp === anchor.anchorTimestamp
    if (idMatches && timestampMatches) return anchor.anchorMessageIndex
  }
  if (anchor.anchorMessageId) {
    const byId = messages.findIndex((message) => messageIdOf(message) === anchor.anchorMessageId)
    if (byId >= 0) return byId
  }
  if (anchor.anchorTimestamp !== undefined) {
    const byTimestamp = messages.findIndex((message) => timestampOf(message) === anchor.anchorTimestamp)
    if (byTimestamp >= 0) return byTimestamp
  }
  if (anchor.anchorMessageIndex >= 0 && anchor.anchorMessageIndex < messages.length) return anchor.anchorMessageIndex
  return -1
}

/**
 * 定位某一轮在 messages 中的区间：从这一轮的用户输入开始，到下一个用户输入之前结束。
 * 只依赖消息数组本身，不缓存任何跨轮汇总状态。
 */
export function resolveBotProcessTurnRange(
  messages: readonly unknown[],
  anchor: BotProcessTurnAnchor,
): BotProcessTurnRange | null {
  const anchorIndex = resolveAnchorIndex(messages, anchor)
  if (anchorIndex < 0) return null
  let startIndex = 0
  for (let index = anchorIndex; index >= 0; index -= 1) {
    if (isUserTurnBoundary(messages[index])) {
      startIndex = index
      break
    }
  }
  let endIndex = messages.length
  for (let index = startIndex + 1; index < messages.length; index += 1) {
    if (isUserTurnBoundary(messages[index])) {
      endIndex = index
      break
    }
  }
  let turnNumber = 0
  for (let index = 0; index <= startIndex; index += 1) {
    if (isUserTurnBoundary(messages[index])) turnNumber += 1
  }
  return {
    startIndex,
    endIndex,
    anchorIndex,
    turnNumber: Math.max(1, turnNumber),
  }
}

export function sliceBotProcessTurnMessages<T>(
  messages: readonly T[],
  anchor: BotProcessTurnAnchor,
): T[] {
  const range = resolveBotProcessTurnRange(messages, anchor)
  if (!range) return []
  return messages.slice(range.startIndex, range.endIndex)
}

export function buildBotProcessAnchor(
  turnKey: string,
  anchorMessageIndex: number,
  anchorMessage: unknown,
): BotProcessTurnAnchor {
  const id = messageIdOf(anchorMessage)
  const timestamp = timestampOf(anchorMessage)
  return {
    turnKey,
    anchorMessageIndex,
    ...(id ? { anchorMessageId: id } : {}),
    ...(timestamp !== undefined ? { anchorTimestamp: timestamp } : {}),
  }
}
