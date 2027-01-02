import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_QUEUED_MESSAGES,
  MAX_QUEUED_MESSAGE_TEXT_LENGTH,
  createQueuedMessage,
  enqueueQueuedMessage,
  loadStoredMessageQueueState,
  moveQueuedMessage,
  moveQueuedMessageToHead,
  normalizeStoredMessageQueueState,
  removeQueuedMessage,
  replaceQueuedMessageText,
  saveStoredMessageQueueState,
  type QueuedMessage,
} from '@/lib/message-queue'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('queued message pure operations', () => {
  it('trims text and rejects empty or oversized input', () => {
    expect(createQueuedMessage('  hi  ')).toMatchObject({ text: 'hi' })
    expect(createQueuedMessage('   ')).toBeNull()
    expect(createQueuedMessage('x'.repeat(MAX_QUEUED_MESSAGE_TEXT_LENGTH + 1))).toBeNull()
    const created = createQueuedMessage('a')
    expect(created).not.toBeNull()
    expect((created as { id: string }).id.length).toBeGreaterThan(0)
  })

  it('enforces the queue cap and FIFO order', () => {
    let items: QueuedMessage[] = []
    for (let i = 0; i < MAX_QUEUED_MESSAGES + 1; i++) {
      const next = enqueueQueuedMessage(items, `m${i}`)
      if (i < MAX_QUEUED_MESSAGES) items = next ?? []
      else expect(next).toBeNull()
    }
    expect(items).toHaveLength(MAX_QUEUED_MESSAGES)
    expect(items[0].text).toBe('m0')
  })

  it('removes and edits by id without touching siblings', () => {
    let items = enqueueQueuedMessage([], 'one') ?? []
    items = enqueueQueuedMessage(items, 'two') ?? []
    const idTwo = items[1].id
    items = replaceQueuedMessageText(items, idTwo, '  two! ') ?? items
    expect(items[1].text).toBe('two!')
    expect(replaceQueuedMessageText(items, 'missing', 'x')).toBeNull()
    expect(replaceQueuedMessageText(items, idTwo, '')).toBeNull()
    items = removeQueuedMessage(items, idTwo)
    expect(items.map((item) => item.text)).toEqual(['one'])
    expect(removeQueuedMessage(items, 'missing')).toHaveLength(1)
  })

  it('moves an item to the head preserving identity', () => {
    let items = enqueueQueuedMessage([], 'a') ?? []
    items = enqueueQueuedMessage(items, 'b') ?? []
    items = enqueueQueuedMessage(items, 'c') ?? []
    const moved = moveQueuedMessageToHead(items, items[2].id)
    expect(moved[0].text).toBe('c')
    expect(moved[0].id).toBe(items[2].id)
    expect(moveQueuedMessageToHead(items, 'missing').map((item) => item.text)).toEqual(['a', 'b', 'c'])
  })

  it('reorders by drag target index with clamping and identity', () => {
    let items = enqueueQueuedMessage([], 'a') ?? []
    items = enqueueQueuedMessage(items, 'b') ?? []
    items = enqueueQueuedMessage(items, 'c') ?? []

    let next = moveQueuedMessage(items, items[2].id, 0)
    expect(next.map((item) => item.text)).toEqual(['c', 'a', 'b'])
    expect(next[0].id).toBe(items[2].id)

    next = moveQueuedMessage(items, items[0].id, 2)
    expect(next.map((item) => item.text)).toEqual(['b', 'c', 'a'])

    expect(moveQueuedMessage(items, items[1].id, 1)).toEqual(items)
    expect(moveQueuedMessage(items, 'missing', 0)).toEqual(items)
    expect(moveQueuedMessage(items, items[0].id, -5).map((item) => item.text)).toEqual(['a', 'b', 'c'])
    expect(moveQueuedMessage(items, items[2].id, 99).map((item) => item.text)).toEqual(['a', 'b', 'c'])
    expect(moveQueuedMessage(items, items[1].id, 1.6).map((item) => item.text)).toEqual(['a', 'c', 'b'])
  })

  it('normalizes persisted state defensively', () => {
    expect(normalizeStoredMessageQueueState(null)).toEqual({ items: [], paused: false })
    expect(normalizeStoredMessageQueueState({ items: [
      { id: 'ok', text: ' kept ' },
      { id: '', text: 'no' },
      { id: 'bad-text' },
      { id: 'long', text: 'x'.repeat(MAX_QUEUED_MESSAGE_TEXT_LENGTH + 1) },
      'junk',
    ], paused: 'yes' })).toEqual({ items: [{ id: 'ok', text: 'kept' }], paused: false })
    expect(normalizeStoredMessageQueueState({ items: [], paused: true }).paused).toBe(true)
  })
})

describe('queued message persistence', () => {
  it('is a safe no-op without localStorage and round-trips with storage', () => {
    expect(loadStoredMessageQueueState('abc')).toEqual({ items: [], paused: false })
    expect(() => saveStoredMessageQueueState('abc', { items: [], paused: false })).not.toThrow()

    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    })

    try {
      expect(loadStoredMessageQueueState('pending-xyz')).toEqual({ items: [], paused: false })
      saveStoredMessageQueueState('pending-xyz', { items: [{ id: 'q1', text: 'x' }], paused: false })
      expect(backing.size).toBe(0)

      saveStoredMessageQueueState('s1', {
        items: [{ id: 'q1', text: 'hello' }, { id: 'q2', text: '' }],
        paused: true,
      })
      const state = loadStoredMessageQueueState('s1')
      expect(state.items).toEqual([{ id: 'q1', text: 'hello' }])
      expect(state.paused).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
