import {
  mayHaveInlineCards,
  parseReply,
  type ParsedReply,
  type ParseReplyOptions,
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
  return {
    ...parsed,
    segments: parsed.segments.map((segment) => (
      segment.type === 'text'
        ? { ...segment, text: restoreMaskedText(segment.text, replacements) }
        : segment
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
