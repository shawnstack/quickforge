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

const WRAPPER_PAIRS = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['「', '」'],
  ['『', '』'],
  ['【', '】'],
  ['[', ']'],
  ['“', '”'],
  ['‘', '’'],
]

function stripPairedWrappers(text) {
  let current = text
  while (current.length >= 2) {
    let matched = false
    for (const [open, close] of WRAPPER_PAIRS) {
      if (current.startsWith(open) && current.endsWith(close)) {
        const inner = current.slice(open.length, current.length - close.length)
        if (!inner.includes(close)) {
          current = inner.trim()
          matched = true
          break
        }
      }
    }
    if (!matched) break
  }
  return current
}

/** Normalize a single candidate line from a <next> trailer or sidecar model response. */
export function normalizeIntentLine(rawLine) {
  if (typeof rawLine !== 'string') return ''
  const withoutPrefix = rawLine
    .trim()
    .replace(/^(?:[-*•·]+|\d+[.)、])\s*/, '')
  const cleaned = stripPairedWrappers(withoutPrefix)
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

/** Collect balanced Markdown inline code spans (`...`) so literal tags in backticks are ignored. */
function findInlineCodeSpans(text) {
  const spans = []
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

function isInsideSpans(spans, index) {
  for (const span of spans) {
    if (index < span.start) return false
    if (index < span.end) return true
  }
  return false
}

function isAtLineStart(text, index) {
  let cursor = index - 1
  while (cursor >= 0 && (text[cursor] === ' ' || text[cursor] === '\t')) {
    cursor -= 1
  }
  return cursor < 0 || text[cursor] === '\n' || text[cursor] === '\r'
}

function hasTagOutsideSpans(lower, tag, fromIndex, toIndex, spans) {
  let cursor = fromIndex
  while (cursor < toIndex) {
    const idx = lower.indexOf(tag, cursor)
    if (idx === -1 || idx >= toIndex) return false
    if (!isInsideSpans(spans, idx)) return true
    cursor = idx + tag.length
  }
  return false
}

function findLastLineStartOpenTag(text, lower, beforeIndex, spans) {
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

function trimTrailingWhitespaceEnd(text, end) {
  let cursor = end
  while (cursor > 0 && /\s/.test(text[cursor - 1])) {
    cursor -= 1
  }
  return cursor
}

/** Find a trailing partial opening tag prefix (e.g. "<", "<ne", "<next") at line start during streaming. */
function findTrailingLineStartPartialOpenTagStart(text, spans) {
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
 * Strip trailing <next>...</next> blocks outside Markdown code fences and inline code spans,
 * and return parsed items. Only matches line-start tags at the very end of the message so prose
 * references to <next> are never truncated.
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

  const lastRange = outsideRanges[outsideRanges.length - 1]
  if (lastRange.end !== source.length) {
    return { text: source, items: [], changed: false }
  }

  const tail = source.slice(lastRange.start)
  const lower = tail.toLowerCase()
  const inlineCodeSpans = findInlineCodeSpans(tail)

  let effectiveEnd = trimTrailingWhitespaceEnd(tail, tail.length)
  let cutStart = -1
  let lastBlockBody = ''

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
    if (cutStart === -1) {
      lastBlockBody = tail.slice(bodyStart, closeStart)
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

  if (cutStart === -1) {
    return { text: source, items: [], changed: false }
  }

  const cleanedText = source.slice(0, lastRange.start + cutStart).replace(/\s+$/, '')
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
