// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { BotReflectionContext, reflectionSlots, type ReflectionEvent } from '../../src/components/chat/surface/bot-reflection-events'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'

const bus = vi.hoisted(() => ({
  emit: (() => {}) as (event: Record<string, unknown>) => void,
  state: (() => {}) as (event: Record<string, unknown>) => void,
  close: vi.fn(),
}))
vi.mock('@/lib/global-agent-sse-client', () => ({
  subscribeToAgentEvents: (fn: typeof bus.emit) => { bus.emit = fn; return bus.close },
  subscribeSseConnectionState: (fn: typeof bus.state) => { bus.state = fn; return bus.close },
}))

const messages = [
  { role: 'user', timestamp: 100, content: 'first' },
  { role: 'toolResult', timestamp: 125, toolCallId: 'a', content: [] },
  { role: 'user', timestamp: new Date(300).toISOString(), content: 'second' },
] as unknown as AgentMessage[]
function record(id: string, start: number, revision = 1): ReflectionEvent {
  return {
    id, startedAt: new Date(start).toISOString(), botId: 'one', sessionId: 'bot-one-live', depth: 'deep', trigger: 'scheduled',
    revision, stage: revision === 1 ? 'collect' : 'save', status: revision === 1 ? 'running' : 'done',
    endedAt: revision === 1 ? null : new Date(start + 200).toISOString(), mergedCount: 1,
  }
}
const initial = record('a', 250)
const page = (events: ReflectionEvent[], nextCursor: string | null = null) => Response.json({ events, nextCursor })
const request = vi.fn<typeof fetch>()
let root: Root
let host: HTMLDivElement
function render(bot = 'one', items = messages, session = `bot-${bot}-live`) {
  root.render(createElement(BotReflectionContext.Provider, { value: bot },
    createElement(MessageList, { messages: items, processScopeKey: session, assistantWaitingRow: 1 })))
}
function push(event: ReflectionEvent) {
  bus.emit({ type: 'bot_reflection_progress', sessionId: event.sessionId, botId: event.botId, reflection: event })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', request.mockReset())
  applyAppLanguageFromSnapshot('zh')
  bus.close.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('Bot reflection placement', () => {
  it('partitions history across adjacent windows without counting tools or cloning events', () => {
    const events = [record('before', 20), record('equal', 100), initial, record('tail', 500)]
    const first = reflectionSlots(events, messages, 0, 1, false)
    const second = reflectionSlots(events, messages, 2, 1, false)
    expect([...first.values()].flat().map(item => item.id)).toEqual(['before'])
    expect(second.get(0)?.map(item => item.id)).toEqual(['equal', 'a'])
    expect(second.get(1)?.map(item => item.id)).toEqual(['tail'])
    expect(reflectionSlots(events, [messages[2]], 0, 1, true).get(0)).toBeUndefined()
    expect(reflectionSlots(events, [], 0, 0, false).get(0)).toEqual(events)
  })

  it('keeps the same DOM row across stages, a late stale GET, and a reconnect, without polluting message indexes', async () => {
    const stale = Promise.withResolvers<Response>()
    request.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(page([record('a', 250, 4)], 'older')).mockResolvedValueOnce(page([record('early', 150, 3)]))
    await act(async () => render())
    expect(request.mock.calls[0][0]).toBe('/api/bots/one/reflection-timeline?sessionId=bot-one-live')
    act(() => push(initial))
    const row = host.querySelector('.quickforge-bot-reflection')!
    expect(row.textContent).toContain('它正在自省')
    expect(row.parentElement?.classList.contains('qf-message-list')).toBe(true)
    expect(row.previousElementSibling?.textContent).toContain('first')
    act(() => push(record('a', 250, 6)))
    await act(async () => stale.resolve(page([initial])))
    expect(host.querySelector('.quickforge-bot-reflection')).toBe(row)
    expect(row.textContent).toContain('它完成了自省')
    await act(async () => bus.state({ status: 'connected', recovered: true }))
    expect(request.mock.calls[2][0]).toContain('cursor=older')
    expect(host.querySelectorAll('.quickforge-bot-reflection')).toHaveLength(2)
    expect(row.previousElementSibling?.classList.contains('quickforge-bot-reflection')).toBe(true)
    expect(Array.from(host.querySelectorAll('[data-message-index]'), el => el.getAttribute('data-message-index'))).toEqual(['0', '2'])
    expect(host.querySelectorAll('.qf-user-message')).toHaveLength(2)
    expect(row.getAttribute('data-status')).toBe('done')
  })

  it('renders even without a user message, and discards cross-bot, stale, and unmounted responses', async () => {
    const slow = Promise.withResolvers<Response>()
    request.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(page([]))
    await act(async () => render('one', []))
    act(() => push(initial))
    expect(host.querySelectorAll('.quickforge-bot-reflection')).toHaveLength(1)
    await act(async () => render('two', []))
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await act(async () => slow.resolve(page([initial])))
    act(() => push(initial))
    expect(host.querySelector('.quickforge-bot-reflection')).toBeNull()
    act(() => push({ ...initial, botId: 'two', sessionId: 'bot-two-live' }))
    expect(host.querySelectorAll('.quickforge-bot-reflection')).toHaveLength(1)
    await act(async () => render('', [], 'plain-session'))
    expect(host.querySelector('.quickforge-bot-reflection')).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
    expect(bus.close).toHaveBeenCalledTimes(4)
  })
})
