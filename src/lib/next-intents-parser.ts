export type NextIntentKind = 'action' | 'followup' | 'command'

export type NextIntentItem = {
  id: string
  label: string
  prompt: string
  kind: NextIntentKind
  source: 'rule' | 'model'
}

export type NextIntentPrediction = {
  text: string
  source: 'rule' | 'model'
}

export type NextIntentsPayload = {
  version: number
  signature: string
  mode?: string
  items: NextIntentItem[]
  prediction?: NextIntentPrediction | null
}

const OPEN_TAG = '<next>'
const CLOSE_TAG = '</next>'

function findOutsideCodeFenceRanges(source: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  let activeFenceChar: string | null = null
  let activeFenceLen = 0
  let segmentStart = 0
  let offset = 0

  while (offset < source.length) {
    const lineEndIdx = source.indexOf('\n', offset)
    const nextOffset = lineEndIdx === -1 ? source.length : lineEndIdx + 1
    const line = source.slice(offset, lineEndIdx === -1 ? source.length : lineEndIdx)
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)

    if (fenceMatch) {
      const marker = fenceMatch[1]
      const fenceChar = marker[0]
      const fenceLen = marker.length
      if (!activeFenceChar) {
        if (offset > segmentStart) ranges.push({ start: segmentStart, end: offset })
        activeFenceChar = fenceChar
        activeFenceLen = fenceLen
      } else if (fenceChar === activeFenceChar && fenceLen >= activeFenceLen && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
        activeFenceChar = null
        activeFenceLen = 0
        segmentStart = nextOffset
      }
    }
    offset = nextOffset
  }

  if (!activeFenceChar && segmentStart < source.length) {
    ranges.push({ start: segmentStart, end: source.length })
  }

  return ranges
}

function findInlineCodeSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = []
  let i = 0
  while (i < text.length) {
    if (text[i] !== '`') {
      i += 1
      continue
    }
    const start = i
    while (i < text.length && text[i] === '`') i += 1
    const tickLen = i - start
    let j = i
    let closedEnd = -1
    while (j < text.length) {
      if (text[j] !== '`') {
        j += 1
        continue
      }
      const closeStart = j
      while (j < text.length && text[j] === '`') j += 1
      if (j - closeStart === tickLen) {
        closedEnd = j
        break
      }
    }
    if (closedEnd !== -1) {
      spans.push({ start, end: closedEnd })
      i = closedEnd
    }
  }
  return spans
}

function isInsideSpans(spans: ReadonlyArray<{ start: number; end: number }>, index: number): boolean {
  for (const span of spans) {
    if (index < span.start) return false
    if (index < span.end) return true
  }
  return false
}

function isAtLineStart(text: string, index: number): boolean {
  let cursor = index - 1
  while (cursor >= 0 && (text[cursor] === ' ' || text[cursor] === '\t')) {
    cursor -= 1
  }
  return cursor < 0 || text[cursor] === '\n' || text[cursor] === '\r'
}

function hasTagOutsideSpans(
  lower: string,
  tag: string,
  fromIndex: number,
  toIndex: number,
  spans: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  let cursor = fromIndex
  while (cursor < toIndex) {
    const idx = lower.indexOf(tag, cursor)
    if (idx === -1 || idx >= toIndex) return false
    if (!isInsideSpans(spans, idx)) return true
    cursor = idx + tag.length
  }
  return false
}

function findLastLineStartOpenTag(
  text: string,
  lower: string,
  beforeIndex: number,
  spans: ReadonlyArray<{ start: number; end: number }>,
): number {
  let cursor = beforeIndex - 1
  while (cursor >= 0) {
    const idx = lower.lastIndexOf(OPEN_TAG, cursor)
    if (idx === -1) return -1
    if (isAtLineStart(text, idx) && !isInsideSpans(spans, idx)) {
      return idx
    }
    cursor = idx - 1
  }
  return -1
}

function trimTrailingWhitespaceEnd(text: string, end: number): number {
  let cursor = end
  while (cursor > 0 && /\s/.test(text[cursor - 1])) {
    cursor -= 1
  }
  return cursor
}

function findTrailingLineStartPartialOpenTagStart(
  text: string,
  spans: ReadonlyArray<{ start: number; end: number }>,
): number {
  const lineStart = text.lastIndexOf('\n') + 1
  let start = lineStart
  while (start < text.length && (text[start] === ' ' || text[start] === '\t')) {
    start += 1
  }
  if (start >= text.length || isInsideSpans(spans, start)) return -1
  const slice = text.slice(start).toLowerCase()
  if (slice.length < OPEN_TAG.length && OPEN_TAG.startsWith(slice)) {
    return start
  }
  return -1
}

/**
 * Strip trailing <next>...</next> blocks outside Markdown code fences and inline code spans.
 * Only matches line-start tags at the very end of the message so prose references to <next> are untouched.
 */
export function stripNextIntentsTrailer(
  source: string,
  options: { streaming?: boolean } = {},
): string {
  if (!source || !source.includes('<')) return source
  const streaming = options.streaming === true
  const outsideRanges = findOutsideCodeFenceRanges(source)
  if (outsideRanges.length === 0) return source

  const lastRange = outsideRanges[outsideRanges.length - 1]
  if (lastRange.end !== source.length) return source

  const tail = source.slice(lastRange.start)
  const lower = tail.toLowerCase()
  const inlineCodeSpans = findInlineCodeSpans(tail)

  let effectiveEnd = trimTrailingWhitespaceEnd(tail, tail.length)
  let cutStart = -1

  while (effectiveEnd >= CLOSE_TAG.length) {
    const closeStart = effectiveEnd - CLOSE_TAG.length
    if (lower.slice(closeStart, effectiveEnd) !== CLOSE_TAG || isInsideSpans(inlineCodeSpans, closeStart)) {
      break
    }
    const openIdx = findLastLineStartOpenTag(tail, lower, closeStart, inlineCodeSpans)
    if (openIdx === -1) break
    const bodyStart = openIdx + OPEN_TAG.length
    if (hasTagOutsideSpans(lower, CLOSE_TAG, bodyStart, closeStart, inlineCodeSpans)) {
      break
    }
    cutStart = openIdx
    effectiveEnd = trimTrailingWhitespaceEnd(tail, openIdx)
  }

  if (cutStart === -1) {
    const openIdx = findLastLineStartOpenTag(tail, lower, tail.length, inlineCodeSpans)
    if (openIdx !== -1) {
      const bodyStart = openIdx + OPEN_TAG.length
      if (!hasTagOutsideSpans(lower, CLOSE_TAG, bodyStart, tail.length, inlineCodeSpans)) {
        const afterOpen = tail.slice(bodyStart)
        const openTagAloneOnLine = /^[ \t]*(?:\r?\n|$)/.test(afterOpen)
        const singleLineTail = streaming && !afterOpen.includes('\n')
        if (openTagAloneOnLine || singleLineTail) {
          cutStart = openIdx
        }
      }
    }
  }

  if (cutStart === -1 && streaming) {
    const partialStart = findTrailingLineStartPartialOpenTagStart(tail, inlineCodeSpans)
    if (partialStart !== -1) {
      cutStart = partialStart
    }
  }

  if (cutStart === -1) return source
  return source.slice(0, lastRange.start + cutStart).replace(/\s+$/, '')
}

/** Normalize raw next-intent items received from SSE or persisted message details. */
export function normalizeNextIntentItems(raw: unknown): NextIntentItem[] {
  if (!Array.isArray(raw)) return []
  const items: NextIntentItem[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    const label = typeof candidate.label === 'string' ? candidate.label.trim() : ''
    if (!label) continue
    const prompt = typeof candidate.prompt === 'string' && candidate.prompt.trim()
      ? candidate.prompt.trim()
      : label
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const kind: NextIntentKind = candidate.kind === 'action' || candidate.kind === 'command'
      ? candidate.kind
      : 'followup'
    const source: 'rule' | 'model' = candidate.source === 'rule' ? 'rule' : 'model'
    const id = typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim()
      : `intent-${items.length + 1}`
    items.push({ id, label, prompt, kind, source })
    if (items.length >= 3) break
  }
  return items
}

type MessageLike = {
  role?: string
  id?: string
  timestamp?: number | string
  details?: unknown
}

/** Find the latest assistant message index in the active tail turn (returns -1 if the tail is a user message). */
export function findTailTurnAssistantIndex(messages: ReadonlyArray<MessageLike>): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const role = messages[index]?.role
    if (role === 'user' || role === 'user-with-attachments') return -1
    if (role === 'assistant') return index
  }
  return -1
}

/** Build the same tail turn signature used by the server to guard against stale SSE updates. */
export function computeClientTurnSignature(
  messages: ReadonlyArray<MessageLike>,
  assistantIndex: number,
  messageOffset = 0,
): string {
  if (assistantIndex < 0 || assistantIndex >= messages.length) return ''
  const msg = messages[assistantIndex]
  const identity = msg?.id ?? msg?.timestamp ?? ''
  return `${assistantIndex + messageOffset}:${identity}`
}

/** Normalize an inline input prediction received from SSE or persisted message details. */
export function normalizeNextIntentPrediction(raw: unknown): NextIntentPrediction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const candidate = raw as Record<string, unknown>
  const text = typeof candidate.text === 'string'
    ? candidate.text.replace(/\s+/g, ' ').trim()
    : ''
  if (!text) return null
  return {
    text,
    source: candidate.source === 'rule' ? 'rule' : 'model',
  }
}

/** Pick the single best inline prediction text; respects an explicit null while keeping legacy item fallback. */
export function resolveInlinePrediction(
  prediction: NextIntentPrediction | null | undefined,
  items: ReadonlyArray<NextIntentItem>,
): NextIntentPrediction | null {
  if (prediction !== undefined) return prediction
  const modelItem = items.find((item) => item.source === 'model' && (item.prompt || item.label).trim())
  const fallbackItem = modelItem ?? items.find((item) => (item.prompt || item.label).trim())
  if (!fallbackItem) return null
  const text = (fallbackItem.prompt || fallbackItem.label).replace(/\s+/g, ' ').trim()
  if (!text) return null
  return { text, source: fallbackItem.source }
}

/** Read persisted next-intent suggestions from the latest tail assistant message details. */
export function readPersistedNextIntents(
  messages: ReadonlyArray<MessageLike>,
  messageOffset = 0,
): { signature: string; items: NextIntentItem[]; prediction: NextIntentPrediction | null | undefined } | null {
  const assistantIndex = findTailTurnAssistantIndex(messages)
  if (assistantIndex < 0) return null
  const msg = messages[assistantIndex]
  const fallbackSignature = computeClientTurnSignature(messages, assistantIndex, messageOffset)
  const rawDetails = msg?.details
  const rawPayload = rawDetails && typeof rawDetails === 'object'
    ? (rawDetails as Record<string, unknown>).quickforgeNextIntents
    : null
  if (!rawPayload || typeof rawPayload !== 'object') {
    return { signature: fallbackSignature, items: [], prediction: undefined }
  }
  const payload = rawPayload as Record<string, unknown>
  const signature = typeof payload.signature === 'string' && payload.signature.trim()
    ? payload.signature.trim()
    : fallbackSignature
  const items = normalizeNextIntentItems(payload.items)
  const hasExplicitPrediction = Object.prototype.hasOwnProperty.call(payload, 'prediction')
  const prediction = hasExplicitPrediction ? normalizeNextIntentPrediction(payload.prediction) : undefined
  return { signature, items, prediction }
}
