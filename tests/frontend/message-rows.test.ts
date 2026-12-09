import { describe, expect, it, vi } from 'vitest'

import { readMessageRows } from '../../src/components/chat/panel-decoration/message-rows'

type FakeRow = {
  isStreaming?: boolean
  owner: 'list' | 'other' | null
  closest(...args: unknown[]): unknown
}

let messageList: unknown
let otherList: unknown

function makeRow(options: { streaming?: boolean; owner?: 'list' | 'other' | null } = {}): FakeRow {
  const row: FakeRow = {
    isStreaming: options.streaming,
    owner: options.owner === undefined ? 'list' : options.owner,
    closest() {
      if (row.owner === 'list') return messageList
      if (row.owner === 'other') return otherList
      return null
    },
  }
  return row
}

function makePanel(rows: FakeRow[]) {
  const querySelectorAll = vi.fn(() => rows)
  const list = { querySelectorAll }
  messageList = list
  otherList = { querySelectorAll: () => [] }
  return {
    panel: {
      querySelector: (selector: string) => (selector === '.qf-message-list' ? list : null),
    } as unknown as HTMLElement,
    querySelectorAll,
  }
}

describe('readMessageRows', () => {
  it('returns rows owned by the list, skipping the streaming tail row', () => {
    const owned = makeRow()
    const streaming = makeRow({ streaming: true })
    const foreign = makeRow({ owner: 'other' })
    const orphan = makeRow({ owner: null })
    const { panel } = makePanel([owned, streaming, foreign, orphan])

    const rows = readMessageRows(panel)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toBe(owned)
  })

  it('returns an empty list when the panel has no message list', () => {
    const panel = { querySelector: () => null } as unknown as HTMLElement
    expect(readMessageRows(panel)).toEqual([])
  })

  it('performs exactly one full-table scan per call', () => {
    const { panel, querySelectorAll } = makePanel([makeRow()])

    readMessageRows(panel)

    expect(querySelectorAll).toHaveBeenCalledTimes(1)
  })
})
