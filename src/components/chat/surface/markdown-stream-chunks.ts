export type StreamingMarkdownChunks = {
  blocks: string[]
  tail: string
}

const MIN_CHUNK_CHARS = 240
const MAX_CANDIDATES = 12

type FenceRange = { start: number; end: number }

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/

/**
 * 扫描围栏代码块区间 `[start, end)`。
 *
 * 未闭合的围栏一直延伸到内容末尾——这正是「围栏内的空行不能当切分点」需要的
 * 语义：切在围栏中间会得到两段语法都错的内容。
 */
function scanFences(content: string): FenceRange[] {
  const ranges: FenceRange[] = []
  let openAt = -1
  let openMarker = ''
  let lineStart = 0
  while (lineStart <= content.length) {
    let lineEnd = content.indexOf('\n', lineStart)
    if (lineEnd < 0) lineEnd = content.length
    const line = content.slice(lineStart, lineEnd)
    const match = FENCE_OPEN.exec(line)
    if (match) {
      const marker = match[1]
      if (openAt < 0) {
        openAt = lineStart
        openMarker = marker[0]
      } else if (marker[0] === openMarker && marker.length >= openMarker.length) {
        ranges.push({ start: openAt, end: lineEnd })
        openAt = -1
        openMarker = ''
      }
    }
    if (lineEnd === content.length) break
    lineStart = lineEnd + 1
  }
  if (openAt >= 0) ranges.push({ start: openAt, end: content.length })
  return ranges
}

function insideFence(ranges: FenceRange[], position: number): boolean {
  for (const range of ranges) {
    if (position >= range.start && position < range.end) return true
  }
  return false
}

/** 会跨空行延续（或依赖相邻行）的块级形态。 */
function isContinuationSensitive(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (/^(\t| {4})/.test(line)) return true
  if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])\s/.test(line)) return true
  if (/^ {0,3}>/.test(line)) return true
  if (/^ {0,3}\|/.test(line)) return true
  if (/^ {0,3}(?:-{3,}|={3,}|\*{3,}|_{3,})\s*$/.test(line)) return true
  if (/^ {0,3}</.test(line)) return true
  return false
}

function lastNonEmptyLine(text: string): string {
  const lines = text.split('\n')
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim()) return lines[index]
  }
  return ''
}

function firstLine(text: string): string {
  const end = text.indexOf('\n')
  return end < 0 ? text : text.slice(0, end)
}

/**
 * 切点前的最后一行（不含切点本身的两个换行）。
 *
 * 只取这一行，不切整段前缀：`content.slice(0, position)` 在每帧 × 每个候选上
 * 都是 O(n) 拷贝，12 个候选就是 12n——比它要省的解析还贵。
 */
function lineBeforeBoundary(content: string, boundary: number): string {
  const previousBreak = content.lastIndexOf('\n', boundary - 1)
  return content.slice(previousBreak + 1, boundary)
}

/** 切点后的第一行。 */
function lineAfterBoundary(content: string, boundary: number): string {
  const start = boundary + 2
  const nextBreak = content.indexOf('\n', start)
  return content.slice(start, nextBreak < 0 ? content.length : nextBreak)
}

/**
 * 切点是否安全。
 *
 * 两侧都不能是「会跨空行延续」的行：列表的 loose item、引用块、表格行在空行
 * 两侧仍属同一结构，切开会让它们渲染成两个独立结构（间距/编号/表头都会变）。
 */
function isSafeBoundary(content: string, boundary: number): boolean {
  const before = lastNonEmptyLine(lineBeforeBoundary(content, boundary))
  const after = firstLine(lineAfterBoundary(content, boundary))
  if (!before || !after.trim()) return false
  if (isContinuationSensitive(before)) return false
  if (isContinuationSensitive(after)) return false
  return true
}

/**
 * 把流式内容切成「稳定块 + 活动尾块」。
 *
 * 返回 null 表示「不要切分」（内容太短、找不到安全边界、或全部在未闭合围栏里），
 * 调用方退回整段解析——那是改动前的行为。
 */
export function splitStableMarkdown(content: string): StreamingMarkdownChunks | null {
  if (content.length < MIN_CHUNK_CHARS * 2) return null
  const fences = scanFences(content)
  const boundaries: number[] = []
  let searchFrom = content.length
  for (let attempt = 0; attempt < MAX_CANDIDATES; attempt += 1) {
    const position = content.lastIndexOf('\n\n', searchFrom - 1)
    if (position < 0) break
    searchFrom = position
    if (insideFence(fences, position)) continue
    if (position + 2 < MIN_CHUNK_CHARS) break
    if (isSafeBoundary(content, position)) {
      boundaries.push(position + 2)
    }
  }
  if (boundaries.length === 0) return null

  const cuts = [...boundaries].sort((left, right) => left - right)
  const blocks: string[] = []
  let cursor = 0
  for (const cut of cuts) {
    if (cut <= cursor) continue
    blocks.push(content.slice(cursor, cut))
    cursor = cut
  }
  const tail = content.slice(cursor)
  if (blocks.length === 0 || !tail.trim()) return null
  if (!isSelfContained(content.slice(0, cursor), fences)) return null
  return { blocks, tail }
}

const HTML_BLOCK_LINE = /^ {0,3}</gm
const DISPLAY_MATH_OPEN = /\\\[/g
const DISPLAY_MATH_CLOSE = /\\\]/g
const INLINE_MATH_OPEN = /\\\(/g
const INLINE_MATH_CLOSE = /\\\)/g

/**
 * 只统计围栏外的匹配。
 *
 * 代码块内容是字面量：里面的 `\[`/`<div>` 既不会参与数学排版，也不是 HTML
 * 块起始行。旧实现扫整段前缀，导致「回答里有一个 JSX/HTML 代码块」时每个流式
 * 帧都退回整段解析——恰是编码场景最常见的输出形态。
 */
function countOutsideFences(text: string, fences: FenceRange[], pattern: RegExp): number {
  pattern.lastIndex = 0
  let count = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (!insideFence(fences, match.index)) count += 1
  }
  return count
}

function hasHtmlBlockOutsideFences(text: string, fences: FenceRange[]): boolean {
  HTML_BLOCK_LINE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = HTML_BLOCK_LINE.exec(text))) {
    if (!insideFence(fences, match.index)) return true
  }
  return false
}

/** 前缀是否自包含（围栏外）：数学定界符成对、没有 HTML 块起始行。 */
function isSelfContained(stable: string, fences: FenceRange[]): boolean {
  if (hasHtmlBlockOutsideFences(stable, fences)) return false
  if (countOutsideFences(stable, fences, DISPLAY_MATH_OPEN) !== countOutsideFences(stable, fences, DISPLAY_MATH_CLOSE)) return false
  if (countOutsideFences(stable, fences, INLINE_MATH_OPEN) !== countOutsideFences(stable, fences, INLINE_MATH_CLOSE)) return false
  return true
}
