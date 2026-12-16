export type DiffLine = {
  kind: 'context' | 'add' | 'delete'
  oldLine?: number
  newLine?: number
  text: string
}

const INLINE_DIFF_MAX_CELLS = 4_000_000

function contentLines(content: string) {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** 先裁剪公共前后缀再对中间变化区间计算行级 LCS diff，避免大文件局部修改分配巨型 DP 矩阵。 */
export function buildInlineDiffLines(oldContent: string, newContent: string): DiffLine[] | undefined {
  const oldLines = contentLines(oldContent)
  const newLines = contentLines(newContent)

  let prefix = 0
  const maxPrefix = Math.min(oldLines.length, newLines.length)
  while (prefix < maxPrefix && oldLines[prefix] === newLines[prefix]) {
    prefix += 1
  }

  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }

  const oldMidLength = oldEnd - prefix
  const newMidLength = newEnd - prefix
  if (oldMidLength * newMidLength > INLINE_DIFF_MAX_CELLS) return undefined

  const rows: DiffLine[] = []
  for (let i = 0; i < prefix; i += 1) {
    rows.push({ kind: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] })
  }

  if (oldMidLength > 0 || newMidLength > 0) {
    const table = Array.from({ length: oldMidLength + 1 }, () => new Uint32Array(newMidLength + 1))
    for (let oldIndex = oldMidLength - 1; oldIndex >= 0; oldIndex -= 1) {
      const oldText = oldLines[prefix + oldIndex]
      const row = table[oldIndex]
      const nextRow = table[oldIndex + 1]
      for (let newIndex = newMidLength - 1; newIndex >= 0; newIndex -= 1) {
        row[newIndex] = oldText === newLines[prefix + newIndex]
          ? nextRow[newIndex + 1] + 1
          : Math.max(nextRow[newIndex], row[newIndex + 1])
      }
    }

    let oldIndex = 0
    let newIndex = 0
    let oldLine = prefix + 1
    let newLine = prefix + 1
    while (oldIndex < oldMidLength || newIndex < newMidLength) {
      if (oldIndex < oldMidLength && newIndex < newMidLength && oldLines[prefix + oldIndex] === newLines[prefix + newIndex]) {
        rows.push({ kind: 'context', oldLine, newLine, text: oldLines[prefix + oldIndex] })
        oldIndex += 1
        newIndex += 1
        oldLine += 1
        newLine += 1
        continue
      }

      if (newIndex < newMidLength && (oldIndex >= oldMidLength || table[oldIndex][newIndex + 1] >= table[oldIndex + 1][newIndex])) {
        rows.push({ kind: 'add', newLine, text: newLines[prefix + newIndex] })
        newIndex += 1
        newLine += 1
        continue
      }

      if (oldIndex < oldMidLength) {
        rows.push({ kind: 'delete', oldLine, text: oldLines[prefix + oldIndex] })
        oldIndex += 1
        oldLine += 1
      }
    }
  }

  const suffixCount = oldLines.length - oldEnd
  for (let i = 0; i < suffixCount; i += 1) {
    const oldLine = oldEnd + i + 1
    const newLine = newEnd + i + 1
    rows.push({ kind: 'context', oldLine, newLine, text: oldLines[oldEnd + i] })
  }

  return rows
}
