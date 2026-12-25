import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import {
  DEFAULT_NEXT_INTENTS_SETTINGS,
  NEXT_INTENTS_SETTINGS_KEY,
  applyNextIntentsSettingsValue,
  getCachedNextIntentsSettings,
  loadNextIntentsSettings,
  saveNextIntentsSettings,
  subscribeNextIntentsSettings,
} from '@/lib/next-intents-settings'
import {
  readPersistedNextIntents,
  resolveInlinePrediction,
  stripNextIntentsTrailer,
  type NextIntentItem,
} from '@/lib/next-intents-parser'
import { assistantContentParts } from '@/components/chat/surface/content-parts'
import { NextIntentsStrip } from '@/components/chat/surface/NextIntentsStrip'
import { assistantText } from '@/lib/message-utils'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import { handleServerAgentSseEvent } from '@/lib/server-agent/sse-dispatch'
import type { ServerAgentCore } from '@/lib/server-agent/core'
import type { AppStorage } from '@/storage'

function createMemoryStorage(initial: Record<string, unknown> = {}): AppStorage {
  const map = new Map<string, unknown>(Object.entries(initial))
  return {
    settings: {
      get: async <T>(key: string) => (map.has(key) ? (map.get(key) as T) : null),
      set: async (key: string, value: unknown) => {
        map.set(key, value)
      },
    },
  } as unknown as AppStorage
}

describe('next-intents frontend parser, streaming mask & copy hygiene', () => {
  it('masks partial <next prefixes and unclosed blocks during streaming without touching fenced code', () => {
    const codeSample = '示例：\n```xml\n<next>\n保留示例\n</next>\n```\n正文'
    expect(stripNextIntentsTrailer(`${codeSample}\n<ne`, { streaming: true })).toBe(codeSample)
    expect(stripNextIntentsTrailer(`${codeSample}\n<next>\n建议一`, { streaming: true })).toBe(codeSample)
    expect(stripNextIntentsTrailer(`${codeSample}\n<next>\n建议一`, { streaming: false })).toBe(codeSample)
    expect(stripNextIntentsTrailer(`${codeSample}\n<next>\n建议一\n</next>`, { streaming: false })).toBe(codeSample)

    const inlineMention = '剥离 `<next>` 等标签，保留后续全部说明。\n第二段正文完整显示。'
    expect(stripNextIntentsTrailer(inlineMention, { streaming: true })).toBe(inlineMention)
    expect(stripNextIntentsTrailer(inlineMention, { streaming: false })).toBe(inlineMention)
    expect(stripNextIntentsTrailer(`${inlineMention}\n<next>\n继续吧\n</next>`, { streaming: false })).toBe(inlineMention)

    const midBodyBlock = '示例：\n<next>\n举例\n</next>\n上面是格式说明。'
    expect(stripNextIntentsTrailer(midBodyBlock, { streaming: false })).toBe(midBodyBlock)

    expect(stripNextIntentsTrailer('当 x <', { streaming: true })).toBe('当 x <')
    expect(stripNextIntentsTrailer('剥离 `<ne', { streaming: true })).toBe('剥离 `<ne')
  })

  it('strips <next> trailers in assistantContentParts and assistantText copy extraction', () => {
    const streamingMsg = {
      role: 'assistant' as const,
      content: [{ type: 'text' as const, text: '修改完成了。\n<next>\n跑单测' }],
      timestamp: 100,
    }
    const parts = assistantContentParts(streamingMsg as never, { isStreaming: true })
    expect(parts).toHaveLength(1)
    expect(parts[0].kind === 'text' ? parts[0].text : '').toBe('修改完成了。')

    const finalMsg = {
      role: 'assistant' as const,
      content: [{ type: 'text' as const, text: '修改完成了。\n<next>\n跑单测\n</next>' }],
      timestamp: 100,
    }
    expect(assistantText(finalMsg as never)).toBe('修改完成了。')
  })

  it('hydrates persisted next intents only from the tail assistant message', () => {
    const messages = [
      { role: 'user', content: 'q1' },
      {
        role: 'assistant',
        id: 'a1',
        content: [{ type: 'text', text: 'ans1' }],
        details: {
          quickforgeNextIntents: {
            version: 1,
            signature: '1:a1',
            items: [{ id: '1', label: '继续测试', prompt: '继续测试', kind: 'action', source: 'rule' }],
          },
        },
      },
    ]
    const hydrated = readPersistedNextIntents(messages)
    expect(hydrated?.signature).toBe('1:a1')
    expect(hydrated?.items.map((i) => i.label)).toEqual(['继续测试'])
    expect(hydrated?.prediction).toBeUndefined()
    expect(resolveInlinePrediction(hydrated?.prediction, hydrated?.items ?? [])).toEqual({
      text: '继续测试',
      source: 'rule',
    })

    const withExplicitNull = [
      { role: 'user', content: 'q1' },
      {
        role: 'assistant',
        id: 'a2',
        content: [{ type: 'text', text: 'ans2' }],
        details: {
          quickforgeNextIntents: {
            version: 1,
            signature: '1:a2',
            mode: 'sidecar',
            items: [{ id: '1', label: '运行测试验证改动', prompt: '请运行测试验证', kind: 'action', source: 'rule' }],
            prediction: null,
          },
        },
      },
    ]
    const pendingHydrated = readPersistedNextIntents(withExplicitNull)
    expect(pendingHydrated?.prediction).toBeNull()
    expect(resolveInlinePrediction(pendingHydrated?.prediction, pendingHydrated?.items ?? [])).toBeNull()

    const withTrailingUser = [...messages, { role: 'user', content: 'q2' }]
    expect(readPersistedNextIntents(withTrailingUser)).toBeNull()
  })
})

describe('next-intents settings cache & live broadcast', () => {
  beforeEach(() => {
    applyNextIntentsSettingsValue(DEFAULT_NEXT_INTENTS_SETTINGS)
  })

  it('notifies subscribers immediately on save so toggling takes effect without reload', async () => {
    const storage = createMemoryStorage()
    const listener = vi.fn()
    const unsubscribe = subscribeNextIntentsSettings(listener)

    await saveNextIntentsSettings(storage, {
      enabled: false,
      mode: 'rules',
      inlineEnabled: false,
      pillsEnabled: true,
      modelRef: null,
    })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(getCachedNextIntentsSettings()).toEqual({
      enabled: false,
      mode: 'rules',
      inlineEnabled: false,
      pillsEnabled: true,
      modelRef: null,
    })

    const loaded = await loadNextIntentsSettings(storage)
    expect(loaded.enabled).toBe(false)
    expect(loaded.mode).toBe('rules')
    expect(loaded.inlineEnabled).toBe(false)
    expect(loaded.pillsEnabled).toBe(true)
    expect(await storage.settings.get(NEXT_INTENTS_SETTINGS_KEY)).toEqual({
      enabled: false,
      mode: 'rules',
      inlineEnabled: false,
      pillsEnabled: true,
      modelRef: null,
    })

    unsubscribe()
  })

  it('ignores stale concurrent saveNextIntentsSettings completions so an earlier save never overwrites a newer cache value', async () => {
    const deferredSaves: Array<() => void> = []
    const storage = {
      settings: {
        get: async () => null,
        set: vi.fn(
          () => new Promise<void>((resolve) => {
            deferredSaves.push(resolve)
          }),
        ),
      },
    } as unknown as AppStorage

    const listener = vi.fn()
    const unsubscribe = subscribeNextIntentsSettings(listener)

    const firstSave = saveNextIntentsSettings(storage, {
      enabled: false,
      mode: 'rules',
      inlineEnabled: false,
      pillsEnabled: true,
      modelRef: null,
    })
    const secondSave = saveNextIntentsSettings(storage, {
      enabled: true,
      mode: 'sidecar',
      inlineEnabled: true,
      pillsEnabled: false,
      modelRef: { version: 1, source: 'custom', providerId: 'p-new', modelId: 'm-new' },
    })

    expect(deferredSaves).toHaveLength(2)

    deferredSaves[1]()
    const secondResult = await secondSave
    expect(secondResult).toEqual({
      enabled: true,
      mode: 'sidecar',
      inlineEnabled: true,
      pillsEnabled: false,
      modelRef: { version: 1, source: 'custom', providerId: 'p-new', modelId: 'm-new' },
    })
    expect(getCachedNextIntentsSettings()).toEqual(secondResult)
    expect(listener).toHaveBeenCalledTimes(1)

    deferredSaves[0]()
    const firstResult = await firstSave
    expect(firstResult).toEqual({
      enabled: false,
      mode: 'rules',
      inlineEnabled: false,
      pillsEnabled: true,
      modelRef: null,
    })
    expect(getCachedNextIntentsSettings()).toEqual(secondResult)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
  })

  it('prevents stale late-resolving loadNextIntentsSettings from overwriting a newer save or newer load', async () => {
    const deferredLoads: Array<(value: unknown) => void> = []
    const storage = {
      settings: {
        get: vi.fn(
          () => new Promise<unknown>((resolve) => {
            deferredLoads.push(resolve)
          }),
        ),
        set: vi.fn(async () => {}),
      },
    } as unknown as AppStorage

    const staleLoad = loadNextIntentsSettings(storage)
    const saved = await saveNextIntentsSettings(storage, {
      enabled: false,
      mode: 'sidecar',
      inlineEnabled: true,
      pillsEnabled: false,
      modelRef: null,
    })
    expect(getCachedNextIntentsSettings()).toEqual(saved)

    deferredLoads[0]({ enabled: true, mode: 'auto', inlineEnabled: false, pillsEnabled: true, modelRef: null })
    const loadedAfterSave = await staleLoad
    expect(getCachedNextIntentsSettings()).toEqual(saved)
    expect(loadedAfterSave).toEqual(saved)

    const firstLoad = loadNextIntentsSettings(storage)
    const secondLoad = loadNextIntentsSettings(storage)
    deferredLoads[2]({ enabled: false, mode: 'rules', modelRef: null })
    await secondLoad
    expect(getCachedNextIntentsSettings()).toEqual({ enabled: false, mode: 'rules', inlineEnabled: true, pillsEnabled: true, modelRef: null })

    deferredLoads[1]({ enabled: true, mode: 'auto', inlineEnabled: false, pillsEnabled: true, modelRef: null })
    await firstLoad
    expect(getCachedNextIntentsSettings()).toEqual({ enabled: false, mode: 'rules', inlineEnabled: true, pillsEnabled: true, modelRef: null })
  })
})

describe('next-intents SSE dispatch & store lifecycle', () => {
  beforeEach(() => {
    useNextIntentsStore.getState().reset()
  })

  it('updates store on next_intents_updated and clears stale intents on agent_start', () => {
    const fakeCore = {
      sessionId: 'sess-sse',
      state: { isStreaming: false, messages: [] },
      stateVersion: 0,
      noteSseEvent: () => true,
      forwardWireEvent: vi.fn(),
      applyServerStreaming: vi.fn(),
      startStateWatchdog: vi.fn(),
      setStreamingState: vi.fn(),
      notifyRunStateChanged: vi.fn(),
      notifyStateChanged: vi.fn(),
    } as unknown as ServerAgentCore

    handleServerAgentSseEvent(fakeCore, {
      type: 'next_intents_updated',
      signature: '1:a1',
      items: [{ id: 'm1', label: '补一条回归测试', prompt: '补一条回归测试', kind: 'followup', source: 'model' }],
      prediction: { text: '顺便补一条单测吧', source: 'model' },
    })

    expect(useNextIntentsStore.getState().bySession['sess-sse']).toEqual({
      signature: '1:a1',
      items: [{ id: 'm1', label: '补一条回归测试', prompt: '补一条回归测试', kind: 'followup', source: 'model' }],
      prediction: { text: '顺便补一条单测吧', source: 'model' },
    })

    useNextIntentsStore.getState().dismissSessionPills('sess-sse', '1:a1')
    expect(useNextIntentsStore.getState().dismissedPillsSignatureBySession['sess-sse']).toBe('1:a1')
    expect(useNextIntentsStore.getState().dismissedInlineSignatureBySession['sess-sse']).toBeUndefined()

    useNextIntentsStore.getState().dismissSessionInlinePrediction('sess-sse', '1:a1')
    expect(useNextIntentsStore.getState().dismissedInlineSignatureBySession['sess-sse']).toBe('1:a1')

    handleServerAgentSseEvent(fakeCore, {
      type: 'next_intents_updated',
      signature: '3:a2',
      items: [{ id: 'm2', label: '新一轮建议', prompt: '新一轮建议', kind: 'followup', source: 'model' }],
      prediction: null,
    })
    expect(useNextIntentsStore.getState().dismissedPillsSignatureBySession['sess-sse']).toBeUndefined()
    expect(useNextIntentsStore.getState().dismissedInlineSignatureBySession['sess-sse']).toBeUndefined()
    expect(useNextIntentsStore.getState().bySession['sess-sse']?.prediction).toBeNull()

    useNextIntentsStore.getState().dismissSessionIntents('sess-sse', '3:a2')
    expect(useNextIntentsStore.getState().dismissedPillsSignatureBySession['sess-sse']).toBe('3:a2')
    expect(useNextIntentsStore.getState().dismissedInlineSignatureBySession['sess-sse']).toBe('3:a2')

    handleServerAgentSseEvent(fakeCore, { type: 'agent_start' })
    expect(useNextIntentsStore.getState().bySession['sess-sse']).toBeUndefined()
    expect(useNextIntentsStore.getState().dismissedPillsSignatureBySession['sess-sse']).toBeUndefined()
    expect(useNextIntentsStore.getState().dismissedInlineSignatureBySession['sess-sse']).toBeUndefined()
  })
})

function collectButtons(node: unknown, out: Array<ReactElement<Record<string, unknown>>> = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectButtons(child, out)
    return out
  }
  const el = node as ReactElement<Record<string, unknown>>
  if (el.type === 'button') out.push(el)
  if (el.props && 'children' in el.props) collectButtons(el.props.children, out)
  return out
}

describe('NextIntentsStrip click, send, and dismiss interactions', () => {
  it('fills input on normal click, sends directly on Ctrl/Cmd+click or arrow click, and dismisses via close button', () => {
    const items: NextIntentItem[] = [
      { id: 'r1', label: '运行测试验证改动', prompt: '请运行测试验证', kind: 'action', source: 'rule' },
    ]
    const onFill = vi.fn()
    const onSend = vi.fn()
    const onDismiss = vi.fn()

    const tree = NextIntentsStrip({ items, onFill, onSend, onDismiss })
    const buttons = collectButtons(tree)
    const fillBtn = buttons.find((btn) => btn.props.className === 'quickforge-next-intent-fill')
    const sendBtn = buttons.find((btn) => btn.props.className === 'quickforge-next-intent-send')
    const dismissBtn = buttons.find((btn) => btn.props.className === 'quickforge-next-intents-dismiss')

    expect(fillBtn).toBeTruthy()
    expect(sendBtn).toBeTruthy()
    expect(dismissBtn).toBeTruthy()

    ;(fillBtn!.props.onClick as (event: { ctrlKey?: boolean; metaKey?: boolean }) => void)({ ctrlKey: false, metaKey: false })
    expect(onFill).toHaveBeenCalledWith(items[0])
    expect(onSend).not.toHaveBeenCalled()

    ;(fillBtn!.props.onClick as (event: { ctrlKey?: boolean; metaKey?: boolean }) => void)({ ctrlKey: true, metaKey: false })
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith(items[0])

    ;(sendBtn!.props.onClick as () => void)()
    expect(onSend).toHaveBeenCalledTimes(2)

    ;(dismissBtn!.props.onClick as () => void)()
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
