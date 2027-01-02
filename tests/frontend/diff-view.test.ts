import { describe, expect, it } from 'vitest'
import {
  diffLineNumber,
  parseDiffFileInfo,
  parseDiffRows,
  type DiffLineRow,
} from '../../src/lib/diff-view'

const EDIT_DIFF = [
  '--- a/src/lib/scheduler.ts',
  '+++ b/src/lib/scheduler.ts',
  '@@ -18,4 +18,4 @@',
  '   let running = false;',
  '-  const timer = setInterval(() => tick(), interval);',
  '+  const timer = setInterval(() => void tick(), interval);',
  '   const tick = async () => {',
].join('\n')

describe('parseDiffFileInfo', () => {
  it('extracts path from the +++ header', () => {
    expect(parseDiffFileInfo(EDIT_DIFF)).toEqual({ path: 'src/lib/scheduler.ts', isNewFile: false })
  })

  it('marks /dev/null old side as a new file', () => {
    const text = '--- /dev/null\n+++ b/scripts/prune-cache.mjs\n@@ -0,0 +1,1 @@\n+#!/usr/bin/env node'
    expect(parseDiffFileInfo(text)).toEqual({ path: 'scripts/prune-cache.mjs', isNewFile: true })
  })

  it('returns null without a +++ header', () => {
    expect(parseDiffFileInfo('@@ -1 +1 @@\n-a\n+b')).toBeNull()
  })
})

describe('parseDiffRows', () => {
  it('strips prefixes and keeps old/new numbers for smart single-column selection', () => {
    const rows = parseDiffRows(EDIT_DIFF)
    expect(rows.map((row) => row.kind)).toEqual(['gap', 'ctx', 'del', 'add', 'ctx'])
    expect((rows[1] as DiffLineRow).oldNo).toBe(18)
    expect((rows[1] as DiffLineRow).newNo).toBe(18)
    expect((rows[2] as DiffLineRow).oldNo).toBe(19)
    expect((rows[2] as DiffLineRow).newNo).toBeNull()
    expect((rows[3] as DiffLineRow).oldNo).toBeNull()
    expect((rows[3] as DiffLineRow).newNo).toBe(19)
    expect((rows[2] as DiffLineRow).text).toBe('  const timer = setInterval(() => tick(), interval);')
  })

  it('selects one smart line number by row kind with context fallback', () => {
    expect(diffLineNumber({ kind: 'del', text: 'old', oldNo: 7, newNo: null })).toBe(7)
    expect(diffLineNumber({ kind: 'add', text: 'new', oldNo: null, newNo: 8 })).toBe(8)
    expect(diffLineNumber({ kind: 'ctx', text: 'same', oldNo: 9, newNo: 10 })).toBe(10)
    expect(diffLineNumber({ kind: 'ctx', text: 'fallback', oldNo: 11, newNo: null })).toBe(11)
  })

  it('emits gaps between hunks and keeps numbers continuous', () => {
    const text = [
      '@@ -5,2 +5,2 @@',
      ' a',
      '-b',
      '+B',
      ' c',
      '@@ -12,2 +12,2 @@',
      ' d',
      '-e',
      '+E',
      ' f',
    ].join('\n')
    const rows = parseDiffRows(text)
    expect(rows.filter((row) => row.kind === 'gap')).toEqual([
      { kind: 'gap', count: 4, first: true },
      { kind: 'gap', count: 4, first: false },
    ])
    expect(rows.filter((row) => row.kind !== 'gap').map((row) => (row as DiffLineRow).oldNo))
      .toEqual([5, 6, null, 7, 12, 13, null, 14])
  })

  it('preserves raw text from its first character and numbers new lines from 1', () => {
    expect(parseDiffRows('alpha\nbeta', 'raw')).toEqual([
      { kind: 'add', text: 'alpha', oldNo: null, newNo: 1 },
      { kind: 'add', text: 'beta', oldNo: null, newNo: 2 },
    ])
  })

  it('numbers pseudo-unified +/- lines from 1 when there is no hunk header', () => {
    expect(parseDiffRows('-old\n+new')).toEqual([
      { kind: 'del', text: 'old', oldNo: 1, newNo: null },
      { kind: 'add', text: 'new', oldNo: null, newNo: 1 },
    ])
  })

  it.each(['[diff truncated]', '…[truncated]'])('drops the exact truncation marker %s and trailing separator only when explicitly truncated', (marker) => {
    const rows = parseDiffRows(`@@ -1 +1 @@\n-old\n+new\n\n${marker}`, 'unified', true)
    expect(rows).toEqual([
      { kind: 'del', text: 'old', oldNo: 1, newNo: null },
      { kind: 'add', text: 'new', oldNo: null, newNo: 1 },
    ])
  })

  it('drops the exact truncation marker from long diff parse rows when explicitly truncated', () => {
    const rows = parseDiffRows(`alpha\n${'x'.repeat(20_000).slice(0, 16 * 1024 - 6)}\n…[truncated]`, 'raw', true)
    expect(rows[0]).toEqual({ kind: 'add', text: 'alpha', oldNo: null, newNo: 1 })
    expect(rows.some((row) => row.kind !== 'gap' && row.text === '…[truncated]')).toBe(false)
  })

  it.each(['[diff truncated]', '…[truncated]'])('preserves exact tail marker %s as raw body text when not truncated', (marker) => {
    expect(parseDiffRows(`alpha\n${marker}`, 'raw', false)).toEqual([
      { kind: 'add', text: 'alpha', oldNo: null, newNo: 1 },
      { kind: 'add', text: marker, oldNo: null, newNo: 2 },
    ])
  })

  it.each(['[diff truncated]', '…[truncated]'])('preserves exact tail marker %s as unified body text when not truncated', (marker) => {
    expect(parseDiffRows(`@@ -1,2 +1,2 @@\n alpha\n ${marker}`, 'unified', false)).toEqual([
      { kind: 'ctx', text: 'alpha', oldNo: 1, newNo: 1 },
      { kind: 'ctx', text: marker, oldNo: 2, newNo: 2 },
    ])
  })

  it('keeps marker-like lines when they are not the exact tail marker', () => {
    expect(parseDiffRows('…[truncated]\nafter', 'raw')).toEqual([
      { kind: 'add', text: '…[truncated]', oldNo: null, newNo: 1 },
      { kind: 'add', text: 'after', oldNo: null, newNo: 2 },
    ])
    expect(parseDiffRows('prefix …[truncated] suffix', 'raw')).toEqual([
      { kind: 'add', text: 'prefix …[truncated] suffix', oldNo: null, newNo: 1 },
    ])
  })

  it('returns no rows for an empty diff', () => {
    expect(parseDiffRows('')).toEqual([])
    expect(parseDiffRows('', 'raw')).toEqual([])
  })
})
