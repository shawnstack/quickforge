export type CodeHighlightToken =
  | 'comment'
  | 'code'
  | 'string'
  | 'keyword'
  | 'number'
  | 'function'
  | 'builtin'
  | 'property'
  | 'punct'
  | 'tag'
  | 'attr'
  | 'heading'
  | 'list'
  | 'quote'
  | 'link'
  | 'strong'
  | 'emphasis'
  | 'addition'
  | 'deletion'
  | 'plain'

export type CodeHighlightSegment = { text: string; token: CodeHighlightToken }

export type SegmentSink = ReturnType<typeof createSink>

/** Segment sink that merges adjacent same-token runs to emit fewer DOM spans. */
export function createSink() {
  const segments: CodeHighlightSegment[] = []
  return {
    segments,
    push(text: string, token: CodeHighlightToken) {
      if (!text) return
      const last = segments[segments.length - 1]
      if (last && last.token === token) last.text += text
      else segments.push({ text, token })
    },
  }
}

export function isSpace(ch: string) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
}

export function isIdentStart(ch: string | undefined) {
  if (!ch) return false
  return ch === '_' || ch === '$' || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')
}

/** Match a sticky regex exactly at `index`; returns '' when it does not match. */
export function matchAt(pattern: RegExp, code: string, index: number): string {
  pattern.lastIndex = index
  return pattern.exec(code)?.[0] ?? ''
}

/**
 * Scan a quoted literal starting at `start` (the opening quote). Non-multiline
 * strings stop at a newline so a stray quote cannot swallow the rest of the block.
 */
export function scanQuoted(
  code: string,
  start: number,
  quote: string,
  escapes: boolean,
  multiline: boolean,
  escapeChar = '\\',
): number {
  let i = start + 1
  while (i < code.length) {
    const ch = code[i]
    if (escapes && ch === escapeChar) {
      i += 2
      continue
    }
    if (ch === quote) return i + 1
    if (!multiline && ch === '\n') return i
    i++
  }
  return code.length
}

/** SQL/YAML single-quote scan where the escape is a doubled quote (''). */
export function scanDoubledQuote(code: string, start: number, quote: string): number {
  let i = start + 1
  while (i < code.length) {
    if (code.startsWith(quote + quote, i)) {
      i += 2
      continue
    }
    if (code[i] === quote) return i + 1
    i++
  }
  return code.length
}

/** Index of the delimiter matching `code[openIndex]`; strings are skipped. */
export function findMatching(code: string, openIndex: number, open: string, close: string): number {
  let depth = 0
  let i = openIndex
  while (i < code.length) {
    const ch = code[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      i = scanQuoted(code, i, ch, true, true)
      continue
    }
    if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}

export function wordSet(words: string): Set<string> {
  return new Set(words.split(/\s+/).filter(Boolean))
}

export const IDENT_PATTERN = /[A-Za-z_$][A-Za-z0-9_$]*/y
export const WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/y
export const NUMBER_PATTERN = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.[\d_]*|\.\d[\d_]*|\d[\d_]*)(?:[eE][+-]?\d+)?)/y
export const NUMBER_SUFFIX_PATTERN = /(?:ull|llu|usize|isize|u64|u32|u16|u8|i64|i32|i16|i8|f64|f32|f16|ul|lu|ll|[nNuUlLfFjz])/y
export const PLAIN_NUMBER_PATTERN = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y
export const SHELL_VAR_PATTERN = /\$(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@#?*!$-]|\{[^}\n]*\})/y
