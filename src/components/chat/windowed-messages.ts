import type { AgentMessage } from './surface/ChatTypes'

export const WINDOW_ENABLE_TURNS = 6
export const WINDOW_ENABLE_MESSAGES = 48
export const WINDOW_ENABLE_CONTENT_CHARS = 80_000
export const WINDOW_TURNS = 12
export const WINDOW_PAGE_TURNS = 12
export const WINDOW_MAX_TURNS = 36
export const WINDOW_MAX_CHARS = 480_000

type MessageWindowOptions = {
  enabled?: boolean
  enableTurns?: number
  enableMessages?: number
  enableContentChars?: number
  windowTurns?: number
  pageTurns?: number
  maxTurns?: number
  maxChars?: number
}

export type MessageWindowController = {
  /**
   * Feed the full message array; returns the window array to render.
   *
   * `followTail` (default true) says whether the reader is at the tail: it only
   * decides whether a paged window keeps tracking the tail on its right edge.
   */
  setFullMessages(messages: AgentMessage[], followTail?: boolean, prepended?: number): AgentMessage[]
  /**
   * Report the messages currently intersecting the scroll viewport.
   *
   * Eviction is only legal outside this range (see `WINDOW_MAX_TURNS`). The
   * surface measures it from the DOM right before a window mutation, because
   * that is the only moment the answer is needed and the measurement is cheap
   * (one rect read per mounted row).
   */
  setViewport(range: { startMessageIndex: number; endMessageIndex: number } | null): void
  /** Full-array index of the first rendered message (used to offset rollback/retry indices). */
  getWindowStart(): number
  /** The window array currently rendered by `MessageList` (turn slice + required toolResults). */
  getWindowMessages(): AgentMessage[]
  /** Whether windowing is active for the current conversation. */
  isEnabled(): boolean
  /** Whether earlier turns exist that can still be loaded. */
  hasMore(): boolean
  /**
   * Whether the rendered window IS the tail window (no older turns paged in).
   *
   * Distinct from "the newest turn is inside the window": while following the
   * tail every window contains the newest turn, and so does a window that has
   * paged nine turns of history back in. Callers that need to know whether
   * anything would be dropped by re-slicing must ask this, not `atTail`.
   */
  isAtTail(): boolean
  /**
   * Whether the window's right edge reaches the end of the message array.
   *
   * This — not `isAtTail()` and not "contains the newest user turn" — is the
   * only safe condition for pinning the viewport to the bottom: below this
   * edge there are still unmounted turns, so `scrollHeight` is not the end of
   * the conversation.
   */
  coversTail(): boolean
  /** Extend the window one page of turns back; returns the new window array (or null when nothing to load). */
  loadMore(): AgentMessage[] | null
  /** Whether newer turns exist beyond the window's right edge. */
  hasMoreNewer(): boolean
  /**
   * Extend the window one page FORWARD; returns the new window array (or null).
   *
   * The mirror of `loadMore`: content is appended below the viewport, so no
   * scroll compensation is needed. Without this, a window that was moved back to
   * an early turn would simply end there and the reader could not scroll through
   * the conversation that follows.
   */
  loadNewer(): AgentMessage[] | null
  /**
   * Put back the turns the last `loadMore`/`loadNewer` evicted.
   *
   * The surface calls this when restoring the reading anchor would have to
   * clamp: that means the eviction removed more height than the new page added
   * and the position is no longer reachable. Correctness (no jump) wins over
   * the DOM budget, so the eviction is undone instead of accepting the jump.
   */
  restoreEviction(): boolean
  /** Move the rendered window so the turn containing the full-array message index is visible. */
  showMessageIndex(messageIndex: number): AgentMessage[] | null
  /** Un-pin the window so it follows the tail again (e.g. user scrolled back to the bottom). */
  resetToTail(): void
  /** True when the argument is exactly the window array this controller last assigned. */
  isAssignedWindow(messages: AgentMessage[]): boolean
}

type ToolCallChunk = { type?: string; id?: string }

function isUserTurn(message: AgentMessage) {
  return message.role === 'user' || message.role === 'user-with-attachments'
}

/** Index of every user turn start within the full message array. */
function collectTurnStarts(messages: AgentMessage[]): number[] {
  const starts: number[] = []
  for (let i = 0; i < messages.length; i++) {
    if (isUserTurn(messages[i])) starts.push(i)
  }
  return starts
}

function approximateContentChars(value: unknown, limit: number): number {
  if (typeof value === 'string') return Math.min(value.length, limit)
  if (!Array.isArray(value)) return 0

  let chars = 0
  for (const chunk of value) {
    if (chars >= limit) break
    if (typeof chunk === 'string') {
      chars += Math.min(chunk.length, limit - chars)
      continue
    }
    if (!chunk || typeof chunk !== 'object') continue
    const record = chunk as Record<string, unknown>
    for (const field of ['text', 'content', 'arguments']) {
      const fieldValue = record[field]
      if (typeof fieldValue !== 'string') continue
      chars += Math.min(fieldValue.length, limit - chars)
      if (chars >= limit) break
    }
  }
  return chars
}

function exceedsContentThreshold(messages: AgentMessage[], threshold: number): boolean {
  let chars = 0
  for (const message of messages) {
    chars += approximateContentChars((message as { content?: unknown }).content, threshold - chars)
    if (chars >= threshold) return true
  }
  return false
}

function collectToolCallIds(message: AgentMessage, into: Set<string>) {
  if (message.role !== 'assistant') return
  const content = Array.isArray(message.content) ? message.content : []
  for (const chunk of content) {
    if (!chunk || typeof chunk !== 'object') continue
    const call = chunk as ToolCallChunk
    if (call.type !== 'toolCall' || !call.id) continue
    into.add(call.id)
  }
}

/**
 * Turn slice plus any toolResults referenced by assistant messages inside the
 * slice. Turn boundaries cut between turns, so this normally never triggers;
 * it is kept as a defensive measure for out-of-order data. ToolResults are not
 * rendered themselves (they are shown inline via `toolCallId` lookup), so
 * appending extras at the end is safe — every consumer either filters them out
 * or only matches them by id.
 */
function buildWindow(messages: AgentMessage[], start: number, end: number): AgentMessage[] {
  const slice = messages.slice(start, end)

  const neededIds = new Set<string>()
  for (let i = start; i < end; i++) collectToolCallIds(messages[i], neededIds)
  if (neededIds.size === 0) return slice

  const extras: AgentMessage[] = []
  for (let i = 0; i < messages.length; i++) {
    if (i >= start && i < end) continue
    const message = messages[i]
    if (message.role === 'toolResult' && typeof message.toolCallId === 'string' && neededIds.has(message.toolCallId)) {
      extras.push(message)
    }
  }
  return extras.length > 0 ? [...slice, ...extras] : slice
}

export function createMessageWindow(options: MessageWindowOptions = {}): MessageWindowController {
  const windowingEnabled = options.enabled ?? true
  const enableTurns = options.enableTurns ?? WINDOW_ENABLE_TURNS
  const enableMessages = options.enableMessages ?? WINDOW_ENABLE_MESSAGES
  const enableContentChars = options.enableContentChars ?? WINDOW_ENABLE_CONTENT_CHARS
  const windowTurns = options.windowTurns ?? WINDOW_TURNS
  const pageTurns = options.pageTurns ?? WINDOW_PAGE_TURNS
  const maxTurns = Math.max(windowTurns, options.maxTurns ?? WINDOW_MAX_TURNS)
  const maxChars = Math.max(1, options.maxChars ?? WINDOW_MAX_CHARS)

  let allMessages: AgentMessage[] = []
  let turnStarts: number[] = []
  let initialized = false
  let lastFollowTail = true
  let activeWindowTurns = windowTurns
  let startOrdinal = 0
  let endOrdinal = 0
  let windowStart = 0
  let windowMessages: AgentMessage[] = []
  let pinned = false
  let enabled = false
  let viewport: { start: number; end: number } | null = null
  let lastEviction: { side: 'older' | 'newer'; start: number; end: number } | null = null
  const messageChars = new WeakMap<AgentMessage, number>()

  const tailOrdinal = (turnCount: number) => Math.max(0, turnCount - activeWindowTurns)

  /** Same rows in the same order — used to keep the array identity stable. */
  const sameRows = (a: AgentMessage[], b: AgentMessage[]) => {
    if (a === b) return true
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  const messageCharCount = (message: AgentMessage) => {
    let chars = messageChars.get(message)
    if (chars === undefined) {
      chars = approximateContentChars((message as { content?: unknown }).content, Number.MAX_SAFE_INTEGER)
      messageChars.set(message, chars)
    }
    return chars
  }

  /** Content characters of one whole turn (user message … before the next turn). */
  const turnCharCount = (ordinal: number) => {
    if (ordinal < 0 || ordinal >= turnStarts.length) return 0
    const startIndex = ordinal === 0 ? 0 : turnStarts[ordinal]
    const endIndex = ordinal + 1 < turnStarts.length ? turnStarts[ordinal + 1] : allMessages.length
    let chars = 0
    for (let index = startIndex; index < endIndex; index += 1) chars += messageCharCount(allMessages[index])
    return chars
  }

  /** First turn ordinal that contains `messageIndex` (0 when the index precedes every turn). */
  const ordinalForMessage = (messageIndex: number) => {
    let ordinal = 0
    for (let index = 0; index < turnStarts.length; index += 1) {
      if (turnStarts[index] <= messageIndex) ordinal = index
      else break
    }
    return ordinal
  }

  /**
   * Trim the paged window back under the caps by dropping whole turns from one
   * side. `'newer'` is used when paging older history (the dropped rows sit
   * below the viewport), `'older'` when paging forward (the dropped rows sit
   * above it).
   *
   * Two rules make this safe:
   * - Turns reported as visible are never evicted. Evicting a mounted row is
   *   what broke anchor resolution and bounced the viewport to the bottom.
   * - The caps are targets, not invariants: when the viewport alone exceeds
   *   them, nothing is evicted.
   */
  const trimPagedWindow = (side: 'older' | 'newer') => {
    lastEviction = null
    if (endOrdinal - startOrdinal <= 1) return

    let cursorStart = startOrdinal
    let cursorEnd = endOrdinal
    let chars = 0
    for (let ordinal = cursorStart; ordinal < cursorEnd; ordinal += 1) chars += turnCharCount(ordinal)

    let evictedFrom = -1
    let evictedTo = -1
    while (cursorEnd - cursorStart > 1) {
      if (cursorEnd - cursorStart <= maxTurns && chars <= maxChars) break
      if (side === 'newer') {
        const floor = viewport ? Math.max(cursorStart, viewport.end) : cursorStart
        if (cursorEnd - 1 < floor) break
        cursorEnd -= 1
        chars -= turnCharCount(cursorEnd)
        if (evictedTo < 0) evictedTo = cursorEnd + 1
        evictedFrom = cursorEnd
      } else {
        const ceiling = viewport ? Math.min(cursorEnd, viewport.start) : cursorEnd
        if (cursorStart >= ceiling) break
        chars -= turnCharCount(cursorStart)
        if (evictedFrom < 0) evictedFrom = cursorStart
        cursorStart += 1
        evictedTo = cursorStart
      }
    }

    if (evictedFrom < 0) return
    startOrdinal = cursorStart
    endOrdinal = cursorEnd
    lastEviction = { side, start: evictedFrom, end: evictedTo }
  }

  /**
   * Trim the window back to its budget while the reader follows the tail.
   *
   * The caps used to be enforced by paging only, so a pinned window (one
   * `loadMore` — including the fill-the-viewport pass) whose right edge was back
   * at the tail grew by one turn on every new turn while the left edge stayed
   * put: a 60-turn session ended up mounting all 60 turns, exactly the DOM cost
   * windowing exists to avoid.
   *
   * Only legal here when both facts hold:
   * - the reader follows the tail, so the viewport sits on the window's right
   *   edge and whole turns above it can go;
   * - a viewport has been reported. With none, `trimPagedWindow` treats the
   *   window as if nothing were on screen and would evict rows under the reader
   *   — the one thing eviction must never do.
   */
  const trimFollowedTail = () => {
    if (!viewport) return
    if (endOrdinal - startOrdinal <= maxTurns) return
    trimPagedWindow('older')
  }

  const rebuild = () => {
    const start = startOrdinal === 0 ? 0 : turnStarts[startOrdinal]
    const end = endOrdinal < turnStarts.length ? turnStarts[endOrdinal] : allMessages.length
    const next = buildWindow(allMessages, start, end)
    if (windowStart === start && sameRows(next, windowMessages)) return
    windowStart = start
    windowMessages = next
  }

  return {
    setFullMessages(messages, followTail = true, prepended = 0) {
      if (initialized && allMessages === messages && lastFollowTail === followTail) {
        return windowMessages
      }
      initialized = true
      lastFollowTail = followTail
      const wasAtEnd = endOrdinal >= turnStarts.length
      const previousEnd = turnStarts[endOrdinal] ?? allMessages.length
      allMessages = messages
      turnStarts = collectTurnStarts(messages)
      const turnCount = turnStarts.length
      activeWindowTurns = Math.min(windowTurns, Math.max(1, turnCount - 1))
      enabled = windowingEnabled && turnCount > 1 && (turnCount > enableTurns
        || messages.length > enableMessages
        || exceedsContentThreshold(messages, enableContentChars))
      if (!enabled) {
        startOrdinal = 0
        endOrdinal = turnCount
        windowStart = 0
        windowMessages = messages
        pinned = false
        lastEviction = null
        viewport = null
        return messages
      }
      lastEviction = null
      if (prepended > 0 && !followTail && previousEnd > windowStart) {
        startOrdinal = ordinalForMessage(windowStart + prepended)
        endOrdinal = ordinalForMessage(previousEnd + prepended - 1) + 1
        pinned = true
        viewport = null
      } else if (!pinned) {
        startOrdinal = tailOrdinal(turnCount)
        endOrdinal = turnCount
      } else {
        startOrdinal = Math.max(0, Math.min(startOrdinal, tailOrdinal(turnCount)))
        const followsTail = wasAtEnd && followTail
        endOrdinal = followsTail
          ? turnCount
          : Math.max(startOrdinal + 1, Math.min(endOrdinal, turnCount))
        if (followsTail) trimFollowedTail()
      }
      rebuild()
      return windowMessages
    },

    getWindowStart() {
      return windowStart
    },

    setViewport(range) {
      if (!enabled || !range || turnStarts.length === 0) {
        viewport = null
        return
      }
      const lastIndex = allMessages.length - 1
      const startIndex = Math.max(0, Math.min(range.startMessageIndex, lastIndex))
      const endIndex = Math.max(startIndex, Math.min(range.endMessageIndex, lastIndex))
      const first = ordinalForMessage(startIndex)
      const last = ordinalForMessage(endIndex)
      viewport = { start: first, end: Math.min(turnStarts.length, last + 1) }
    },

    getWindowMessages() {
      return windowMessages
    },

    isEnabled() {
      return enabled
    },

    hasMore() {
      return enabled && startOrdinal > 0
    },

    hasMoreNewer() {
      return enabled && endOrdinal < turnStarts.length
    },

    isAtTail() {
      return !enabled || startOrdinal >= tailOrdinal(turnStarts.length)
    },

    coversTail() {
      return !enabled || endOrdinal >= turnStarts.length
    },

    restoreEviction() {
      const eviction = lastEviction
      if (!eviction) return false
      lastEviction = null
      if (eviction.side === 'newer') endOrdinal = Math.min(turnStarts.length, Math.max(endOrdinal, eviction.end))
      else startOrdinal = Math.max(0, Math.min(startOrdinal, eviction.start))
      rebuild()
      return true
    },

    loadMore() {
      if (!enabled || startOrdinal <= 0) return null
      pinned = true
      startOrdinal = Math.max(0, startOrdinal - pageTurns)
      trimPagedWindow('newer')
      rebuild()
      return windowMessages
    },

    loadNewer() {
      if (!enabled || endOrdinal >= turnStarts.length) return null
      endOrdinal = Math.min(turnStarts.length, endOrdinal + pageTurns)
      trimPagedWindow('older')
      rebuild()
      return windowMessages
    },

    showMessageIndex(messageIndex) {
      if (!enabled || turnStarts.length === 0) return null
      const clampedIndex = Math.max(0, Math.min(messageIndex, allMessages.length - 1))
      let targetOrdinal = 0
      for (let ordinal = 0; ordinal < turnStarts.length; ordinal++) {
        if (turnStarts[ordinal] > clampedIndex) break
        targetOrdinal = ordinal
      }

      const currentEndOrdinal = Math.min(turnStarts.length, endOrdinal)
      if (targetOrdinal >= startOrdinal && targetOrdinal < currentEndOrdinal) return windowMessages

      pinned = true
      startOrdinal = Math.min(targetOrdinal, tailOrdinal(turnStarts.length))
      endOrdinal = Math.min(turnStarts.length, startOrdinal + activeWindowTurns)
      rebuild()
      return windowMessages
    },

    resetToTail() {
      pinned = false
      initialized = false
    },

    isAssignedWindow(messages) {
      return messages === windowMessages
    },
  }
}
