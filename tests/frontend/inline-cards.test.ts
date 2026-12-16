// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardState } from 'simple-intelligent-ui'
import { parseSafeInlineCardReply } from '../../src/lib/inline-cards-parser'
import { resetSessionViewActivity } from '../../src/lib/session-view-activity'
import { SessionViewPool } from '../../src/components/chat/SessionViewPool'
import {
  applyPluginFeaturesSnapshot,
  isPluginFeatureEnabledSync,
  resetPluginFeaturesForTest,
  subscribePluginFeatures,
} from '../../src/lib/plugin-features-client'
import {
  findMatchingInlineCardRecord,
  inlineCardDispatchKey,
  isPendingSessionId,
  useInlineCardsStore,
} from '../../src/stores/inline-cards-store'
import { inlineCardSubmissionFromDetails } from '../../src/lib/inline-card-submission'
import { UserMessage } from '../../src/components/chat/surface/UserMessage'
import { PluginListItem } from '../../src/components/plugins/PluginsPage'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { useInlineCardsSurfaceState } from '../../src/components/chat/inline-cards/use-inline-cards-surface'
import InlineCardContent, {
  openExternalCardUrl,
  resolveSafeExternalCardUrl,
} from '../../src/components/chat/inline-cards/InlineCardContent'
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

function renderCardContent(surface: InlineCardsSurfaceConfig, props: Parameters<typeof InlineCardContent>[0]) {
  return createElement(InlineCardsSurfaceContext.Provider, { value: surface }, createElement(InlineCardContent, props))
}

function inlineCardsPluginFixture(enabled: boolean, status: 'disabled' | 'loaded') {
  return {
    name: 'inline-cards', displayName: 'Inline Cards', version: '1.0.0', dir: '/plugins/inline-cards',
    enabled, status, permissions: [], tools: [], features: ['inline-cards'],
  }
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

describe('frontend safe inline card parser', () => {
  it('keeps <Card> inside tsx fences as plain text while parsing bare <card> tags', () => {
    const content = [
      '```tsx',
      '<Card title="CodeExample" />',
      '```',
      '',
      '<card title="LiveCard"><stat label="RPS" value="420" /></card>',
    ].join('\n')

    const parsed = parseSafeInlineCardReply(content, { streaming: false })
    const cards = parsed.segments.filter((segment) => segment.type === 'card')
    const texts = parsed.segments.filter((segment) => segment.type === 'text').map((segment) => segment.text).join('\n')

    expect(cards).toHaveLength(1)
    expect(cards[0].card.header?.title).toBe('LiveCard')
    expect(texts).toContain('<Card title="CodeExample" />')
  })
})

describe('inline cards store race safety, keepalive flush, and version conflict handling', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    useInlineCardsStore.getState().reset()
    resetPluginFeaturesForTest()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('drops late-arriving responses from an earlier session load so stale data cannot overwrite active state', async () => {
    const slowSessionA = deferred<Response>()
    const fastSessionB = deferred<Response>()

    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('/sess-a/')) return slowSessionA.promise
      return fastSessionB.promise
    }) as typeof fetch

    const store = useInlineCardsStore.getState()
    store.setActiveSession('sess-a')
    const loadA = store.loadSessionCards('sess-a')

    store.setActiveSession('sess-b')
    const loadB = store.loadSessionCards('sess-b')

    fastSessionB.resolve(jsonResponse({ enabled: true, cards: [cardFixture({ id: 'card_b', values: { owner: 'Bob' } })] }))
    await loadB

    slowSessionA.resolve(jsonResponse({ enabled: true, cards: [cardFixture({ id: 'card_a', values: { owner: 'StaleAlice' } })] }))
    await loadA

    const state = useInlineCardsStore.getState()
    expect(state.cardsBySession['sess-b']?.['card_b']?.values?.owner).toBe('Bob')
    expect(state.cardsBySession['sess-a']).toBeUndefined()
  })

  it('ignores out-of-order lower version SSE frames and preserves newer card version', () => {
    const store = useInlineCardsStore.getState()
    store.mergeSessionCards('sess-1', [cardFixture({ id: 'card_1', version: 3, values: { owner: 'Newest' } })])
    store.mergeSessionCards('sess-1', [cardFixture({ id: 'card_1', version: 2, values: { owner: 'Old' } })])

    expect(useInlineCardsStore.getState().cardsBySession['sess-1']?.['card_1']?.values?.owner).toBe('Newest')
    expect(useInlineCardsStore.getState().cardsBySession['sess-1']?.['card_1']?.version).toBe(3)
  })

  it('forwards keepalive flag and write headers on unload draft flush and handles plugin disabled / version conflict', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      calls.push({ url: target, init })
      if (target.endsWith('/values')) {
        return jsonResponse({ ok: true, card: cardFixture({ id: 'card_1', version: 2, values: { owner: 'DraftSaved' } }) })
      }
      if (target.includes('/card_conflict/')) {
        return jsonResponse({ ok: false, code: 'VERSION_CONFLICT', card: cardFixture({ id: 'card_conflict', version: 5, status: 'done' }) }, 409)
      }
      return jsonResponse({ ok: false, code: 'PLUGIN_DISABLED' }, 503)
    }) as typeof fetch

    const store = useInlineCardsStore.getState()
    const saveOutcome = await store.saveCardValues('sess-1', 'card_1', { owner: 'DraftSaved' }, {
      keepalive: true,
      getWriteHeaders: () => ({ 'x-quickforge-session-lease': 'lease-token-1' }),
    })

    expect(saveOutcome).toEqual({ ok: true })
    expect(calls[0]?.init?.keepalive).toBe(true)
    expect((calls[0]?.init?.headers as Record<string, string>)['x-quickforge-session-lease']).toBe('lease-token-1')

    const conflictOutcome = await store.submitCardAction('sess-1', 'card_conflict', { action: { action: 'deploy' }, action_id: 'act-1', version: 1 })
    expect(conflictOutcome?.ok).toBe(false)
    if (conflictOutcome && !conflictOutcome.ok) {
      expect(conflictOutcome.final).toBe(true)
      expect(conflictOutcome.conflictRecord?.version).toBe(5)
    }
    expect(useInlineCardsStore.getState().cardsBySession['sess-1']?.['card_conflict']?.status).toBe('done')

    const disabledOutcome = await store.submitCardAction('sess-1', 'card_disabled', { action: { action: 'deploy' }, action_id: 'act-1' })
    expect(disabledOutcome?.ok).toBe(false)
    if (disabledOutcome && !disabledOutcome.ok) expect(disabledOutcome.final).toBe(true)
  })

  it('matches persisted card records by timestamp suffix when paginated window index differs from server index', () => {
    const record = cardFixture({ id: 'card_paginated', source: { itemId: 'msg:42:1700000005555', cardIndex: 1, digest: 'digest-xyz' } })
    const matched = findMatchingInlineCardRecord({ [record.id!]: record }, 'msg:2:1700000005555', 1, 'digest-xyz', 1700000005555)
    expect(matched?.id).toBe('card_paginated')
  })

  it('tracks queued follow-up state, preserves note on dispatch failure, and recovers via retryCardDispatch', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    let retryShouldSucceed = false
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
      requests.push({ url: target, body })
      if (target.includes('/card_queued/action')) {
        return jsonResponse({ ok: true, card: cardFixture({ id: 'card_queued', version: 2, status: 'done' }), dispatched: 'follow-up' })
      }
      if (target.includes('/card_fail/action')) {
        return jsonResponse({ ok: true, card: cardFixture({ id: 'card_fail', version: 2, status: 'done' }), dispatched: 'failed', dispatchError: 'Model backend temporarily busy' })
      }
      if (target.includes('/card_fail/retry-dispatch')) {
        if (!retryShouldSucceed) {
          return jsonResponse({ ok: false, code: 'DISPATCH_FAILED', dispatched: 'failed', error: 'Still busy' }, 502)
        }
        return jsonResponse({ ok: true, card: cardFixture({ id: 'card_fail', version: 2, status: 'done' }), dispatched: 'prompt' })
      }
      return jsonResponse({ ok: false }, 500)
    }) as typeof fetch

    const store = useInlineCardsStore.getState()
    const dispatchedModes: string[] = []

    const queuedOutcome = await store.submitCardAction('sess-1', 'card_queued', { action: { action: 'go' }, action_id: 'act-1' }, { onDispatched: (mode) => dispatchedModes.push(mode) })
    expect(queuedOutcome).toEqual({ ok: true })
    expect(dispatchedModes).toEqual(['follow-up'])
    expect(useInlineCardsStore.getState().dispatchStateByCard[inlineCardDispatchKey('sess-1', 'card_queued')]).toEqual({ status: 'queued' })

    store.clearSessionQueuedDispatches('sess-1')
    expect(useInlineCardsStore.getState().dispatchStateByCard[inlineCardDispatchKey('sess-1', 'card_queued')]).toBeUndefined()

    const failOutcome = await store.submitCardAction('sess-1', 'card_fail', { action: { action: 'go' }, action_id: 'act-1' }, { note: 'Also update timeout', onDispatched: (mode) => dispatchedModes.push(mode) })
    expect(failOutcome).toEqual({ ok: true })
    expect(requests[1]?.body?.note).toBe('Also update timeout')
    expect(useInlineCardsStore.getState().dispatchStateByCard[inlineCardDispatchKey('sess-1', 'card_fail')]).toEqual({
      status: 'failed', error: 'Model backend temporarily busy', note: 'Also update timeout',
    })

    const firstRetry = await store.retryCardDispatch('sess-1', 'card_fail', { onDispatched: (mode) => dispatchedModes.push(mode) })
    expect(firstRetry).toBe(false)
    expect(requests[2]?.body?.note).toBe('Also update timeout')
    expect(useInlineCardsStore.getState().dispatchStateByCard[inlineCardDispatchKey('sess-1', 'card_fail')]?.status).toBe('failed')

    retryShouldSucceed = true
    const secondRetry = await store.retryCardDispatch('sess-1', 'card_fail', { onDispatched: (mode) => dispatchedModes.push(mode) })
    expect(secondRetry).toBe(true)
    expect(dispatchedModes).toEqual(['follow-up', 'prompt'])
    expect(useInlineCardsStore.getState().dispatchStateByCard[inlineCardDispatchKey('sess-1', 'card_fail')]).toBeUndefined()
  })
})

describe('structured inline card submission receipt in UserMessage', () => {
  it('renders compact receipt with fields and note instead of raw verbose reply text', () => {
    applyAppLanguageFromSnapshot('zh')
    const submission = inlineCardSubmissionFromDetails({
      inlineCardSubmission: {
        version: 1,
        cardId: 'card_1',
        cardTitle: '发布排期',
        kind: 'button',
        actionLabel: '确认发布',
        actionName: 'confirm_release',
        fields: [
          { name: 'batch', label: '批次数', value: '3' },
          { name: 'env', label: '环境', value: 'Prod' },
        ],
        note: '顺便把超时调到 60 秒',
      },
    })
    expect(submission?.actionLabel).toBe('确认发布')

    const html = renderToStaticMarkup(createElement(UserMessage, {
      message: {
        role: 'user',
        content: '[卡片提交] 发布排期\n- 批次数：3\n已点击操作：确认发布 (confirm_release)',
        timestamp: 1700000000000,
        details: {
          inlineCardSubmission: submission,
        },
      } as Parameters<typeof UserMessage>[0]['message'],
    }))

    expect(html).toContain('data-qf-card-receipt="true"')
    expect(html).toContain('发布排期')
    expect(html).toContain('已点击「确认发布」')
    expect(html).toContain('批次数')
    expect(html).toContain('Prod')
    expect(html).toContain('顺便把超时调到 60 秒')
    expect(html).not.toContain('confirm_release')
    expect(html).not.toContain('[卡片提交]')
  })
})

describe('plugin features hot-plug client and PluginsPage localization', () => {
  beforeEach(() => {
    resetPluginFeaturesForTest()
  })

  it('notifies subscribers on toggle and rejects stale lower plugin revisions', () => {
    let notifications = 0
    const unsub = subscribePluginFeatures(() => {
      notifications += 1
    })

    applyPluginFeaturesSnapshot(['inline-cards'], 3)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)
    expect(notifications).toBe(1)

    applyPluginFeaturesSnapshot([], 2)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(true)

    applyPluginFeaturesSnapshot([], 4)
    expect(isPluginFeatureEnabledSync('inline-cards')).toBe(false)
    expect(notifications).toBe(2)
    unsub()
  })

  it('renders localized inline-cards plugin name and description in PluginsPage', () => {
    applyAppLanguageFromSnapshot('zh')
    const zhHtml = renderToStaticMarkup(createElement(PluginListItem, { plugin: inlineCardsPluginFixture(false, 'disabled'), busy: false, onToggle: vi.fn() }))
    expect(zhHtml).toContain('对话卡片（Inline Cards）')
    expect(zhHtml).toContain('状态持久化')

    applyAppLanguageFromSnapshot('en')
    const enHtml = renderToStaticMarkup(createElement(PluginListItem, { plugin: inlineCardsPluginFixture(true, 'loaded'), busy: false, onToggle: vi.fn() }))
    expect(enHtml).toContain('Inline Cards')
    expect(enHtml).toContain('persisted state')
  })
})

describe('inline cards draft pending-* skipping, external URL allowlist, and language reactivity', () => {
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
  })

  it('skips HTTP fetches for pending-* draft sessions across store, surface hook, and InlineCardContent while still dropping late responses from earlier sessions', async () => {
    const slowRealSession = deferred<Response>()
    const fetchSpy = vi.fn((url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('/sess-real/')) return slowRealSession.promise
      return Promise.resolve(new Response(JSON.stringify({ enabled: true, cards: [] }), { status: 200 }))
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    expect(isPendingSessionId('pending-draft-1')).toBe(true)
    expect(isPendingSessionId('sess-real')).toBe(false)
    expect(isPendingSessionId(null)).toBe(false)

    const store = useInlineCardsStore.getState()
    store.setActiveSession('sess-real')
    const realLoad = store.loadSessionCards('sess-real')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    await store.loadSessionCards('pending-draft-store')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    applyPluginFeaturesSnapshot(['inline-cards'], 1)
    function SurfaceProbe({ sessionId }: { sessionId: string }) {
      useInlineCardsSurfaceState({
        agent: { getBaseUrl: () => '' },
        sessionId,
        readOnly: false,
      })
      return null
    }

    act(() => {
      root.render(createElement(SurfaceProbe, { sessionId: 'pending-draft-surface' }))
    })
    expect(useInlineCardsStore.getState().activeSessionId).toBe('pending-draft-surface')
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    slowRealSession.resolve(jsonResponse({ enabled: true, cards: [cardFixture({ id: 'card_late', values: { owner: 'Stale' } })] }))
    await realLoad
    expect(useInlineCardsStore.getState().cardsBySession['sess-real']).toBeUndefined()

    const draftSurface: InlineCardsSurfaceConfig = { sessionId: 'pending-draft-content', baseUrl: '', readOnly: false }
    act(() => {
      root.render(renderCardContent(draftSurface, {
        content: '<card title="Draft Form"><input name="owner" label="Owner" /><button primary submit>Go</button></card>',
        finalized: true,
        itemId: 'msg:0:1',
      }))
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('allows only http(s) URLs in openExternalCardUrl and silently ignores unsafe or invalid schemes', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

    expect(resolveSafeExternalCardUrl('https://example.com/docs?q=1#top')).toBe('https://example.com/docs?q=1#top')
    expect(resolveSafeExternalCardUrl('javascript:alert(1)')).toBeNull()

    openExternalCardUrl('https://example.com/docs?q=1#top')
    openExternalCardUrl('http://localhost:5176/guide')
    openExternalCardUrl('HTTPS://EXAMPLE.COM/UPPER')
    expect(openSpy).toHaveBeenCalledTimes(3)
    expect(openSpy).toHaveBeenNthCalledWith(1, 'https://example.com/docs?q=1#top', '_blank', 'noopener,noreferrer')
    expect(openSpy).toHaveBeenNthCalledWith(2, 'http://localhost:5176/guide', '_blank', 'noopener,noreferrer')
    expect(openSpy).toHaveBeenNthCalledWith(3, 'https://example.com/UPPER', '_blank', 'noopener,noreferrer')

    openSpy.mockClear()
    for (const unsafeUrl of ['javascript:alert(1)', '  javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'vbscript:msgbox(1)', '/relative/path', '', '   ']) {
      expect(() => openExternalCardUrl(unsafeUrl)).not.toThrow()
    }
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('updates built-in card messages when app language changes without freezing initial useMemo value', () => {
    const surface: InlineCardsSurfaceConfig = { sessionId: null, baseUrl: '', readOnly: false }
    const content = '<card title="Rate">\n<rating name="score" label="Score" />\n</card>'

    applyAppLanguageFromSnapshot('en')
    act(() => { root.render(renderCardContent(surface, { content, finalized: true, itemId: 'msg:lang:1' })) })
    expect(container.textContent).toContain('Not rated')

    applyAppLanguageFromSnapshot('zh')
    act(() => { root.render(renderCardContent(surface, { content, finalized: true, itemId: 'msg:lang:1' })) })
    expect(container.textContent).toContain('未评分')
  })

  it('re-syncs activeSessionId and reloads dropped cards when switching back to a pooled session without remounting', async () => {
    resetSessionViewActivity()
    applyPluginFeaturesSnapshot(['inline-cards'], 1)

    const cardMarkup = '<card title="Deploy Form"><input name="owner" label="Owner" /><button primary submit>Confirm</button></card>'
    const parsedCard = parseSafeInlineCardReply(cardMarkup, { streaming: false }).segments.find((segment) => segment.type === 'card')
    if (!parsedCard || parsedCard.type !== 'card') throw new Error('Expected parsed card segment')
    const recordA = cardFixture({ id: 'card_pooled_a', source: { itemId: 'msg:a:1', cardIndex: 0, digest: parsedCard.digest }, card: parsedCard.card, values: { owner: 'Alice' } })
    const recordB = cardFixture({ id: 'card_pooled_b', source: { itemId: 'msg:b:1', cardIndex: 0, digest: parsedCard.digest }, card: parsedCard.card, values: { owner: 'Bob' } })

    const slowFirstLoadsA: Array<ReturnType<typeof deferred<Response>>> = []
    let phase: 'initial-a' | 'switched-b' | 'returned-a' = 'initial-a'
    globalThis.fetch = vi.fn((url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('/sess-a/')) {
        if (phase === 'initial-a') {
          const pending = deferred<Response>()
          slowFirstLoadsA.push(pending)
          return pending.promise
        }
        return Promise.resolve(jsonResponse({ enabled: true, cards: [recordA] }))
      }
      if (target.includes('/sess-b/')) return Promise.resolve(jsonResponse({ enabled: true, cards: [recordB] }))
      return Promise.resolve(jsonResponse({ enabled: true, cards: [] }))
    }) as unknown as typeof fetch

    function PooledSessionView({ sessionId, itemId }: { sessionId: string; itemId: string }) {
      const surface = useInlineCardsSurfaceState({ agent: { getBaseUrl: () => '' }, sessionId, readOnly: false })
      return renderCardContent(surface, { content: cardMarkup, finalized: true, itemId })
    }

    const viewA = createElement(PooledSessionView, { key: 'sess-a', sessionId: 'sess-a', itemId: 'msg:a:1' })
    const viewB = createElement(PooledSessionView, { key: 'sess-b', sessionId: 'sess-b', itemId: 'msg:b:1' })

    await act(async () => { root.render(createElement(SessionViewPool, { activeKey: 'sess-a', activeView: viewA, maxInactive: 2 })) })
    expect(useInlineCardsStore.getState().activeSessionId).toBe('sess-a')
    expect(slowFirstLoadsA.length).toBeGreaterThan(0)

    phase = 'switched-b'
    await act(async () => { root.render(createElement(SessionViewPool, { activeKey: 'sess-b', activeView: viewB, maxInactive: 2 })) })
    expect(useInlineCardsStore.getState().activeSessionId).toBe('sess-b')
    expect(useInlineCardsStore.getState().cardsBySession['sess-b']?.['card_pooled_b']?.id).toBe('card_pooled_b')

    await act(async () => {
      for (const pending of slowFirstLoadsA) pending.resolve(jsonResponse({ enabled: true, cards: [recordA] }))
      await Promise.resolve()
    })
    expect(useInlineCardsStore.getState().cardsBySession['sess-a']).toBeUndefined()

    phase = 'returned-a'
    await act(async () => {
      root.render(createElement(SessionViewPool, { activeKey: 'sess-a', activeView: viewA, maxInactive: 2 }))
      await Promise.resolve()
    })

    expect(useInlineCardsStore.getState().activeSessionId).toBe('sess-a')
    expect(useInlineCardsStore.getState().cardsBySession['sess-a']?.['card_pooled_a']?.id).toBe('card_pooled_a')
    const slotA = container.querySelector('[data-quickforge-view="sess-a"]')
    expect(slotA?.querySelector('input')?.disabled).toBe(false)
    expect(slotA?.querySelector('button')?.disabled).toBe(false)
    resetSessionViewActivity()
  })

  it('does not let an inactive InlineCardContent consume its retry key before the session becomes active again', async () => {
    resetSessionViewActivity()
    const cardMarkup = '<card title="Hidden Form"><input name="owner" label="Owner" /><button primary submit>Send</button></card>'
    const parsedCard = parseSafeInlineCardReply(cardMarkup, { streaming: false }).segments.find((segment) => segment.type === 'card')
    if (!parsedCard || parsedCard.type !== 'card') throw new Error('Expected parsed card segment')
    const recordA = cardFixture({ id: 'card_inactive_retry', source: { itemId: 'msg:hidden:1', cardIndex: 0, digest: parsedCard.digest }, card: parsedCard.card, values: { owner: 'Carol' } })

    const fetchSpy = vi.fn(async () => jsonResponse({ enabled: true, cards: [recordA] }))
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    useInlineCardsStore.getState().setActiveSession('sess-b')
    const surfaceA: InlineCardsSurfaceConfig = { sessionId: 'sess-a', baseUrl: '', readOnly: false }
    await act(async () => {
      root.render(renderCardContent(surfaceA, { content: cardMarkup, finalized: true, itemId: 'msg:hidden:1' }))
      await Promise.resolve()
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(useInlineCardsStore.getState().cardsBySession['sess-a']).toBeUndefined()

    await act(async () => {
      useInlineCardsStore.getState().setActiveSession('sess-a')
      await Promise.resolve()
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(useInlineCardsStore.getState().cardsBySession['sess-a']?.['card_inactive_retry']?.id).toBe('card_inactive_retry')
    expect(container.querySelector('input')?.disabled).toBe(false)
  })

  it('keeps the card wrapper mounted across streaming to finalized transitions and defers formulas until finalized', () => {
    const surface: InlineCardsSurfaceConfig = { sessionId: null, baseUrl: '', readOnly: false }
    const streamingContent = '<card title="Live Calc"><slider name="n" label="N" min="1" max="10" default="3" />'
    const closedStillStreaming = '<card title="Live Calc"><slider name="n" label="N" min="1" max="10" default="3" /><stat label="Double" value="{n*2}" /></card>\nStill streaming...'

    act(() => {
      root.render(renderCardContent(surface, { content: streamingContent, finalized: false, itemId: 'msg:stream:1' }))
    })
    const wrapperDuringStream = container.querySelector('.qf-inline-card-host > div')
    expect(wrapperDuringStream).not.toBeNull()

    act(() => {
      root.render(renderCardContent(surface, { content: closedStillStreaming, finalized: false, itemId: 'msg:stream:1' }))
    })
    const wrapperWhileReplyStreaming = container.querySelector('.qf-inline-card-host > div')
    expect(wrapperWhileReplyStreaming).toBe(wrapperDuringStream)
    expect(container.textContent).toContain('{n*2}')

    act(() => {
      root.render(renderCardContent(surface, { content: closedStillStreaming, finalized: true, itemId: 'msg:stream:1' }))
    })
    const wrapperAfterFinalized = container.querySelector('.qf-inline-card-host > div')
    expect(wrapperAfterFinalized).toBe(wrapperDuringStream)
    expect(container.textContent).toContain('6')
    expect(container.textContent).not.toContain('{n*2}')
  })
})

