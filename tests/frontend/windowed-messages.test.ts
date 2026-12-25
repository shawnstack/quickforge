import { describe, expect, it } from 'vitest'
import {
  createMessageWindow,
  WINDOW_ENABLE_TURNS,
  WINDOW_ENABLE_MESSAGES,
  WINDOW_ENABLE_CONTENT_CHARS,
  WINDOW_TURNS,
  WINDOW_PAGE_TURNS,
  WINDOW_MAX_TURNS,
} from '../../src/components/chat/windowed-messages'

// One turn = user message + assistant reply (optionally with a tool call + result).
function userMessage(index: number) {
  return { role: 'user', content: `user ${index}`, timestamp: index }
}

function assistantMessage(index: number, toolCallId?: string) {
  return {
    role: 'assistant',
    content: toolCallId
      ? [
          { type: 'text', text: `assistant ${index}` },
          { type: 'toolCall', id: toolCallId, name: 'test_tool', arguments: '{}' },
        ]
      : [{ type: 'text', text: `assistant ${index}` }],
    timestamp: index,
  }
}

function toolResultMessage(callId: string) {
  return { role: 'toolResult', toolCallId: callId, toolName: 'test_tool', content: 'result', timestamp: 0 }
}

function turns(count: number, opts: { withToolCalls?: boolean } = {}) {
  const messages = []
  for (let i = 0; i < count; i++) {
    messages.push(userMessage(i))
    if (opts.withToolCalls) {
      const callId = `call-${i}`
      messages.push(assistantMessage(i, callId))
      messages.push(toolResultMessage(callId))
    } else {
      messages.push(assistantMessage(i))
    }
  }
  return messages
}

describe('message windowing (by turns)', () => {
  it('keeps both boundaries on the same messages when a prefix arrives while reading', () => {
    const full = turns(80)
    const window = createMessageWindow()
    window.setFullMessages(full.slice(60))
    window.loadMore()
    window.loadMore()
    window.loadMore()
    const visible = window.getWindowMessages()
    const start = window.getWindowStart()
    window.setFullMessages(full, false, 60)
    expect(window.getWindowStart()).toBe(start + 60)
    expect(window.getWindowMessages()).toEqual(visible)
    expect(window.hasMore()).toBe(true)
    expect(window.hasMoreNewer()).toBe(true)
  })

  it('keeps the first partial turn when prepending history at the local top', () => {
    const full = turns(60)
    const window = createMessageWindow()
    window.setFullMessages(full.slice(99))
    while (window.hasMore()) window.loadMore()
    window.setFullMessages(full, false, 99)
    expect(window.getWindowMessages()).toContain(full[99])
    expect(window.getWindowStart()).toBe(98)
    expect(window.hasMore()).toBe(true)
  })

  it('passes every message through when windowing is disabled', () => {
    const window = createMessageWindow({ enabled: false })
    const full = turns(50, { withToolCalls: true })

    expect(window.setFullMessages(full)).toBe(full)
    expect(window.getWindowMessages()).toBe(full)
    expect(window.getWindowStart()).toBe(0)
    expect(window.isEnabled()).toBe(false)
    expect(window.hasMore()).toBe(false)
    expect(window.loadMore()).toBeNull()
    expect(window.showMessageIndex(0)).toBeNull()
  })

  it('passes short conversations through untouched', () => {
    const window = createMessageWindow()
    const full = turns(WINDOW_ENABLE_TURNS)

    expect(window.isEnabled()).toBe(false)
    expect(window.setFullMessages(full)).toBe(full)
    expect(window.isEnabled()).toBe(false)
    expect(window.getWindowMessages()).toBe(full)
    expect(window.hasMore()).toBe(false)
  })

  it('windows message-heavy conversations with only a few user turns', () => {
    const window = createMessageWindow()
    const full = turns(4, { withToolCalls: true })
    while (full.length <= WINDOW_ENABLE_MESSAGES) {
      full.splice(full.length - 1, 0, toolResultMessage(`extra-${full.length}`))
    }

    const rendered = window.setFullMessages(full)

    expect(window.isEnabled()).toBe(true)
    expect(rendered.length).toBeLessThan(full.length)
    expect(window.getWindowStart()).toBeGreaterThan(0)
  })

  it('windows content-heavy conversations below the turn and message thresholds', () => {
    const window = createMessageWindow()
    const full = turns(4)
    full[1] = {
      ...full[1],
      content: [{ type: 'text', text: 'x'.repeat(WINDOW_ENABLE_CONTENT_CHARS) }],
    }

    const rendered = window.setFullMessages(full)

    expect(full.length).toBeLessThanOrEqual(WINDOW_ENABLE_MESSAGES)
    expect(window.isEnabled()).toBe(true)
    expect(rendered.length).toBeLessThan(full.length)
  })

  it('renders only the most recent turns for long conversations', () => {
    const window = createMessageWindow()
    const full = turns(50)
    const rendered = window.setFullMessages(full)

    expect(window.isEnabled()).toBe(true)
    expect(rendered).toHaveLength(WINDOW_TURNS * 2)
    expect(rendered[0]).toBe(full[full.length - WINDOW_TURNS * 2])
    expect(rendered[rendered.length - 1]).toBe(full[full.length - 1])
    expect(window.getWindowStart()).toBe(full.length - WINDOW_TURNS * 2)
  })

  it('loads earlier turns one page at a time', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    expect(window.hasMore()).toBe(true)

    const next = window.loadMore()
    expect(next).not.toBeNull()
    const expectedStart = full.length - WINDOW_TURNS * 2 - WINDOW_PAGE_TURNS * 2
    expect(window.getWindowStart()).toBe(expectedStart)
    expect(next?.[0]).toBe(full[expectedStart])
  })

  it('stops loading once the first turn is reached', () => {
    const window = createMessageWindow()
    const full = turns(WINDOW_ENABLE_TURNS + WINDOW_TURNS)
    window.setFullMessages(full)

    let guard = 0
    while (window.hasMore() && guard < 100) {
      window.loadMore()
      guard += 1
    }
    expect(window.getWindowStart()).toBe(0)
    expect(window.hasMore()).toBe(false)
    expect(window.loadMore()).toBeNull()
  })

  it('widens the window on loadMore instead of sliding it forward', () => {
    const window = createMessageWindow()
    const full = turns(50)
    const first = window.setFullMessages(full)
    const lastRendered = first[first.length - 1]

    const next = window.loadMore()
    expect(next).not.toBeNull()
    for (const message of first) expect(next).toContain(message)
    expect(next?.[next.length - 1]).toBe(lastRendered)
    expect(next?.length).toBe(first.length + WINDOW_PAGE_TURNS * 2)
  })

  it('keeps following the tail on the right edge after paging, without unloading rows', () => {
    const window = createMessageWindow()
    let full = turns(50)
    window.setFullMessages(full)
    const paged = window.loadMore()
    expect(paged).not.toBeNull()

    full = [...full, userMessage(50), assistantMessage(50)]
    const next = window.setFullMessages(full, true)

    for (const message of paged!) expect(next).toContain(message)
    expect(next[next.length - 1]).toBe(full[full.length - 1])
  })

  it('keeps the window identity stable while the reader is up in history', () => {
    const window = createMessageWindow()
    let full = turns(50)
    window.setFullMessages(full)
    const paged = window.loadMore()

    full = [...full, userMessage(50), assistantMessage(50)]
    const next = window.setFullMessages(full, false)
    expect(next).toBe(paged)
  })

  it('pages the window forward when the reader scrolls down', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    const jumped = window.showMessageIndex(0)
    expect(jumped).not.toBeNull()
    expect(window.hasMoreNewer()).toBe(true)

    const next = window.loadNewer()
    expect(next).not.toBeNull()
    expect(next!.length).toBeGreaterThan(jumped!.length)
    for (const message of jumped!) expect(next).toContain(message)
  })

  it('stops paging forward once the right edge reaches the tail', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    window.showMessageIndex(0)

    let guard = 0
    while (window.hasMoreNewer() && guard < 100) {
      window.loadNewer()
      guard += 1
    }
    expect(window.hasMoreNewer()).toBe(false)
    expect(window.loadNewer()).toBeNull()
    const rendered = window.getWindowMessages()
    expect(rendered[rendered.length - 1]).toBe(full[full.length - 1])
    expect(rendered.length).toBeLessThanOrEqual(WINDOW_MAX_TURNS * 2)
  })

  it('caps the window when paging older history and drops rows below the viewport', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    const full = turns(50)
    window.setFullMessages(full)

    const loaded = []
    let guard = 0
    while (window.hasMore() && guard < 100) {
      const next = window.loadMore()
      expect(next).not.toBeNull()
      loaded.push(next)
      expect(next!.length).toBeLessThanOrEqual(4 * 2)
      guard += 1
    }

    expect(window.hasMore()).toBe(false)
    expect(window.getWindowStart()).toBe(0)
    expect(window.hasMoreNewer()).toBe(true)
  })

  it('caps the paged window by content characters', () => {
    const window = createMessageWindow({ windowTurns: 1, pageTurns: 1, maxTurns: 10, maxChars: 1_000 })
    const full = turns(20)
    for (let index = 1; index < full.length; index += 2) {
      full[index] = { ...full[index], content: [{ type: 'text', text: 'x'.repeat(400) }] }
    }
    window.setFullMessages(full)
    window.loadMore()
    window.loadMore()
    window.loadMore()

    const rendered = window.getWindowMessages()
    const contentChars = rendered.reduce((sum, message) => {
      const content = (message as { content?: unknown }).content
      if (typeof content === 'string') return sum + content.length
      if (!Array.isArray(content)) return sum
      return sum + content.reduce((inner, part) => inner + (typeof (part as { text?: string })?.text === 'string' ? (part as { text: string }).text.length : 0), 0)
    }, 0)
    expect(contentChars).toBeLessThanOrEqual(1_000)
    expect(rendered.length).toBeGreaterThan(0)
  })

  it('drops older turns above the viewport when paging forward past the cap', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    const full = turns(20)
    window.setFullMessages(full)
    window.showMessageIndex(0)
    window.loadNewer()
    window.loadNewer()

    expect(window.getWindowStart()).toBeGreaterThan(0)
    expect(window.hasMore()).toBe(true)
    expect(window.getWindowMessages().length).toBeLessThanOrEqual(4 * 2)
  })

  it('does not drag an early window to the tail on the next snapshot', () => {
    const window = createMessageWindow()
    let full = turns(50)
    window.setFullMessages(full)
    const jumped = window.showMessageIndex(0)

    full = [...full, userMessage(50), assistantMessage(50)]
    const next = window.setFullMessages(full, true)

    expect(next).toBe(jumped)
    expect(window.hasMoreNewer()).toBe(true)
  })

  it('distinguishes the tail window from a window that merely contains the newest turn', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    expect(window.isAtTail()).toBe(true)
    expect(window.hasMore()).toBe(true)

    window.loadMore()
    expect(window.isAtTail()).toBe(false)
    expect(window.getWindowMessages()).toContain(full[full.length - 1])

    window.resetToTail()
    window.setFullMessages(full)
    expect(window.isAtTail()).toBe(true)
  })

  it('reports a disabled window as at tail so short chats never re-slice', () => {
    const window = createMessageWindow({ enabled: false })
    window.setFullMessages(turns(2))
    expect(window.isAtTail()).toBe(true)
  })

  it('keeps the pinned window position while streaming new turns', () => {
    const window = createMessageWindow()
    let full = turns(50)
    window.setFullMessages(full)
    const pinnedStart = window.getWindowStart()

    window.loadMore()
    expect(window.getWindowStart()).toBeLessThan(pinnedStart)

    full = [...full, userMessage(50), assistantMessage(50)]
    window.setFullMessages(full)
    expect(window.getWindowStart()).toBe(pinnedStart - WINDOW_PAGE_TURNS * 2)
  })

  it('trims the window back to its turn budget once the tail is followed again', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    let full = turns(10)
    window.setFullMessages(full)
    window.setViewport({ startMessageIndex: full.length - 4, endMessageIndex: full.length - 1 })
    window.loadMore()
    expect(window.getWindowStart()).toBeLessThan(full.length - 4)

    for (let turn = 10; turn < 40; turn += 1) {
      window.setViewport({ startMessageIndex: full.length - 4, endMessageIndex: full.length - 1 })
      full = [...full, userMessage(turn), assistantMessage(turn)]
      window.setFullMessages(full, true)
    }

    expect(window.getWindowMessages().length).toBeLessThanOrEqual(4 * 2)
    expect(window.coversTail()).toBe(true)
  })

  it('does not trim while no viewport has been reported', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    let full = turns(10)
    window.setFullMessages(full)
    window.loadMore()
    const start = window.getWindowStart()

    for (let turn = 10; turn < 20; turn += 1) {
      full = [...full, userMessage(turn), assistantMessage(turn)]
      window.setFullMessages(full, true)
    }

    expect(window.getWindowStart()).toBe(start)
  })

  it('never trims a turn that is inside the reported viewport', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    let full = turns(10)
    window.setFullMessages(full)
    window.loadMore()
    const start = window.getWindowStart()
    window.setViewport({ startMessageIndex: start, endMessageIndex: full.length - 1 })

    for (let turn = 10; turn < 30; turn += 1) {
      full = [...full, userMessage(turn), assistantMessage(turn)]
      window.setFullMessages(full, true)
    }

    expect(window.getWindowStart()).toBe(start)
  })

  it('follows the tail again after resetToTail', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)

    window.loadMore()
    window.resetToTail()

    const grown = [...full, userMessage(50), assistantMessage(50)]
    window.setFullMessages(grown)
    expect(window.getWindowStart()).toBe(grown.length - WINDOW_TURNS * 2)
  })

  it('clamps the window when history shrinks (rollback)', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    window.loadMore()

    const rolledBack = full.slice(0, 60)
    const rendered = window.setFullMessages(rolledBack)
    expect(rendered).toHaveLength(WINDOW_TURNS * 2)
    expect(window.getWindowStart()).toBeLessThanOrEqual(60 - WINDOW_TURNS * 2)
  })

  it('keeps every toolResult paired with its assistant inside the window', () => {
    const window = createMessageWindow()
    const full = turns(30, { withToolCalls: true })
    const rendered = window.setFullMessages(full)

    expect(window.isEnabled()).toBe(true)
    const resultByCallId = new Map(
      rendered.filter((message) => message.role === 'toolResult').map((message) => [message.toolCallId, message]),
    )
    const missing = rendered
      .filter((message) => message.role === 'assistant')
      .flatMap((message) => message.content)
      .filter((chunk) => chunk?.type === 'toolCall')
      .filter((chunk) => !resultByCallId.has(chunk.id))
    expect(missing).toEqual([])
    expect(rendered).toHaveLength(WINDOW_TURNS * 3)
  })

  it('moves the window to any turn containing a full-array message index', () => {
    const window = createMessageWindow()
    const full = turns(20)
    window.setFullMessages(full)

    const historical = window.showMessageIndex(4)
    expect(historical).not.toBeNull()
    expect(window.getWindowStart()).toBe(4)
    expect(historical?.[0]).toBe(full[4])

    const latest = window.showMessageIndex(full.length - 2)
    expect(latest).not.toBeNull()
    expect(window.getWindowStart()).toBe(full.length - WINDOW_TURNS * 2)
    expect(latest?.at(-1)).toBe(full.at(-1))
  })

  it('keeps the existing array when the target turn is already rendered', () => {
    const window = createMessageWindow()
    const full = turns(20)
    const rendered = window.setFullMessages(full)

    expect(window.showMessageIndex(full.length - 1)).toBe(rendered)
    expect(window.getWindowMessages()).toBe(rendered)
  })

  it('identifies its own assigned window arrays by reference', () => {
    const window = createMessageWindow()
    const full = turns(50)
    const rendered = window.setFullMessages(full)
    expect(window.isAssignedWindow(rendered)).toBe(true)

    const page = window.loadMore()
    expect(page).not.toBeNull()
    expect(window.isAssignedWindow(page as ReturnType<typeof window.getWindowMessages>)).toBe(true)
    expect(window.isAssignedWindow(full)).toBe(false)
  })

  it('never evicts a turn that is on screen', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 3 })
    const full = turns(50)
    window.setFullMessages(full)

    window.setViewport({ startMessageIndex: full.length - 4, endMessageIndex: full.length - 1 })
    const paged = window.loadMore()

    expect(paged).not.toBeNull()
    expect(paged).toContain(full[full.length - 4])
    expect(paged).toContain(full[full.length - 1])
    expect(paged!.length).toBeGreaterThan(3 * 2)
  })

  it('evicts only below the reported viewport when paging history', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    const full = turns(50)
    window.setFullMessages(full)
    window.loadMore()

    window.setViewport({ startMessageIndex: 88, endMessageIndex: 91 })
    const paged = window.loadMore()

    expect(paged).toContain(full[88])
    expect(paged).toContain(full[91])
    expect(paged!.length).toBeLessThanOrEqual(4 * 2)
    expect(window.hasMoreNewer()).toBe(true)
  })

  it('undoes the last eviction on request', () => {
    const window = createMessageWindow({ windowTurns: 2, pageTurns: 2, maxTurns: 4 })
    const full = turns(50)
    window.setFullMessages(full)
    window.loadMore()
    window.loadMore()

    const capped = window.getWindowMessages()
    expect(window.hasMoreNewer()).toBe(true)

    expect(window.restoreEviction()).toBe(true)
    const restored = window.getWindowMessages()
    expect(restored.length).toBeGreaterThan(capped.length)
    expect(restored[restored.length - 1]).toBe(full[full.length - 1])
    expect(window.restoreEviction()).toBe(false)
  })

  it('covers the tail only when the right edge reaches the last turn', () => {
    const window = createMessageWindow()
    const full = turns(50)
    window.setFullMessages(full)
    expect(window.coversTail()).toBe(true)

    window.showMessageIndex(0)
    expect(window.coversTail()).toBe(false)
    expect(window.isAtTail()).toBe(false)

    let guard = 0
    while (window.hasMoreNewer() && guard < 100) {
      window.loadNewer()
      guard += 1
    }
    expect(window.coversTail()).toBe(true)
  })

  it('reports a disabled window as covering the tail', () => {
    const window = createMessageWindow({ enabled: false })
    window.setFullMessages(turns(2))
    expect(window.coversTail()).toBe(true)
  })
})
