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

function findTrailingPartialOpenTagStart(text: string, minStart: number): number {
  const maxPrefix = OPEN_TAG.length - 1
  for (let len = Math.min(maxPrefix, text.length - minStart); len >= 1; len -= 1) {
    const start = text.length - len
    const slice = text.slice(start).toLowerCase()
    if (OPEN_TAG.startsWith(slice)) {
      return start
    }
  }
  return -1
}

/**
 * Strip <next>...</next> blocks outside Markdown code fences.
 * When streaming is true, also hides trailing unclosed <next> blocks or partial "<next" prefixes.
 */
export function stripNextIntentsTrailer(
  source: string,
  options: { streaming?: boolean } = {},
): string {
  if (!source || !source.includes('<')) return source
  const streaming = options.streaming === true
  const outsideRanges = findOutsideCodeFenceRanges(source)
  if (outsideRanges.length === 0) return source

  const removals: Array<{ start: number; end: number }> = []

  for (const range of outsideRanges) {
    const slice = source.slice(range.start, range.end)
    const lower = slice.toLowerCase()
    let cursor = 0
    while (cursor < slice.length) {
      const openIdx = lower.indexOf(OPEN_TAG, cursor)
      if (openIdx === -1) break
      const bodyStart = openIdx + OPEN_TAG.length
      const closeIdx = lower.indexOf(CLOSE_TAG, bodyStart)
      if (closeIdx !== -1) {
        const blockEnd = closeIdx + CLOSE_TAG.length
        removals.push({ start: range.start + openIdx, end: range.start + blockEnd })
        cursor = blockEnd
        continue
      }
      if (streaming && range.end === source.length) {
        removals.push({ start: range.start + openIdx, end: source.length })
      }
      break
    }
  }

  if (streaming && outsideRanges.length > 0) {
    const lastRange = outsideRanges[outsideRanges.length - 1]
    if (lastRange.end === source.length) {
      const coveredEnd = removals.length > 0 ? removals[removals.length - 1].end : -1
      if (coveredEnd < source.length) {
        const minStart = Math.max(lastRange.start, coveredEnd)
        const partialStart = findTrailingPartialOpenTagStart(source, minStart)
        if (partialStart !== -1) {
          removals.push({ start: partialStart, end: source.length })
        }
      }
    }
  }

  if (removals.length === 0) return source

  let rebuilt = ''
  let prev = 0
  for (const removal of removals) {
    if (removal.start > prev) rebuilt += source.slice(prev, removal.start)
    prev = Math.max(prev, removal.end)
  }
  if (prev < source.length) rebuilt += source.slice(prev)
  return rebuilt.replace(/\s+$/, '')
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

/** Pick the single best inline prediction text, preferring explicit prediction then model items. */
export function resolveInlinePrediction(
  prediction: NextIntentPrediction | null | undefined,
  items: ReadonlyArray<NextIntentItem>,
): NextIntentPrediction | null {
  if (prediction?.text) return prediction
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
): { signature: string; items: NextIntentItem[]; prediction: NextIntentPrediction | null } | null {
  const assistantIndex = findTailTurnAssistantIndex(messages)
  if (assistantIndex < 0) return null
  const msg = messages[assistantIndex]
  const fallbackSignature = computeClientTurnSignature(messages, assistantIndex, messageOffset)
  const rawDetails = msg?.details
  const rawPayload = rawDetails && typeof rawDetails === 'object'
    ? (rawDetails as Record<string, unknown>).quickforgeNextIntents
    : null
  if (!rawPayload || typeof rawPayload !== 'object') {
    return { signature: fallbackSignature, items: [], prediction: null }
  }
  const payload = rawPayload as Record<string, unknown>
  const signature = typeof payload.signature === 'string' && payload.signature.trim()
    ? payload.signature.trim()
    : fallbackSignature
  const items = normalizeNextIntentItems(payload.items)
  const prediction = normalizeNextIntentPrediction(payload.prediction)
  return { signature, items, prediction }
}
