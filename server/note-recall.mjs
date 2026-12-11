export const MAX_RECENT_RECALLS = 5
export const MAX_PROMPT_HIGHLIGHTS = 15
export const MAX_PROMPT_HIGHLIGHTS_CHARS = 900

export const NOTE_SORT_MODES = Object.freeze([
  'activity',
  'recent_edit',
  'recent_recall',
  'most_recalled',
  'oldest',
])

const RECALL_META_BLOCK_PATTERN = /\n*<!--\s*recall-meta\s*\n([\s\S]*?)\n-->\s*$/

/** Format a timestamp as local `YYYY-MM-DD` for compact listing summaries. */
export function formatLocalDate(value = Date.now()) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Format a timestamp as local `YYYY-MM-DD HH:mm:ss` so recall footers and curator prompts share one clock. */
export function formatLocalDateTime(value = Date.now()) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (number) => String(number).padStart(2, '0')
  return `${formatLocalDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Parse a local `YYYY-MM-DD HH:mm:ss` timestamp back to epoch milliseconds for activity sorting. */
export function parseLocalDateTimeMs(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(value ?? '').trim())
  if (!match) return 0
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  )
  const time = date.getTime()
  return Number.isFinite(time) ? time : 0
}

/** Compute effective recency as max(last edited, last recalled) so hot older notes never fall off active lists. */
export function noteActivityAt(note) {
  const updatedAt = Number(note?.updatedAt) || 0
  const lastRecalledAt = parseLocalDateTimeMs(note?.recall?.lastRecalled)
  return Math.max(updatedAt, lastRecalledAt)
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Match a note against a project filter or preferred project name across front matter, title, and body. */
export function noteMatchesProject(note, projectName) {
  const needle = String(projectName ?? '').trim().toLowerCase()
  if (!needle) return false
  if (String(note?.project ?? '').trim().toLowerCase() === needle) return true
  const haystack = `${note?.title || ''}\n${note?.heading || ''}\n${note?.whenToUse || ''}\n${note?.content || ''}`.toLowerCase()
  if (/^[a-z0-9][a-z0-9._-]*$/.test(needle)) {
    return new RegExp(`(?<![a-z0-9_-])${escapeRegExp(needle)}(?![a-z0-9_-])`).test(haystack)
  }
  return haystack.includes(needle)
}

/** Build a bounded list of single-line highlight strings for system-prompt recall anchors. */
export function buildNoteHighlights(entries, {
  maxLines = MAX_PROMPT_HIGHLIGHTS,
  maxChars = MAX_PROMPT_HIGHLIGHTS_CHARS,
  format = (entry) => entry.title,
} = {}) {
  const highlights = []
  let usedChars = 0
  for (const entry of entries || []) {
    if (highlights.length >= maxLines) break
    const line = String(format(entry) || '').replace(/\s+/g, ' ').trim()
    if (!line) continue
    const addedChars = line.length + (highlights.length > 0 ? 1 : 0)
    if (highlights.length > 0 && usedChars + addedChars > maxChars) break
    highlights.push(line)
    usedChars += addedChars
  }
  return highlights
}

/** Check whether a note already ends with a system-maintained recall footer. */
export function hasRecallMeta(content) {
  return RECALL_META_BLOCK_PATTERN.test(String(content ?? '').replace(/\r\n/g, '\n'))
}

/** Remove the trailing recall footer from note content while leaving the note body intact. */
export function stripRecallMeta(content) {
  return String(content ?? '').replace(/\r\n/g, '\n').replace(RECALL_META_BLOCK_PATTERN, '').trimEnd()
}

/** Parse the trailing `<!-- recall-meta ... -->` footer into structured usage counters. */
export function parseRecallMeta(content) {
  const normalized = String(content ?? '').replace(/\r\n/g, '\n')
  const match = RECALL_META_BLOCK_PATTERN.exec(normalized)
  if (!match) return { calls: 0, lastRecalled: null, recentRecalls: [] }

  let calls = 0
  let lastRecalled = null
  let recentRecalls = []

  for (const rawLine of match[1].split('\n')) {
    const colonIndex = rawLine.indexOf(':')
    if (colonIndex <= 0) continue
    const key = rawLine.slice(0, colonIndex).trim().toLowerCase()
    const value = rawLine.slice(colonIndex + 1).trim()
    if (key === 'calls') {
      const parsed = Math.trunc(Number(value))
      if (Number.isFinite(parsed) && parsed > 0) calls = parsed
    } else if (key === 'last_recalled') {
      if (value && value.toLowerCase() !== 'never') lastRecalled = value
    } else if (key === 'recent_recalls') {
      recentRecalls = value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item && item.toLowerCase() !== 'never')
    }
  }

  if (lastRecalled && recentRecalls.at(-1) !== lastRecalled) {
    recentRecalls = [...recentRecalls, lastRecalled]
  }
  if (recentRecalls.length > MAX_RECENT_RECALLS) {
    recentRecalls = recentRecalls.slice(-MAX_RECENT_RECALLS)
  }
  if (!lastRecalled && recentRecalls.length > 0) {
    lastRecalled = recentRecalls.at(-1)
  }
  if (calls < recentRecalls.length) {
    calls = recentRecalls.length
  }
  if (calls === 0 && lastRecalled) {
    calls = 1
  }

  return { calls, lastRecalled, recentRecalls }
}

/** Render recall counters as the standardized HTML-comment footer appended to notes. */
export function formatRecallMeta(meta) {
  if (!meta) return ''
  const recent = Array.isArray(meta.recentRecalls)
    ? meta.recentRecalls.map((item) => String(item ?? '').trim()).filter(Boolean).slice(-MAX_RECENT_RECALLS)
    : []
  const lastRecalled = (typeof meta.lastRecalled === 'string' && meta.lastRecalled.trim()) || recent.at(-1) || null
  const calls = Math.max(Math.trunc(Number(meta.calls) || 0), recent.length, lastRecalled ? 1 : 0)
  if (calls <= 0 || !lastRecalled) return ''
  const timeline = recent.length > 0 ? recent : [lastRecalled]
  return [
    '<!-- recall-meta',
    `calls: ${calls}`,
    `last_recalled: ${lastRecalled}`,
    `recent_recalls: ${timeline.join(', ')}`,
    '-->',
  ].join('\n')
}

/** Combine two recall footers without losing counts or newer timestamps on overwrite. */
export function mergeRecallMeta(existing, incoming) {
  const hasExisting = Boolean(existing && (existing.calls > 0 || existing.lastRecalled))
  const hasIncoming = Boolean(incoming && (incoming.calls > 0 || incoming.lastRecalled))
  if (!hasExisting && !hasIncoming) return null
  if (!hasIncoming) return existing
  if (!hasExisting) return incoming

  const counts = new Map()
  for (const stamp of existing.recentRecalls || []) {
    counts.set(stamp, (counts.get(stamp) || 0) + 1)
  }
  const incomingCounts = new Map()
  for (const stamp of incoming.recentRecalls || []) {
    incomingCounts.set(stamp, (incomingCounts.get(stamp) || 0) + 1)
  }
  const stamps = [...new Set([...counts.keys(), ...incomingCounts.keys()])].sort()
  const combined = []
  for (const stamp of stamps) {
    const repeat = Math.max(counts.get(stamp) || 0, incomingCounts.get(stamp) || 0)
    for (let index = 0; index < repeat; index += 1) combined.push(stamp)
  }
  const recentRecalls = combined.slice(-MAX_RECENT_RECALLS)
  const candidates = [existing.lastRecalled, incoming.lastRecalled, recentRecalls.at(-1)].filter(Boolean).sort()
  const lastRecalled = candidates.at(-1) || null
  return {
    calls: Math.max(existing.calls || 0, incoming.calls || 0, recentRecalls.length),
    lastRecalled,
    recentRecalls,
  }
}

/** Filter notes by optional project tag and multi-token keyword query. */
export function filterNotes(notes, { query = '', project = '' } = {}) {
  const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const projectFilter = String(project ?? '').trim()
  return notes.filter((note) => {
    if (projectFilter && !noteMatchesProject(note, projectFilter)) return false
    if (tokens.length === 0) return true
    const searchable = `${note.title}\n${note.heading}\n${note.whenToUse}\n${note.project}\n${note.content}`.toLowerCase()
    return tokens.every((token) => searchable.includes(token))
  })
}

/** Sort notes by effective activity, edit time, recall time, recall count, or oldest-first. */
export function sortNotes(notes, { sort = 'activity', preferredProject = '' } = {}) {
  const normalizedSort = NOTE_SORT_MODES.includes(sort) ? sort : 'activity'
  const preferred = String(preferredProject ?? '').trim()
  return [...notes].sort((left, right) => {
    if (preferred && normalizedSort === 'activity') {
      const leftMatch = noteMatchesProject(left, preferred) ? 1 : 0
      const rightMatch = noteMatchesProject(right, preferred) ? 1 : 0
      if (leftMatch !== rightMatch) return rightMatch - leftMatch
    }
    if (normalizedSort === 'recent_edit') return right.updatedAt - left.updatedAt
    if (normalizedSort === 'recent_recall') {
      const diff = parseLocalDateTimeMs(right.recall?.lastRecalled) - parseLocalDateTimeMs(left.recall?.lastRecalled)
      return diff || ((right.recall?.calls || 0) - (left.recall?.calls || 0)) || (right.updatedAt - left.updatedAt)
    }
    if (normalizedSort === 'most_recalled') {
      const diff = (right.recall?.calls || 0) - (left.recall?.calls || 0)
      return diff || (parseLocalDateTimeMs(right.recall?.lastRecalled) - parseLocalDateTimeMs(left.recall?.lastRecalled)) || (right.updatedAt - left.updatedAt)
    }
    if (normalizedSort === 'oldest') {
      return noteActivityAt(left) - noteActivityAt(right) || (left.updatedAt - right.updatedAt)
    }
    return noteActivityAt(right) - noteActivityAt(left) || (right.updatedAt - left.updatedAt)
  })
}

/** Attach a recall footer to note content, replacing any prior footer. */
export function withRecallMeta(content, meta) {
  const body = stripRecallMeta(content)
  const footer = formatRecallMeta(meta)
  return footer ? `${body}\n\n${footer}` : body
}
