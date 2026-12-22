export type StreamingMarkdownChunks = {
  blocks: string[]
  tail: string
}

const MIN_CHUNK_CHARS = 240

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

function hasNonWhitespaceAfter(content: string, from: number): boolean {
  for (let index = from; index < content.length; index += 1) {
    const code = content.charCodeAt(index)
    if (code !== 32 && code !== 9 && code !== 10 && code !== 13) return true
  }
  return false
}

function advanceFenceCursor(fences: FenceRange[], cursor: number, position: number): number {
  let next = cursor
  while (next < fences.length && fences[next].end <= position) next += 1
  return next
}

function isPositionInsideFence(fences: FenceRange[], cursor: number, position: number): boolean {
  if (cursor >= fences.length) return false
  const range = fences[cursor]
  return position >= range.start && position < range.end
}

/** 在同行内跳过反引号行内代码片段，返回闭合反引号之后的下标。 */
function skipInlineCodeSpan(content: string, start: number, limit: number): number {
  let length = 1
  while (start + length < limit && content.charCodeAt(start + length) === 96) length += 1
  const lineEnd = content.indexOf('\n', start + length)
  const endLimit = lineEnd === -1 || lineEnd > limit ? limit : lineEnd
  let j = start + length
  while (j < endLimit) {
    if (content.charCodeAt(j) === 96) {
      let runLength = 1
      while (j + runLength < endLimit && content.charCodeAt(j + runLength) === 96) runLength += 1
      if (runLength === length) return j + runLength
      j += runLength
    } else {
      j += 1
    }
  }
  return start + length
}

/** 扫描 `[from, to)` 区间内围栏外的 HTML 起始行与数学定界符净深度增量。 */
function scanRangeBalance(
  content: string,
  from: number,
  to: number,
  fences: FenceRange[],
  initialFenceCursor: number,
): { hasHtmlBlock: boolean; displayDelta: number; inlineDelta: number; dollarBlockToggled: boolean; fenceCursor: number } {
  let fenceCursor = initialFenceCursor
  let displayDelta = 0
  let inlineDelta = 0
  let dollarBlockToggled = false
  let lineStart = from === 0 || content.charCodeAt(from - 1) === 10

  for (let i = from; i < to; i += 1) {
    fenceCursor = advanceFenceCursor(fences, fenceCursor, i)
    if (isPositionInsideFence(fences, fenceCursor, i)) {
      const fenceEnd = fences[fenceCursor].end
      const jump = fenceEnd < to ? fenceEnd : to
      lineStart = jump > 0 && content.charCodeAt(jump - 1) === 10
      i = jump - 1
      continue
    }
    const ch = content.charCodeAt(i)
    if (lineStart) {
      if (ch === 32) {
        let spaces = 1
        while (spaces < 3 && i + spaces < to && content.charCodeAt(i + spaces) === 32) spaces += 1
        if (i + spaces < to && content.charCodeAt(i + spaces) === 60) {
          return { hasHtmlBlock: true, displayDelta, inlineDelta, dollarBlockToggled, fenceCursor }
        }
      } else if (ch === 60) {
        return { hasHtmlBlock: true, displayDelta, inlineDelta, dollarBlockToggled, fenceCursor }
      }
      lineStart = false
    }
    if (ch === 10) {
      lineStart = true
      continue
    }
    if (ch === 96) {
      i = skipInlineCodeSpan(content, i, to) - 1
      continue
    }
    if (ch === 92 && i + 1 < to) {
      const next = content.charCodeAt(i + 1)
      if (next === 92 || next === 36) {
        i += 1
        continue
      }
      if (next === 91) {
        displayDelta += 1
        i += 1
      } else if (next === 93) {
        displayDelta -= 1
        i += 1
      } else if (next === 40) {
        inlineDelta += 1
        i += 1
      } else if (next === 41) {
        inlineDelta -= 1
        i += 1
      }
      continue
    }
    if (ch === 36) {
      let run = 1
      while (i + run < to && content.charCodeAt(i + run) === 36) run += 1
      if (run === 2) dollarBlockToggled = !dollarBlockToggled
      i += run - 1
    }
  }

  return { hasHtmlBlock: false, displayDelta, inlineDelta, dollarBlockToggled, fenceCursor }
}

/**
 * 把流式内容切成「稳定块 + 活动尾块」。
 *
 * 正向单调定界：已冻结块的内容与下标随流式追加保持不变，长回复超过十余段后
 * 不会像反向截断那样合并首块或导致 React key 整体移位。
 */
export function splitStableMarkdown(content: string): StreamingMarkdownChunks | null {
  if (content.length < MIN_CHUNK_CHARS * 2) return null
  const fences = scanFences(content)
  const blocks: string[] = []
  let blockStart = 0
  let scannedTo = 0
  let balanceFenceCursor = 0
  let boundaryFenceCursor = 0
  let displayDepth = 0
  let inlineDepth = 0
  let dollarBlockOpen = false
  let searchFrom = 0

  while (searchFrom < content.length) {
    const position = content.indexOf('\n\n', searchFrom)
    if (position < 0) break
    const cut = position + 2
    searchFrom = cut

    boundaryFenceCursor = advanceFenceCursor(fences, boundaryFenceCursor, position)
    if (isPositionInsideFence(fences, boundaryFenceCursor, position)) continue
    if (cut < MIN_CHUNK_CHARS) continue
    if (!hasNonWhitespaceAfter(content, cut)) break
    if (!isSafeBoundary(content, position)) continue

    const range = scanRangeBalance(content, scannedTo, cut, fences, balanceFenceCursor)
    balanceFenceCursor = range.fenceCursor
    scannedTo = cut
    if (range.hasHtmlBlock) break
    displayDepth += range.displayDelta
    inlineDepth += range.inlineDelta
    if (range.dollarBlockToggled) dollarBlockOpen = !dollarBlockOpen
    if (displayDepth !== 0 || inlineDepth !== 0 || dollarBlockOpen) continue

    blocks.push(content.slice(blockStart, cut))
    blockStart = cut
  }

  if (blocks.length === 0) return null
  const tail = content.slice(blockStart)
  if (!tail.trim()) return null
  return { blocks, tail }
}
