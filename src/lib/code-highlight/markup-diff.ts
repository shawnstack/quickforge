import {
  createSink,
  matchAt,
  type CodeHighlightSegment,
  type CodeHighlightToken,
  type SegmentSink,
} from './shared'

const MARKDOWN_LIST_PATTERN = /(?:[-*+]|\d{1,9}\.)(?=[ \t])/y
const MARKDOWN_LINK_PATTERN = /\[[^\]\n]*\]\([^)\n]*\)/y
const MARKDOWN_STRONG_PATTERN = /\*\*(?!\s)[^*\n]+\*\*|__(?!\s)[^_\n]+__/y
const MARKDOWN_EMPHASIS_PATTERN = /\*(?![\s*])[^*\n]+\*|_(?![\s_])[^_\n]+_/y

export function tokenizeMarkdown(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let lineStart = true
  let indentedLine = false
  let lineIndent = false
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') {
      sink.push('\n', 'plain')
      lineStart = true
      indentedLine = false
      lineIndent = false
      i++
      continue
    }
    if (lineStart && (ch === ' ' || ch === '\t')) {
      let j = i + 1
      while (j < code.length && (code[j] === ' ' || code[j] === '\t')) j++
      const indent = code.slice(i, j)
      if (ch === '\t' || indent.length >= 4) indentedLine = true
      lineIndent = true
      sink.push(indent, 'plain')
      i = j
      continue
    }
    if (lineStart) {
      let lineEnd = code.indexOf('\n', i)
      if (lineEnd === -1) lineEnd = code.length
      const rest = code.slice(i, lineEnd)
      if (!lineIndent && /^#{1,6}( |$)/.test(rest)) {
        sink.push(rest, 'heading')
        i = lineEnd
        lineStart = false
        continue
      }
      if (rest.length > 0) {
        const underlineEnd = code.indexOf('\n', lineEnd + 1)
        const underline = code.slice(lineEnd + 1, underlineEnd === -1 ? code.length : underlineEnd)
        if (/^[=-]{2,}$/.test(underline)) {
          sink.push(rest, 'heading')
          sink.push('\n', 'plain')
          sink.push(underline, 'heading')
          if (underlineEnd === -1) {
            i = code.length
          } else {
            sink.push('\n', 'plain')
            i = underlineEnd + 1
          }
          lineStart = true
          indentedLine = false
          lineIndent = false
          continue
        }
      }
      if (/^(```|~~~)/.test(rest)) {
        sink.push(rest, 'punct')
        i = lineEnd
        lineStart = false
        continue
      }
      if (rest.includes('|') && rest.includes('-') && /^[|: \t-]+$/.test(rest)) {
        sink.push(rest, 'punct')
        i = lineEnd
        lineStart = false
        continue
      }
      if (!lineIndent && ch === '>') {
        sink.push('>', 'quote')
        lineStart = false
        i++
        continue
      }
      const marker = matchAt(MARKDOWN_LIST_PATTERN, code, i)
      if (marker) {
        sink.push(marker, 'list')
        lineStart = false
        i += marker.length
        continue
      }
      if (indentedLine) {
        sink.push(rest, 'code')
        i = lineEnd
        lineStart = false
        continue
      }
      lineStart = false
    }
    if (ch === '`') {
      let end = code.indexOf('`', i + 1)
      end = end === -1 ? code.length : end + 1
      sink.push(code.slice(i, end), 'code')
      i = end
      continue
    }
    if (ch === '[') {
      const link = matchAt(MARKDOWN_LINK_PATTERN, code, i)
      if (link) {
        const closeBracket = i + link.indexOf(']')
        const openParen = i + link.indexOf('(')
        sink.push('[', 'punct')
        sink.push(code.slice(i + 1, closeBracket), 'string')
        sink.push(']', 'punct')
        sink.push('(', 'punct')
        sink.push(code.slice(openParen + 1, i + link.length - 1), 'link')
        sink.push(')', 'punct')
        i += link.length
        continue
      }
      sink.push('[', 'punct')
      i++
      continue
    }
    if (ch === '*' || ch === '_') {
      const strong = matchAt(MARKDOWN_STRONG_PATTERN, code, i)
      if (strong) {
        sink.push(strong, 'strong')
        i += strong.length
        continue
      }
      const emphasis = matchAt(MARKDOWN_EMPHASIS_PATTERN, code, i)
      if (emphasis) {
        sink.push(emphasis, 'emphasis')
        i += emphasis.length
        continue
      }
    }
    let j = i
    while (
      j < code.length &&
      code[j] !== '\n' &&
      code[j] !== '`' &&
      code[j] !== '[' &&
      code[j] !== '*' &&
      code[j] !== '_'
    ) {
      j++
    }
    if (j === i) j = i + 1
    sink.push(code.slice(i, j), 'plain')
    i = j
  }
  return sink.segments
}

const DIFF_META_PATTERNS: readonly RegExp[] = [
  /^@@ +-\d+,\d+ +\+\d+,\d+ +@@/,
  /^\*\*\* +\d+,\d+ +\*\*\*\*$/,
  /^--- +\d+,\d+ +----$/,
]

const DIFF_COMMENT_ANCHORED = /^(?:index|---|\*\*\* |\+\+\+|diff --git)/
const DIFF_COMMENT_MIDLINE = /Index: |={3,}/
const DIFF_COMMENT_SEPARATOR = /^\*{15}$/

/** Pushes one diff line, reproducing the legacy whole-line rule semantics. */
function pushDiffLine(line: string, sink: SegmentSink) {
  for (const pattern of DIFF_META_PATTERNS) {
    const match = pattern.exec(line)
    if (match) {
      sink.push(match[0], 'number')
      sink.push(line.slice(match[0].length), 'plain')
      return
    }
  }
  if (DIFF_COMMENT_SEPARATOR.test(line)) {
    sink.push(line, 'comment')
    return
  }
  const anchored = DIFF_COMMENT_ANCHORED.test(line)
  const midline = anchored ? -1 : line.search(DIFF_COMMENT_MIDLINE)
  const commentStart = anchored ? 0 : midline
  if (commentStart >= 0) {
    sink.push(line.slice(0, commentStart), 'plain')
    sink.push(line.slice(commentStart), 'comment')
    return
  }
  const token: CodeHighlightToken = line.startsWith('+') || line.startsWith('!')
    ? 'addition'
    : line.startsWith('-')
      ? 'deletion'
      : 'plain'
  sink.push(line, token)
}

export function tokenizeDiff(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  while (i < code.length) {
    let end = code.indexOf('\n', i)
    const hasNewline = end !== -1
    if (!hasNewline) end = code.length
    pushDiffLine(code.slice(i, end), sink)
    if (hasNewline) sink.push('\n', 'plain')
    i = hasNewline ? end + 1 : end
  }
  return sink.segments
}
