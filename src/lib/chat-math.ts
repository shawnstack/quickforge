import type { Element, ElementContent, Parent, Root, RootContent } from 'hast'
import { ContentCache, memoizeContent } from '@/lib/render-cache'

export type MathToken = { latex: string; display: boolean }
export type MathTokenMap = Map<string, MathToken>
export type PreprocessedMath = { content: string; tokens: MathTokenMap }

const INLINE_OPEN = '\\('
const INLINE_CLOSE = '\\)'
const DISPLAY_OPEN = '\\['
const DISPLAY_CLOSE = '\\]'

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/
const INDENTED_CODE_RE = /^(?: {4}|\t)/
const STANDALONE_BLOCK_PREFIX_RE = /^(?: {0,3}>[ \t]*)* {0,3}$/
const BLOCKQUOTE_LINE_PREFIX_RE = /^ {0,3}(?:>[ \t]?)+/gm

const INLINE_TOKEN_PREFIX = 'QFMTHI'
const DISPLAY_TOKEN_PREFIX = 'QFMTHB'

function makeToken(latex: string, display: boolean, tokens: MathTokenMap): string {
  const id = `${display ? DISPLAY_TOKEN_PREFIX : INLINE_TOKEN_PREFIX}${tokens.size.toString(16).padStart(4, '0')}`
  tokens.set(id, { latex, display })
  return id
}

function isBlank(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9'
}

type LineRun = { code: boolean; lines: string[] }

/**
 * Split content into runs of code lines (fenced blocks — tracked by fence
 * marker and length — and CommonMark indented code blocks starting at block
 * boundaries) and prose lines. Indented lines continuing a prose or display
 * math block (e.g. 4-space lines inside `$$\n\begin{aligned}...\end{aligned}\n$$`)
 * remain prose so math delimiters are not split across runs.
 */
function classifyLines(content: string): LineRun[] {
  const runs: LineRun[] = []
  let fence: { marker: string; length: number } | null = null
  let atBlockBoundary = true
  let inIndentedCode = false
  for (const line of content.split('\n')) {
    let code: boolean
    if (fence) {
      code = true
      const close = FENCE_CLOSE_RE.exec(line)
      if (close && close[1][0] === fence.marker && close[1].length >= fence.length) {
        fence = null
        atBlockBoundary = true
      }
      inIndentedCode = false
    } else {
      const open = FENCE_OPEN_RE.exec(line)
      if (open && (open[1][0] === '~' || !open[2].includes('`'))) {
        fence = { marker: open[1][0], length: open[1].length }
        code = true
        atBlockBoundary = false
        inIndentedCode = false
      } else if (line.trim() === '') {
        code = false
        atBlockBoundary = true
        inIndentedCode = false
      } else if ((atBlockBoundary || inIndentedCode) && INDENTED_CODE_RE.test(line)) {
        code = true
        atBlockBoundary = false
        inIndentedCode = true
      } else {
        code = false
        atBlockBoundary = false
        inIndentedCode = false
      }
    }
    const last = runs[runs.length - 1]
    if (last && last.code === code) last.lines.push(line)
    else runs.push({ code, lines: [line] })
  }
  return runs
}

/** Find the end index of an inline code span starting at a backtick (same line). */
function findInlineCodeEnd(text: string, start: number): number {
  let length = 1
  while (text[start + length] === '`') length++
  const lineEnd = text.indexOf('\n', start + length)
  const limit = lineEnd === -1 ? text.length : lineEnd
  let j = start + length
  while (j < limit) {
    if (text[j] === '`') {
      let runLength = 1
      while (text[j + runLength] === '`') runLength++
      if (runLength === length) return j + runLength
      j += runLength
    } else {
      j++
    }
  }
  return start + length
}

/**
 * Skip bare Markdown link destinations (`](https://...)`) so URLs containing
 * `$` are never misinterpreted as math delimiters, while prose like
 * `[说明](公式 $x^2$ 的推导)` (which contains whitespace and is not a bare URL)
 * is still scanned normally.
 */
function findMarkdownLinkDestEnd(text: string, start: number): number {
  if (text[start] !== ']' || text[start + 1] !== '(') return -1
  let depth = 1
  let j = start + 2
  while (j < text.length) {
    const ch = text[j]
    if (isBlank(ch)) return -1
    if (ch === '\\' && j + 1 < text.length) {
      j += 2
      continue
    }
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) return j + 1
    }
    j++
  }
  return -1
}

/**
 * Return the line prefix before `$$` when the opening `$$` occupies its own
 * line (allowing optional indentation or blockquote `>` prefixes), or `null`
 * for inline/same-line `$$` openings.
 */
function findStandaloneBlockPrefix(text: string, openIndex: number): string | null {
  const lineStart = text.lastIndexOf('\n', openIndex - 1) + 1
  const prefix = text.slice(lineStart, openIndex)
  if (!STANDALONE_BLOCK_PREFIX_RE.test(prefix)) return null
  let j = openIndex + 2
  while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) j++
  if (j < text.length && text[j] !== '\n') return null
  return prefix
}

function hasBlankLineAt(text: string, index: number): boolean {
  if (text[index] !== '\n') return false
  let j = index + 1
  while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) j++
  return j < text.length && text[j] === '\n'
}

/**
 * Match `$$...$$` display math before Markdown parsing so internal `_`, `*`,
 * `\\`, `\;`, `<...>` or `|` are preserved verbatim for KaTeX. Standalone
 * multi-line blocks (`$$\n...\n$$`) may span lines and strip blockquote `>`
 * prefixes; inline `$$...$$` stops at blank lines so an unclosed `$$` cannot
 * swallow subsequent paragraphs. Unescaped single `$` inside aborts matching.
 */
function findDoubleDollarMath(text: string, openIndex: number): { end: number; latex: string } | null {
  const standalonePrefix = findStandaloneBlockPrefix(text, openIndex)
  let j = openIndex + 2
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\\' && j + 1 < text.length && text[j + 1] !== '\n' && text[j + 1] !== '\r') {
      j += 2
      continue
    }
    if (standalonePrefix === null && ch === '\n' && hasBlankLineAt(text, j)) return null
    if (ch === '$') {
      if (text[j + 1] === '$') {
        let raw = text.slice(openIndex + 2, j)
        if (standalonePrefix && standalonePrefix.includes('>')) {
          raw = raw.replace(BLOCKQUOTE_LINE_PREFIX_RE, '')
        }
        const latex = raw.trim()
        if (!latex) return null
        return { end: j + 2, latex }
      }
      return null
    }
    j++
  }
  return null
}

/**
 * Match `$...$` inline math before Markdown parsing. Guards keep currency
 * prose (`价格 $5 和 $6 之间`, `$5-$6`) literal: no line break inside, opening
 * `$` is not followed by whitespace or `$`, closing `$` is not preceded by
 * whitespace nor followed by `$` or a digit. Escaped `\$` inside math stays
 * literal and does not terminate the span early.
 */
function findSingleDollarMath(text: string, openIndex: number): { end: number; latex: string } | null {
  const first = text[openIndex + 1]
  if (first === undefined || first === '$' || isBlank(first)) return null
  let j = openIndex + 1
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\n' || ch === '\r') return null
    if (ch === '\\' && j + 1 < text.length && text[j + 1] !== '\n' && text[j + 1] !== '\r') {
      j += 2
      continue
    }
    if (ch === '$') {
      if (isBlank(text[j - 1])) return null
      if (text[j + 1] === '$' || isDigit(text[j + 1])) return null
      return { end: j + 1, latex: text.slice(openIndex + 1, j) }
    }
    j++
  }
  return null
}

/**
 * Replace `\(...\)`, `\[...\]`, `$$...$$` and `$...$` with placeholder tokens
 * prior to Markdown parsing, skipping inline code spans, bare link targets and
 * backslash-escaped `\$`.
 */
function replaceDelimitersInRun(text: string, tokens: MathTokenMap): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '`') {
      const end = findInlineCodeEnd(text, i)
      out += text.slice(i, end)
      i = end
      continue
    }
    if (ch === ']') {
      const destEnd = findMarkdownLinkDestEnd(text, i)
      if (destEnd !== -1) {
        out += text.slice(i, destEnd)
        i = destEnd
        continue
      }
    }
    if (ch === '\\') {
      const next = text[i + 1]
      if (next === '\\' || next === '$') {
        out += text.slice(i, i + 2)
        i += 2
        continue
      }
      if (text.startsWith(INLINE_OPEN, i)) {
        const close = text.indexOf(INLINE_CLOSE, i + INLINE_OPEN.length)
        if (close !== -1) {
          out += makeToken(text.slice(i + INLINE_OPEN.length, close), false, tokens)
          i = close + INLINE_CLOSE.length
          continue
        }
      }
      if (text.startsWith(DISPLAY_OPEN, i)) {
        const close = text.indexOf(DISPLAY_CLOSE, i + DISPLAY_OPEN.length)
        if (close !== -1) {
          out += makeToken(text.slice(i + DISPLAY_OPEN.length, close), true, tokens)
          i = close + DISPLAY_CLOSE.length
          continue
        }
      }
    }
    if (ch === '$') {
      if (text[i + 1] === '$') {
        const block = findDoubleDollarMath(text, i)
        if (block) {
          out += makeToken(block.latex, true, tokens)
          i = block.end
          continue
        }
        let end = i + 2
        while (text[end] === '$') end++
        out += text.slice(i, end)
        i = end
        continue
      }
      const inline = findSingleDollarMath(text, i)
      if (inline) {
        out += makeToken(inline.latex, false, tokens)
        i = inline.end
        continue
      }
    }
    out += ch
    i++
  }
  return out
}

const preprocessedMathCache = new ContentCache<PreprocessedMath>(500, 4 * 1024 * 1024)

/**
 * Preprocess Markdown content for math rendering. Inline math (`\(...\)`,
 * `$...$`) becomes an inline placeholder token and display math (`\[...\]`,
 * `$$...$$`) becomes a display token; the returned map holds the verbatim
 * LaTeX for each token and must be passed to `rehypeQfMath`.
 *
 * `cacheable` is false for in-flight streaming content: every frame produces a
 * new content string, and caching those intermediates would retain one token
 * map per frame for the whole answer. Finalized content is cached once.
 */
export function preprocessLatexDelimiters(content: string, cacheable = true): PreprocessedMath {
  const compute = () => {
    const tokens: MathTokenMap = new Map()
    const processed = classifyLines(content)
      .map((run) => (run.code ? run.lines.join('\n') : replaceDelimitersInRun(run.lines.join('\n'), tokens)))
      .join('\n')
    return { content: processed, tokens }
  }
  return cacheable ? memoizeContent(preprocessedMathCache, [content], compute) : compute()
}

/** 清空预处理缓存（测试隔离与内容规模突增后的手工回收）。 */
export function clearPreprocessedMathCache(): void {
  preprocessedMathCache.clear()
}

type MathHit = { start: number; end: number; latex: string; display: boolean }

const MATH_TOKEN_RE = /QFMTH([IB])[0-9a-f]+/g

function findTokenHit(value: string, from: number, tokens: MathTokenMap): MathHit | null {
  if (tokens.size === 0) return null
  MATH_TOKEN_RE.lastIndex = from
  let match: RegExpExecArray | null
  while ((match = MATH_TOKEN_RE.exec(value)) !== null) {
    const token = tokens.get(match[0])
    if (token) {
      return { start: match.index, end: match.index + match[0].length, latex: token.latex, display: token.display }
    }
  }
  return null
}

type MathPart = { latex: string; display: boolean }
type TextPart = { text: string }

function splitByMath(value: string, tokens: MathTokenMap): Array<MathPart | TextPart> {
  const parts: Array<MathPart | TextPart> = []
  let pos = 0
  while (pos < value.length) {
    const hit = findTokenHit(value, pos, tokens)
    if (!hit) break
    if (hit.start > pos) parts.push({ text: value.slice(pos, hit.start) })
    parts.push({ latex: hit.latex, display: hit.display })
    pos = hit.end
  }
  if (pos < value.length) parts.push({ text: value.slice(pos) })
  return parts
}

function mathElement(latex: string, display: boolean): Element {
  const properties = { latex, display } as unknown as Element['properties']
  return { type: 'element', tagName: 'qf-math', properties, children: [] }
}

/** Code subtrees keep their text verbatim — no math rewriting inside them. */
function isCodeElement(node: Parent): boolean {
  if (node.type !== 'element') return false
  const element = node as Element
  return element.tagName === 'code' || element.tagName === 'pre'
}

function transformTextNodes(parent: Parent, tokens: MathTokenMap): void {
  if (isCodeElement(parent)) return
  let rebuilt: Parent['children'] | null = null
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i]
    if (child.type === 'text') {
      const parts = splitByMath(child.value, tokens)
      if (parts.length !== 1 || !('text' in parts[0])) {
        if (!rebuilt) rebuilt = parent.children.slice(0, i)
        for (const part of parts) {
          if ('text' in part) rebuilt.push({ type: 'text', value: part.text })
          else rebuilt.push(mathElement(part.latex, part.display))
        }
        continue
      }
    }
    if (rebuilt) rebuilt.push(child)
  }
  if (rebuilt) parent.children = rebuilt
  for (const child of parent.children) {
    if ('children' in child && child.children.length > 0) transformTextNodes(child as Parent, tokens)
  }
}

/** Display math is emitted at block level, so it must never nest in a `p`. */
function isDisplayMathElement(node: RootContent): node is Element {
  return (
    node.type === 'element' &&
    node.tagName === 'qf-math' &&
    (node.properties as unknown as { display?: unknown } | undefined)?.display === true
  )
}

/**
 * Split a paragraph that mixes display math with other content into the
 * legacy shape — `<p>a </p><qf-math display><p> b</p>` — and replace a
 * paragraph holding nothing but display math by that element. Returns `null`
 * for paragraphs without display math, which are left untouched.
 * Whitespace-only text groups are dropped, matching the old renderer, which
 * emitted no empty paragraph for `$$x$$` on its own line.
 */
function splitParagraphDisplayMath(paragraph: Element): RootContent[] | null {
  const group: ElementContent[] = []
  const parts: RootContent[] = []
  let displayMath = false
  const flushGroup = () => {
    if (group.length === 0) return
    if (!group.every((node) => node.type === 'text' && node.value.trim() === '')) {
      parts.push({ type: 'element', tagName: 'p', properties: paragraph.properties, children: [...group] })
    }
    group.length = 0
  }
  for (const child of paragraph.children) {
    if (isDisplayMathElement(child)) {
      displayMath = true
      flushGroup()
      parts.push(child)
      continue
    }
    group.push(child)
  }
  flushGroup()
  return displayMath ? parts : null
}

/**
 * Legacy parity: the old marked block extension emitted display math at block
 * level, so display math must not render as a `div` nested inside a `p`
 * (invalid nesting plus React's DOM-nesting warning).
 */
function splitDisplayMathParagraphs(parent: Parent): void {
  const children = parent.children
  let rebuilt: RootContent[] | null = null
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.type === 'element' && child.tagName === 'p') {
      const parts = splitParagraphDisplayMath(child)
      if (parts) {
        if (!rebuilt) rebuilt = children.slice(0, i)
        rebuilt.push(...parts)
        continue
      }
    }
    if (rebuilt) rebuilt.push(child)
  }
  if (rebuilt) parent.children = rebuilt
  for (const child of parent.children) {
    if ('children' in child && child.children.length > 0) splitDisplayMathParagraphs(child as Parent)
  }
}

export type RehypeQfMathOptions = { tokens: MathTokenMap }

/**
 * Rehype plugin for the Markdown math pipeline. Pass the token map returned by
 * `preprocessLatexDelimiters` so math placeholders can be resolved back to
 * their verbatim LaTeX source.
 */
export function rehypeQfMath({ tokens }: RehypeQfMathOptions) {
  return (tree: Root) => {
    if (tokens.size === 0) return
    transformTextNodes(tree, tokens)
    splitDisplayMathParagraphs(tree)
  }
}
