export type MessageIdentitySource = {
  id?: unknown
  role?: unknown
  timestamp?: unknown
  toolCallId?: unknown
}

/**
 * 消息身份：优先稳定 id，其次 toolCallId，最后 role+timestamp。
 *
 * 与服务端 `messageIdentity` 同构，因此两端对「是不是同一条消息」的判断一致。
 */
export function messageIdentity(message: MessageIdentitySource | null | undefined): string {
  if (!message || typeof message !== 'object') return ''
  if (typeof message.id === 'string' && message.id) return `id:${message.id}`
  if (typeof message.toolCallId === 'string' && message.toolCallId) return `tool:${message.toolCallId}`
  const role = typeof message.role === 'string' ? message.role : ''
  const timestamp = typeof message.timestamp === 'number' && Number.isFinite(message.timestamp) ? message.timestamp : ''
  return `${role}:${timestamp}`
}

export type MessageLogWindow<T> = {
  baseSeq: number
  messages: T[]
  logVersion: number
}

export type MessageLogOp<T> =
  | { kind: 'snapshot'; baseSeq: number; messages: T[]; logVersion?: number }
  /** 增量：服务端 `[after, after+messages.length)` 这一段。 */
  | { kind: 'append'; after: number; messages: T[]; logVersion?: number }
  /** 替换：回滚 / 压缩 / 清理后的新列表（旧前缀语义已失效）。 */
  | { kind: 'replace'; baseSeq: number; messages: T[]; logVersion?: number }
  /** 单条更新：按绝对 seq 原位替换（流式定稿、工具结果回填）。 */
  | { kind: 'update'; seq: number; message: T }

export type MessageLogOutcome = 'applied' | 'noop' | 'gap'

export type MessageLogApplyResult<T> = {
  window: MessageLogWindow<T>
  outcome: MessageLogOutcome
  gapFrom?: number
}

export function createMessageLogWindow<T>(baseSeq = 0, messages: T[] = [], logVersion = 0): MessageLogWindow<T> {
  return { baseSeq: Math.max(0, Math.floor(baseSeq)), messages, logVersion }
}

/** 本地窗口覆盖的结束位置（不含）。 */
export function messageWindowEnd<T>(window: MessageLogWindow<T>): number {
  return window.baseSeq + window.messages.length
}

/** 绝对 seq 对应的本地下标；窗口外返回 -1。 */
export function localIndexForSeq<T>(window: MessageLogWindow<T>, seq: number): number {
  const index = seq - window.baseSeq
  return index >= 0 && index < window.messages.length ? index : -1
}

function withVersion<T>(window: MessageLogWindow<T>, logVersion: number | undefined): MessageLogWindow<T> {
  if (!Number.isInteger(logVersion)) return window
  if (logVersion === window.logVersion) return window
  return { ...window, logVersion: logVersion as number }
}

/** 内容是否同形（同一位置的服务端覆盖只在内容真的不同时才生效）。 */
function sameMessage<T>(left: T | undefined, right: T): boolean {
  if (left === undefined) return false
  if (left === right) return true
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

function applySnapshot<T>(window: MessageLogWindow<T>, op: Extract<MessageLogOp<T>, { kind: 'snapshot' }>): MessageLogApplyResult<T> {
  const messages = Array.isArray(op.messages) ? op.messages : []
  const baseSeq = Number.isInteger(op.baseSeq) && op.baseSeq > 0 ? op.baseSeq : 0
  return {
    window: {
      baseSeq,
      messages,
      logVersion: Number.isInteger(op.logVersion) ? (op.logVersion as number) : window.logVersion,
    },
    outcome: 'applied',
  }
}

function applyReplace<T>(window: MessageLogWindow<T>, op: Extract<MessageLogOp<T>, { kind: 'replace' }>): MessageLogApplyResult<T> {
  return applySnapshot(window, { kind: 'snapshot', baseSeq: op.baseSeq, messages: op.messages, logVersion: op.logVersion })
}

function applyAppend<T>(window: MessageLogWindow<T>, op: Extract<MessageLogOp<T>, { kind: 'append' }>): MessageLogApplyResult<T> {
  const incoming = Array.isArray(op.messages) ? op.messages : []
  const after = Number.isInteger(op.after) && op.after > 0 ? op.after : 0
  const versioned = withVersion(window, op.logVersion)

  if (incoming.length === 0) {
    return { window: versioned, outcome: 'noop' }
  }

  if (versioned.messages.length === 0) {
    return {
      window: { baseSeq: after, messages: incoming.slice(), logVersion: versioned.logVersion },
      outcome: 'applied',
    }
  }

  const endSeq = messageWindowEnd(versioned)

  if (after > endSeq) {
    return { window: versioned, outcome: 'gap', gapFrom: endSeq }
  }

  if (after + incoming.length <= versioned.baseSeq) {
    return { window: versioned, outcome: 'noop' }
  }

  const skip = Math.max(0, versioned.baseSeq - after)
  const startIndex = Math.max(0, after + skip - versioned.baseSeq)
  const messages = versioned.messages.slice()
  let changed = false

  for (let index = 0; index < incoming.length - skip; index += 1) {
    const position = startIndex + index
    const message = incoming[skip + index]
    if (position < messages.length) {
      if (sameMessage(messages[position], message)) continue
      messages[position] = message
      changed = true
      continue
    }
    if (position !== messages.length) {
      return { window: versioned, outcome: 'gap', gapFrom: endSeq }
    }
    messages.push(message)
    changed = true
  }

  if (!changed) return { window: versioned, outcome: 'noop' }

  return {
    window: { baseSeq: versioned.baseSeq, messages, logVersion: versioned.logVersion },
    outcome: 'applied',
  }
}

function applyUpdate<T>(window: MessageLogWindow<T>, op: Extract<MessageLogOp<T>, { kind: 'update' }>): MessageLogApplyResult<T> {
  const index = localIndexForSeq(window, op.seq)
  if (index < 0) {
    return { window, outcome: 'noop' }
  }
  if (sameMessage(window.messages[index], op.message)) {
    return { window, outcome: 'noop' }
  }
  const messages = window.messages.slice()
  messages[index] = op.message
  return { window: { baseSeq: window.baseSeq, messages, logVersion: window.logVersion }, outcome: 'applied' }
}

/**
 * 应用一个消息日志操作。
 *
 * 纯函数：不修改入参，返回新窗口。`outcome === 'gap'` 时窗口保持不变，
 * 调用方应从 `gapFrom` 开始补拉后再重试。
 */
export function applyMessageLogOp<T>(window: MessageLogWindow<T>, op: MessageLogOp<T>): MessageLogApplyResult<T> {
  switch (op.kind) {
    case 'snapshot':
      return applySnapshot(window, op)
    case 'replace':
      return applyReplace(window, op)
    case 'append':
      return applyAppend(window, op)
    case 'update':
      return applyUpdate(window, op)
    default:
      return { window, outcome: 'noop' }
  }
}
