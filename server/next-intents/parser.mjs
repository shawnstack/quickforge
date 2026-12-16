const MAX_NEXT_INTENT_ITEMS = 3
const MAX_NEXT_INTENT_CHARS = 80
const OPEN_TAG = '<next>'
const CLOSE_TAG = '</next>'

/** Locate character spans outside fenced Markdown code blocks so examples of <next> are untouched. */
function findOutsideCodeFenceRanges(source) {
  const ranges = []
  let activeFenceChar = null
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

/** Normalize a single candidate line from a <next> trailer or sidecar model response. */
export function normalizeIntentLine(rawLine) {
  if (typeof rawLine !== 'string') return ''
  const cleaned = rawLine
    .trim()
    .replace(/^(?:[-*•·]+|\d+[.)、])\s*/, '')
    .replace(/^["'`「『【[]+|["'`」』】\]]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  if (/^(?:none|null|n\/a|无|没有)$/i.test(cleaned)) return ''
  return cleaned.length > MAX_NEXT_INTENT_CHARS ? cleaned.slice(0, MAX_NEXT_INTENT_CHARS).trim() : cleaned
}

/** Parse newline-delimited intent lines into deduplicated model intent items. */
export function parseNextIntentLines(rawBody, { source = 'model', maxItems = MAX_NEXT_INTENT_ITEMS } = {}) {
  if (typeof rawBody !== 'string' || !rawBody.trim()) return []
  const items = []
  const seen = new Set()
  const lines = rawBody.split(/\r?\n/)
  for (const rawLine of lines) {
    const label = normalizeIntentLine(rawLine)
    if (!label) continue
    const dedupeKey = label.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const isCommand = label.startsWith('/') && !/\s/.test(label)
    items.push({
      id: `${source}-${items.length + 1}`,
      label,
      prompt: label,
      kind: isCommand ? 'command' : 'followup',
      source,
    })
    if (items.length >= maxItems) break
  }
  return items
}

/** Find a trailing partial opening tag prefix (e.g. "<", "<ne", "<next") at the end of a streaming chunk. */
function findTrailingPartialOpenTagStart(text, minStart) {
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
 * Strip <next>...</next> trailer blocks outside Markdown code fences and return parsed items.
 * When streaming is true, also masks an unclosed <next> block or partial "<next" prefix at the tail.
 */
export function stripNextIntentsFromText(source, { streaming = false } = {}) {
  if (typeof source !== 'string' || !source) {
    return { text: typeof source === 'string' ? source : '', items: [], changed: false }
  }
  if (!source.includes('<')) {
    return { text: source, items: [], changed: false }
  }

  const outsideRanges = findOutsideCodeFenceRanges(source)
  if (outsideRanges.length === 0) {
    return { text: source, items: [], changed: false }
  }

  const removals = []
  let lastBlockBody = ''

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
        lastBlockBody = slice.slice(bodyStart, closeIdx)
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

  if (removals.length === 0) {
    return { text: source, items: [], changed: false }
  }

  let rebuilt = ''
  let prev = 0
  for (const removal of removals) {
    if (removal.start > prev) rebuilt += source.slice(prev, removal.start)
    prev = Math.max(prev, removal.end)
  }
  if (prev < source.length) rebuilt += source.slice(prev)

  const cleanedText = rebuilt.replace(/\s+$/, '')
  const items = parseNextIntentLines(lastBlockBody, { source: 'model' })
  return {
    text: cleanedText,
    items,
    changed: cleanedText !== source || items.length > 0,
  }
}

/** Strip <next> trailers from an assistant message's content without mutating the original object. */
export function extractNextIntentsFromMessage(message) {
  if (!message || message.role !== 'assistant') {
    return { changed: false, content: message?.content, items: [] }
  }
  const content = message.content
  if (typeof content === 'string') {
    const parsed = stripNextIntentsFromText(content, { streaming: false })
    return { changed: parsed.changed, content: parsed.text, items: parsed.items }
  }
  if (!Array.isArray(content)) {
    return { changed: false, content, items: [] }
  }

  let changed = false
  let extractedItems = []
  const nextContent = []

  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.includes('<')) {
      const parsed = stripNextIntentsFromText(block.text, { streaming: false })
      if (parsed.changed) {
        changed = true
        if (parsed.items.length > 0) extractedItems = parsed.items
        if (parsed.text.trim() !== '') {
          nextContent.push({ ...block, text: parsed.text })
        }
        continue
      }
    }
    nextContent.push(block)
  }

  if (!changed) {
    return { changed: false, content, items: [] }
  }

  const finalContent = nextContent.length > 0 ? nextContent : [{ type: 'text', text: '' }]
  return { changed: true, content: finalContent, items: extractedItems }
}

/** Return a copy of an assistant message with any residual <next> trailers removed before LLM submission. */
export function stripNextIntentsFromMessageForLlm(message) {
  if (!message || message.role !== 'assistant') return message
  const extracted = extractNextIntentsFromMessage(message)
  if (!extracted.changed) return message
  return { ...message, content: extracted.content }
}
