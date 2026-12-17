import {
  cardHistorySummary,
  cardRecordPlainText,
  inlineCardDigest,
  mayHaveInlineCards,
  parseReply,
} from 'simple-intelligent-ui'

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/
const CARD_TAG_RE = /<card(?=[\s/>]|$)/gi

/**
 * Replaces `<card` tags inside non-`card` fenced code blocks with unique sentinels
 * so code examples (e.g. ```tsx <Card .../> ```) are never hijacked by parseReply.
 */
function maskNonCardCodeFences(source) {
  const normalized = String(source ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const replacements = []
  let fenceChar = null
  let fenceLen = 0
  let protectCurrentFence = false
  let tokenCounter = 0
  const prefix = '\uE000QFCARD'
  const suffix = '\uE001'

  const nextToken = (raw) => {
    let token = `${prefix}_${tokenCounter++}_${suffix}`
    while (normalized.includes(token)) {
      token = `${prefix}_${tokenCounter++}_${suffix}`
    }
    replacements.push([token, raw])
    return token
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!fenceChar) {
      const match = line.match(FENCE_OPEN_RE)
      if (match) {
        const marker = match[1]
        const info = match[2].trim().toLowerCase()
        const isExplicitCardFence = info === 'card'
        if (marker[0] === '`' && match[2].includes('`')) continue
        fenceChar = marker[0]
        fenceLen = marker.length
        protectCurrentFence = !isExplicitCardFence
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

function restoreMaskedText(text, replacements) {
  if (!replacements.length || !text) return text
  let restored = text
  for (const [token, raw] of replacements) {
    restored = restored.replaceAll(token, raw)
  }
  return restored
}

function restoreMaskedValue(value, replacements, state) {
  if (typeof value === 'string') {
    const restored = restoreMaskedText(value, replacements)
    if (restored !== value) state.changed = true
    return restored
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
    return arrayChanged ? next : value
  }
  if (value && typeof value === 'object') {
    let objectChanged = false
    const next = {}
    for (const [key, entry] of Object.entries(value)) {
      const entryState = { changed: false }
      const restored = restoreMaskedValue(entry, replacements, entryState)
      if (entryState.changed) {
        objectChanged = true
        state.changed = true
      }
      next[key] = restored
    }
    return objectChanged ? next : value
  }
  return value
}

function restoreMaskedCardSegment(segment, replacements) {
  const cardState = { changed: false }
  const restoredCard = restoreMaskedValue(segment.card, replacements, cardState)
  const issuesState = { changed: false }
  const restoredIssues = restoreMaskedValue(segment.issues, replacements, issuesState)
  if (!cardState.changed && !issuesState.changed) return segment
  const nextSegment = {
    ...segment,
    card: restoredCard,
    issues: restoredIssues,
    ...(cardState.changed ? { digest: inlineCardDigest(JSON.stringify(restoredCard)) } : {}),
  }
  if (Object.prototype.hasOwnProperty.call(segment, 'replyStreaming')) {
    Object.defineProperty(nextSegment, 'replyStreaming', { value: segment.replyStreaming })
  }
  return nextSegment
}

/**
 * Safely parses assistant reply text for inline `<card>` blocks while leaving
 * standard fenced code blocks untouched.
 */
export function parseSafeInlineCardReply(source, options = {}) {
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
 * Computes a deterministic message identifier shared between backend card persistence
 * and frontend inline card lookup.
 */
export function inlineCardItemId(message, messageIndex) {
  if (typeof message?.id === 'string' && message.id.trim()) {
    return message.id.trim()
  }
  const ts = Number.isFinite(message?.timestamp) ? Math.trunc(message.timestamp) : 0
  return `msg:${messageIndex}:${ts}`
}

/**
 * Extracts all text blocks from an assistant message content array.
 */
export function assistantMessageTextBlocks(message) {
  const content = message?.content
  if (typeof content === 'string') return content ? [content] : []
  if (!Array.isArray(content)) return []
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
}

/** Fast check for whether an assistant message may contain any `<card>` syntax. */
export function assistantMessageHasPotentialInlineCards(message) {
  if (message?.role !== 'assistant') return false
  return assistantMessageTextBlocks(message).some((text) => mayHaveInlineCards(text))
}

/** Normalizes a session object into its SQLite `(scope, projectId, sessionId)` key. */
export function sessionScopeTarget(session) {
  const scope = session?.scope === 'project' && session?.projectId ? 'project' : 'global'
  const projectId = scope === 'project' ? String(session.projectId) : ''
  return {
    scope,
    projectId,
    sessionId: String(session?.sessionId || ''),
  }
}

/**
 * Expands `<card>` blocks inside a message into readable plain text for
 * conversation compaction, preserving persisted user edits and submissions.
 */
export function formatMessageInlineCardsForCompaction(text, cardsForItem = []) {
  const raw = String(text ?? '')
  if (!mayHaveInlineCards(raw)) return raw
  const parsed = parseSafeInlineCardReply(raw, { streaming: false })
  let cardIndex = 0
  return parsed.segments.map((segment) => {
    if (segment.type === 'text') return segment.text
    const currentIndex = cardIndex
    cardIndex += 1
    const digest = segment.digest || inlineCardDigest(JSON.stringify(segment.card))
    const matched = cardsForItem.find((record) => (
      record?.source?.cardIndex === currentIndex && record?.source?.digest === digest
    ))
    if (matched) return cardRecordPlainText(matched)
    return cardHistorySummary(segment.card)
  }).filter(Boolean).join('\n\n')
}
