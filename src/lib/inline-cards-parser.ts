import {
  inlineCardDigest,
  mayHaveInlineCards,
  parseReply,
  type ParsedReply,
  type ParseReplyOptions,
  type ReplySegment,
} from 'simple-intelligent-ui'

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/
const CARD_TAG_RE = /<card(?=[\s/>]|$)/gi

/**
 * Protects `<card` tags inside standard fenced code blocks so code examples
 * such as ```tsx <Card .../> ``` are never hijacked by the card parser.
 */
function maskNonCardCodeFences(source: string): { masked: string; replacements: Array<[string, string]> } {
  const normalized = String(source ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const replacements: Array<[string, string]> = []
  let fenceChar: string | null = null
  let fenceLen = 0
  let protectCurrentFence = false
  let tokenCounter = 0
  const prefix = '\uE000QFCARD'
  const suffix = '\uE001'

  const nextToken = (raw: string): string => {
    let token = `${prefix}_${tokenCounter++}_${suffix}`
    while (normalized.includes(token)) {
      token = `${prefix}_${tokenCounter++}_${suffix}`
    }
    replacements.push([token, raw])
    return token
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (!fenceChar) {
      const match = line.match(FENCE_OPEN_RE)
      if (match) {
        const marker = match[1]!
        const infoRaw = match[2] ?? ''
        const info = infoRaw.trim().toLowerCase()
        if (marker[0] === '`' && infoRaw.includes('`')) continue
        fenceChar = marker[0]!
        fenceLen = marker.length
        protectCurrentFence = info !== 'card'
      }
      continue
    }

    const trimmed = line.trim()
    const isClosingFence = trimmed.length >= fenceLen
      && [...trimmed].every((ch) => ch === fenceChar)
    if (isClosingFence) {
      fenceChar = null
      fenceLen = 0
      protectCurrentFence = false
      continue
    }

    if (protectCurrentFence && CARD_TAG_RE.test(line)) {
      CARD_TAG_RE.lastIndex = 0
      lines[index] = line.replace(CARD_TAG_RE, (matched) => nextToken(matched))
    }
    CARD_TAG_RE.lastIndex = 0
  }

  return {
    masked: lines.join('\n'),
    replacements,
  }
}

function restoreMaskedText(text: string, replacements: Array<[string, string]>): string {
  if (!replacements.length || !text) return text
  let restored = text
  for (const [token, raw] of replacements) {
    restored = restored.replaceAll(token, raw)
  }
  return restored
}

function restoreMaskedValue<T>(
  value: T,
  replacements: Array<[string, string]>,
  state: { changed: boolean },
): T {
  if (typeof value === 'string') {
    const restored = restoreMaskedText(value, replacements)
    if (restored !== value) state.changed = true
    return restored as T
  }
  if (Array.isArray(value)) {
    let arrayChanged = false
    const next = value.map((item) => {
      const itemState = { changed: false }
      const restored = restoreMaskedValue(item, replacements, itemState)
      if (itemState.changed) {
        arrayChanged = true
        state.changed = true
      }
      return restored
    })
    return (arrayChanged ? next : value) as T
  }
  if (value && typeof value === 'object') {
    let objectChanged = false
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const entryState = { changed: false }
      const restored = restoreMaskedValue(entry, replacements, entryState)
      if (entryState.changed) {
        objectChanged = true
        state.changed = true
      }
      next[key] = restored
    }
    return (objectChanged ? next : value) as T
  }
  return value
}

type CardReplySegment = Extract<ReplySegment, { type: 'card' }>

function restoreMaskedCardSegment(
  segment: CardReplySegment,
  replacements: Array<[string, string]>,
): CardReplySegment {
  const cardState = { changed: false }
  const restoredCard = restoreMaskedValue(segment.card, replacements, cardState)
  const issuesState = { changed: false }
  const restoredIssues = restoreMaskedValue(segment.issues, replacements, issuesState)
  if (!cardState.changed && !issuesState.changed) return segment
  const nextSegment: CardReplySegment = {
    ...segment,
    card: restoredCard,
    issues: restoredIssues,
    ...(cardState.changed ? { digest: inlineCardDigest(JSON.stringify(restoredCard)) } : {}),
  }
  if (Object.prototype.hasOwnProperty.call(segment, 'replyStreaming')) {
    Object.defineProperty(nextSegment, 'replyStreaming', {
      value: (segment as CardReplySegment & { replyStreaming?: boolean }).replyStreaming,
    })
  }
  return nextSegment
}

/** Fast check for whether reply text may contain an inline `<card>` block. */
export function hasPotentialInlineCard(source: string): boolean {
  return mayHaveInlineCards(source)
}

/**
 * Parses assistant reply text into ordered text and inline card segments while
 * keeping ordinary fenced code blocks untouched.
 */
export function parseSafeInlineCardReply(source: string, options: ParseReplyOptions = {}): ParsedReply {
  const raw = String(source ?? '')
  if (!mayHaveInlineCards(raw)) {
    return {
      segments: raw.trim() ? [{ type: 'text', text: raw }] : [],
      issues: [],
      pending: false,
    }
  }
  const { masked, replacements } = maskNonCardCodeFences(raw)
  if (!mayHaveInlineCards(masked)) {
    return {
      segments: raw.trim() ? [{ type: 'text', text: raw }] : [],
      issues: [],
      pending: false,
    }
  }
  const parsed = parseReply(masked, options)
  if (!replacements.length) return parsed
  const topIssuesState = { changed: false }
  const restoredTopIssues = restoreMaskedValue(parsed.issues, replacements, topIssuesState)
  return {
    ...parsed,
    issues: restoredTopIssues,
    segments: parsed.segments.map((segment) => (
      segment.type === 'text'
        ? { ...segment, text: restoreMaskedText(segment.text, replacements) }
        : restoreMaskedCardSegment(segment, replacements)
    )),
  }
}

/**
 * Computes the deterministic message item ID matching backend persistence.
 */
export function inlineCardItemId(
  message: { id?: string; timestamp?: number } | null | undefined,
  messageIndex: number,
): string {
  if (typeof message?.id === 'string' && message.id.trim()) {
    return message.id.trim()
  }
  const ts = typeof message?.timestamp === 'number' && Number.isFinite(message.timestamp)
    ? Math.trunc(message.timestamp)
    : 0
  return `msg:${messageIndex}:${ts}`
}
