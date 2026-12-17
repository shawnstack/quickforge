// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardState } from 'simple-intelligent-ui'
import { parseSafeInlineCardReply } from '../../src/lib/inline-cards-parser'
import { parseSafeInlineCardReply as parseServerSafeInlineCardReply } from '../../server/inline-cards/parser.mjs'
import { resetSessionViewActivity } from '../../src/lib/session-view-activity'
import { SessionViewPool } from '../../src/components/chat/SessionViewPool'
import {
  applyPluginFeaturesSnapshot,
  resetPluginFeaturesForTest,
} from '../../src/lib/plugin-features-client'
import { handleServerAgentSseEvent } from '../../src/lib/server-agent/sse-dispatch'
import type { ServerAgentCore } from '../../src/lib/server-agent/core'
import { findMatchingInlineCardRecord, useInlineCardsStore } from '../../src/stores/inline-cards-store'
import { useInlineCardsSurfaceState } from '../../src/components/chat/inline-cards/use-inline-cards-surface'
import InlineCardContent from '../../src/components/chat/inline-cards/InlineCardContent'
import { InlineCardsSurfaceContext, type InlineCardsSurfaceConfig } from '../../src/components/chat/surface/surface-context'

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function cardFixture(overrides: Partial<CardState> = {}): CardState {
  return {
    id: 'card_1',
    source: { itemId: 'msg:0:1', cardIndex: 0, digest: 'abc123' },
    card: { body: { elements: [] } },
    actions: [{ id: 'act-1', kind: 'button', label: 'Confirm' }],
    version: 1,
    status: 'open',
    values: { owner: 'Alice' },
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  }
}

function renderCardContent(surface: InlineCardsSurfaceConfig, props: Parameters<typeof InlineCardContent>[0]) {
  return createElement(InlineCardsSurfaceContext.Provider, { value: surface }, createElement(InlineCardContent, props))
}

describe('frontend inline cards parser nested fence restoration and server digest parity', () => {
  it('restores <card> tags inside fenced code blocks nested in a <card> and keeps digest identical with the server parser', () => {
    const content = [
      '```tsx',
      '<Card title="Outer" />',
      '```',
      '',
      '<card title="Docs">',
      'Example usage:',
      '```html',
      '<card title="InnerExample"><badge>OK</badge></card>',
      '```',
      '<button primary submit action="ack">Got it</button>',
      '</card>',
    ].join('\n')

    const clientParsed = parseSafeInlineCardReply(content, { streaming: false })
    const serverParsed = parseServerSafeInlineCardReply(content, { streaming: false })
    const clientCards = clientParsed.segments.filter((segment) => segment.type === 'card')
    const serverCards = serverParsed.segments.filter((segment) => segment.type === 'card')

    expect(clientCards).toHaveLength(1)
    expect(serverCards).toHaveLength(1)
    const serialized = JSON.stringify(clientCards[0]!.card)
    expect(serialized).toContain('<card title=\\"InnerExample\\">')
    expect(serialized).not.toMatch(/[\uE000\uE001]/)
    expect(clientCards[0]!.digest).toBe(serverCards[0]!.digest)
    expect(clientCards[0]!.card).toEqual(serverCards[0]!.card)
  })
})

describe('frontend inline cards PATCH/POST version race and transient load recovery', () => {
  const originalFetch = globalThis.fetch
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    useInlineCardsStore.getState().reset()
    resetPluginFeaturesForTest()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    resetSessionViewActivity()
  })

  it('waits for in-flight PATCH /values to settle and uses the refreshed version on POST /action without triggering false 409', async () => {
    const patchDeferred = deferred<Response>()
    const seenRequests: Array<{ method: string; url: string; body: Record<string, unknown> }> = []
    let serverVersion = 1

    globalThis.fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      seenRequests.push({ method, url: target, body })
      if (method === 'PATCH' && target.endsWith('/values')) {
        return patchDeferred.promise
      }
      if (method === 'POST' && target.endsWith('/action')) {
        if (body.version !== serverVersion) {
          return Promise.resolve(jsonResponse({
            ok: false,
            code: 'VERSION_CONFLICT',
            card: cardFixture({ id: 'card_race', version: serverVersion }),
          }, 409))
        }
        serverVersion += 1
        return Promise.resolve(jsonResponse({
          ok: true,
          card: cardFixture({ id: 'card_race', version: serverVersion, status: 'done' }),
          dispatched: 'prompt',
        }))
      }
      return Promise.resolve(jsonResponse({ ok: false }, 500))
    }) as typeof fetch

    const store = useInlineCardsStore.getState()
    store.mergeSessionCards('sess-1', [cardFixture({ id: 'card_race', version: 1, values: { owner: 'Alice' } })])

    const savePromise = store.saveCardValues('sess-1', 'card_race', { owner: 'Bob' })
    const submitPromise = store.submitCardAction('sess-1', 'card_race', {
      action: { action: 'deploy' },
      action_id: 'act-1',
      version: 1,
      form_value: { owner: 'Bob' },
    })

    await Promise.resolve()
    expect(seenRequests.map((entry) => entry.method)).toEqual(['PATCH'])

    serverVersion = 2
    patchDeferred.resolve(jsonResponse({
      ok: true,
      card: cardFixture({ id: 'card_race', version: 2, values: { owner: 'Bob' } }),
    }))

    const [saveOutcome, submitOutcome] = await Promise.all([savePromise, submitPromise])
    expect(saveOutcome).toEqual({ ok: true })
    expect(submitOutcome).toEqual({ ok: true })
    expect(seenRequests.map((entry) => entry.method)).toEqual(['PATCH', 'POST'])
    expect(seenRequests[1]?.body.version).toBe(2)
    expect(useInlineCardsStore.getState().cardsBySession['sess-1']?.['card_race']?.status).toBe('done')
  })

  it('cleans up in-flight PATCH tracking on failure so subsequent submitCardAction is not blocked and preserves error feedback', async () => {
    const patchDeferred = deferred<Response>()
    const seenMethods: string[] = []

    globalThis.fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      seenMethods.push(method)
      if (method === 'PATCH' && target.endsWith('/values')) {
        return patchDeferred.promise
      }
      if (method === 'POST' && target.endsWith('/action')) {
        return Promise.resolve(jsonResponse({
          ok: false,
          code: 'VALIDATION_FAILED',
          feedback: {
            errors: { owner: '此项为必填' },
            toast: { type: 'warning', content: '请先完善必填字段' },
          },
        }, 422))
      }
      return Promise.resolve(jsonResponse({ ok: false }, 500))
    }) as typeof fetch

    const store = useInlineCardsStore.getState()
    store.mergeSessionCards('sess-1', [cardFixture({ id: 'card_err', version: 1 })])

    const savePromise = store.saveCardValues('sess-1', 'card_err', { owner: '' })
    const submitPromise = store.submitCardAction('sess-1', 'card_err', {
      action: { action: 'deploy' },
      action_id: 'act-1',
      version: 1,
      form_value: { owner: '' },
    })

    await Promise.resolve()
    expect(seenMethods).toEqual(['PATCH'])

    patchDeferred.reject(new Error('network reset'))
    const [saveOutcome, submitOutcome] = await Promise.all([savePromise, submitPromise])
    expect(saveOutcome?.ok).toBe(false)
    expect(submitOutcome).toEqual({
      ok: false,
      message: '请先完善必填字段',
      final: false,
    })
    expect(seenMethods).toEqual(['PATCH', 'POST'])
    expect(useInlineCardsStore.getState().cardsBySession['sess-1']?.['card_err']?.feedback?.errors?.owner).toBe('此项为必填')
  })

  it('does not mark loadedBySession on transient network error and retries once when re-entering the session without looping', async () => {
    resetSessionViewActivity()
    applyPluginFeaturesSnapshot(['inline-cards'], 1)
    const cardMarkup = '<card title="Recoverable"><input name="owner" label="Owner" /><button primary submit>Send</button></card>'
    const parsedCard = parseSafeInlineCardReply(cardMarkup, { streaming: false }).segments.find((segment) => segment.type === 'card')
    if (!parsedCard || parsedCard.type !== 'card') throw new Error('Expected parsed card segment')
    const recordRecovered = cardFixture({
      id: 'card_recovered',
      source: { itemId: 'msg:retry:1', cardIndex: 0, digest: parsedCard.digest },
      card: parsedCard.card,
      values: { owner: 'Alice' },
    })

    let failRetrySession = true
    let retrySessionFetchCount = 0
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('/sess-retry/inline-cards')) {
        retrySessionFetchCount += 1
        if (failRetrySession) throw new TypeError('Failed to fetch')
        return jsonResponse({ enabled: true, cards: [recordRecovered] })
      }
      return jsonResponse({ enabled: true, cards: [] })
    }) as unknown as typeof fetch

    useInlineCardsStore.getState().mergeSessionCards('sess-retry', [cardFixture({ id: 'card_other_existing', source: { itemId: 'msg:other:0', cardIndex: 0, digest: 'other' } })])

    function PooledView({ sessionId }: { sessionId: string }) {
      const surface = useInlineCardsSurfaceState({ agent: { getBaseUrl: () => '' }, sessionId, readOnly: false })
      return renderCardContent(surface, { content: cardMarkup, finalized: true, itemId: 'msg:retry:1' })
    }

    const viewRetry = createElement(PooledView, { key: 'sess-retry', sessionId: 'sess-retry' })
    const viewOther = createElement(PooledView, { key: 'sess-other', sessionId: 'sess-other' })

    await act(async () => {
      root.render(createElement(SessionViewPool, { activeKey: 'sess-retry', activeView: viewRetry, maxInactive: 2 }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(useInlineCardsStore.getState().loadedBySession['sess-retry']).toBeFalsy()
    const countAfterInitialFailure = retrySessionFetchCount
    expect(countAfterInitialFailure).toBeLessThanOrEqual(2)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(retrySessionFetchCount).toBe(countAfterInitialFailure)

    await act(async () => {
      root.render(createElement(SessionViewPool, { activeKey: 'sess-other', activeView: viewOther, maxInactive: 2 }))
      await Promise.resolve()
    })

    failRetrySession = false
    await act(async () => {
      root.render(createElement(SessionViewPool, { activeKey: 'sess-retry', activeView: viewRetry, maxInactive: 2 }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(retrySessionFetchCount).toBeGreaterThan(countAfterInitialFailure)
    expect(useInlineCardsStore.getState().loadedBySession['sess-retry']).toBe(true)
    expect(useInlineCardsStore.getState().cardsBySession['sess-retry']?.['card_recovered']?.id).toBe('card_recovered')
    const slotRetry = container.querySelector('[data-quickforge-view="sess-retry"]')
    expect(slotRetry?.querySelector('input')?.disabled).toBe(false)
    expect(slotRetry?.querySelector('button')?.disabled).toBe(false)
  })

  it('clears cached cards on messages_replaced, drops pre-rollback late load responses, and reloads surviving cards', async () => {
    applyPluginFeaturesSnapshot(['inline-cards'], 1)
    const staleLoad = deferred<Response>()
    const freshLoad = deferred<Response>()
    let loadCount = 0

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      if (String(url).includes('/sess-rb/inline-cards')) {
        loadCount += 1
        return loadCount === 1 ? staleLoad.promise : freshLoad.promise
      }
      return Promise.resolve(jsonResponse({ enabled: true, cards: [] }))
    }) as unknown as typeof fetch

    const keepCard = cardFixture({
      id: 'card_keep',
      source: { itemId: 'msg:1:1700000001000', cardIndex: 0, digest: 'digest-1' },
      values: { owner: 'Turn1' },
    })
    const rolledBackCard = cardFixture({
      id: 'card_rolled_back',
      source: { itemId: 'msg:3:1700000002000', cardIndex: 0, digest: 'digest-2' },
      values: { owner: 'GhostDraft' },
    })

    const store = useInlineCardsStore.getState()
    store.setActiveSession('sess-rb')
    store.mergeSessionCards('sess-rb', [keepCard, rolledBackCard])
    const preRollbackLoad = store.loadSessionCards('sess-rb')
    expect(loadCount).toBe(1)

    const fakeCore = {
      sessionId: 'sess-rb',
      baseUrl: '',
      state: { messages: [], streamingMessage: undefined, contextCompaction: null, contextUsage: null },
      stateVersion: 1,
      noteSseEvent: () => true,
      applyLog: vi.fn(),
      localMessageEndSeq: () => 0,
      reconcileMessagesFromSummary: vi.fn(async () => {}),
      replayGoalIterationMarkers: vi.fn(),
      forwardWireEvent: vi.fn(),
    } as unknown as ServerAgentCore

    handleServerAgentSseEvent(fakeCore, {
      type: 'messages_replaced',
      reason: 'rollback',
      messages: [],
    })

    expect(useInlineCardsStore.getState().cardsBySession['sess-rb']).toBeUndefined()
    expect(loadCount).toBe(2)

    freshLoad.resolve(jsonResponse({ enabled: true, cards: [keepCard] }))
    await Promise.resolve()
    await Promise.resolve()
    staleLoad.resolve(jsonResponse({ enabled: true, cards: [keepCard, rolledBackCard] }))
    await preRollbackLoad
    await Promise.resolve()

    const finalCards = useInlineCardsStore.getState().cardsBySession['sess-rb']
    expect(Object.keys(finalCards ?? {})).toEqual(['card_keep'])
    expect(finalCards?.['card_rolled_back']).toBeUndefined()
  })

  it('does not cross-match an unpersisted later-turn card to an earlier turn record with the same digest', () => {
    const turn1Card = cardFixture({
      id: 'card_turn_1',
      source: { itemId: 'msg:1:1700000001000', cardIndex: 0, digest: 'shared-template-digest' },
      status: 'open',
      values: { owner: 'Turn1User' },
    })
    const sessionCards = { [turn1Card.id!]: turn1Card }

    expect(
      findMatchingInlineCardRecord(sessionCards, 'msg:1:1700000001000', 0, 'shared-template-digest', 1700000001000)?.id,
    ).toBe('card_turn_1')
    expect(
      findMatchingInlineCardRecord(sessionCards, 'msg:0:1700000001000', 0, 'shared-template-digest', 1700000001000)?.id,
    ).toBe('card_turn_1')
    expect(
      findMatchingInlineCardRecord(sessionCards, 'msg:5:1700000003000', 0, 'shared-template-digest', 1700000003000),
    ).toBeUndefined()

    const templateMarkup = '<card title="Same Template"><input name="owner" label="Owner" /><button primary submit action="ok">OK</button></card>'
    const parsedCard = parseSafeInlineCardReply(templateMarkup, { streaming: false }).segments.find((segment) => segment.type === 'card')
    if (!parsedCard || parsedCard.type !== 'card') throw new Error('Expected parsed card segment')
    const turn1RenderedCard = cardFixture({
      id: 'card_turn_1_rendered',
      source: { itemId: 'msg:1:1700000001000', cardIndex: 0, digest: parsedCard.digest },
      card: parsedCard.card,
      values: { owner: 'Turn1User' },
    })
    useInlineCardsStore.getState().mergeSessionCards('sess-dup', [turn1RenderedCard])

    const surface: InlineCardsSurfaceConfig = {
      sessionId: 'sess-dup',
      baseUrl: '',
      readOnly: false,
    }
    act(() => {
      root.render(renderCardContent(surface, {
        content: templateMarkup,
        finalized: true,
        itemId: 'msg:5:1700000003000',
        messageTimestamp: 1700000003000,
      }))
    })

    expect(container.querySelector('input')?.disabled).toBe(true)
    expect(container.querySelector('button')?.disabled).toBe(true)
  })
})
