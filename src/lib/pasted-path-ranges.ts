/** Offsets in the original message, including the quotes around a spaced path. */
export interface PastedPathRange { start: number; end: number }

export function pathFromRange(text: string, { start, end }: PastedPathRange): string {
  const token = text.slice(start, end)
  return token.startsWith('"') && token.endsWith('"') ? token.slice(1, -1) : token
}

export function validPastedPathRanges(text: string, raw: unknown): PastedPathRange[] {
  if (!Array.isArray(raw)) return []
  const ranges: PastedPathRange[] = []
  let previousEnd = 0
  for (const range of raw) {
    if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < previousEnd || range.end <= range.start || range.end > text.length) return []
    const path = pathFromRange(text, range)
    if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path) || /[\r\n\0]/.test(path) || /[\\/]$/.test(path)) return []
    ranges.push({ start: range.start, end: range.end })
    previousEnd = range.end
  }
  return ranges
}
