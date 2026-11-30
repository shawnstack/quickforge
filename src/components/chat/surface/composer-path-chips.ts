import type { PastedPathRange } from '@/lib/pasted-path-ranges'

/** One paste batch has a zero-width anchor in the native textarea. Separators
 * belong to the batch, not the surrounding draft, so removal leaves no spaces. */
export interface PathBatch {
  id: number
  at: number
  paths: { id: number; path: string }[]
}

export function formatPastedFilePaths(paths: string[]): string {
  return paths.map(path => /\s/.test(path) ? `"${path}"` : path).join(' ')
}

export function expandPathBatches(text: string, batches: PathBatch[], ranges?: { start: number; end: number }[]): string {
  let expanded = ''
  let cursor = 0
  for (const [i, batch] of batches.entries()) {
    const between = i > 0 && batch.at === cursor ? ' ' : text.slice(cursor, batch.at)
    expanded += between
    batch.paths.forEach(({ path }, index) => {
      if (index) expanded += ' '
      const start = expanded.length
      expanded += formatPastedFilePaths([path])
      ranges?.push({ start, end: expanded.length })
    })
    cursor = batch.at
  }
  return expanded + text.slice(cursor)
}

/** Convert the current path batches to ranges in the canonical textarea text. */
export function pastedPathRanges(text: string, batches: PathBatch[]): PastedPathRange[] {
  let canonicalOffset = 0
  const ranges: PastedPathRange[] = []
  let cursor = 0
  for (const [index, batch] of batches.entries()) {
    const between = index > 0 && batch.at === cursor ? ' ' : text.slice(cursor, batch.at)
    canonicalOffset += between.length
    const pasted = formatPastedFilePaths(batch.paths.map(item => item.path))
    ranges.push({ start: canonicalOffset, end: canonicalOffset + pasted.length })
    canonicalOffset += pasted.length
    cursor = batch.at
  }
  return ranges
}

/** The visual caret at an anchor is AFTER its chips. Thus typing at that
 * caret stays after the paths, and a selection (start, end] covers its chips. */
export function splicePathBatches(batches: PathBatch[], start: number, end: number, insertedLength: number, paste?: PathBatch): PathBatch[] {
  return [
    ...batches.filter(batch => batch.at <= start),
    ...(paste ? [paste] : []),
    ...batches.filter(batch => batch.at > end).map(batch => ({ ...batch, at: batch.at + insertedLength - (end - start) })),
  ]
}

/** Bound the diff by the post-input caret: e.g. inserting 'a' in 'aaa' must
 * shift anchors at the actual edit, not at the end of the common prefix. */
export function editedRange(previous: string, next: string, caret: number) {
  let end = previous.length
  let tail = next.length
  while (end > 0 && tail > caret && previous[end - 1] === next[tail - 1]) { end--; tail-- }
  let start = 0
  while (start < end && start < caret && previous[start] === next[start]) start++
  return { start, end, insertedLength: tail - start }
}
