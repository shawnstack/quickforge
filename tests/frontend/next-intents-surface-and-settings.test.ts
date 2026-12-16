import { beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, hooks } from './settings-react-harness'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const saveNextIntentsMock = vi.fn()

vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  const patched = {
    ...actual,
    ...hooks,
    useDebugValue: () => {},
    useSyncExternalStore: <T,>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
  }
  return {
    ...patched,
    default: patched,
  }
})

vi.mock('@/storage', () => ({
  getAppStorage: () => ({}),
}))

vi.mock('@/lib/model-reference', () => ({
  loadModelCatalog: vi.fn(async () => []),
  modelReferenceFromModel: vi.fn(() => null),
}))

vi.mock('@/lib/next-intents-settings', async (original) => {
  const actual = await original<typeof import('@/lib/next-intents-settings')>()
  return {
    ...actual,
    saveNextIntentsSettings: (...args: unknown[]) => saveNextIntentsMock(...args),
  }
})

import { readAgentSnapshot } from '@/components/chat/surface/chat-surface-agent'
import { createComposerStore } from '@/components/chat/surface/composer-store'
import { useChatSurfaceNextIntents } from '@/components/chat/surface/use-next-intents-surface'
import { useNextIntentsSettingsState } from '@/components/settings/tabs/default-options/useNextIntentsSettingsState'
import {
  DEFAULT_NEXT_INTENTS_SETTINGS,
  applyNextIntentsSettingsValue,
  type NextIntentsSettings,
} from '@/lib/next-intents-settings'
import { useNextIntentsStore } from '@/stores/next-intents-store'
import type { Agent, AgentMessage } from '@/components/chat/surface/ChatTypes'

function createSplitTailAgent(messageOffset: number, count: number, tailTimestamp: number): Agent {
  const messages: AgentMessage[] = Array.from({ length: count }, (_, index) => {
    if (index === count - 1) {
      return {
        role: 'assistant',
        content: [{ type: 'text', text: 'tail answer without persisted next intents' }],
        timestamp: tailTimestamp,
      } as unknown as AgentMessage
    }
    return {
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `msg-${index}`,
      timestamp: index + 1,
    } as unknown as AgentMessage
  })
  return {
    messageOffset,
    state: {
      systemPrompt: '',
      model: { id: 'claude-test', provider: 'anthropic', reasoning: false },
      thinkingLevel: 'off',
      tools: [],
      messages,
      isStreaming: false,
      pendingToolCalls: new Set<string>(),
    },
    subscribe: vi.fn(() => () => {}),
    abort: vi.fn(),
    prompt: vi.fn(async () => {}),
  } as unknown as Agent
}

describe('useChatSurfaceNextIntents split window messageOffset', () => {
  beforeEach(() => {
    harness.reset()
    applyNextIntentsSettingsValue(DEFAULT_NEXT_INTENTS_SETTINGS)
    useNextIntentsStore.getState().reset()
  })

  it('matches server absolute-index signature when split tail window has messageOffset > 0', () => {
    const agent = createSplitTailAgent(150, 50, 9999)
    const snapshot = readAgentSnapshot(agent)
    const liveItems = [
      { id: 'm1', label: '补充单元测试', prompt: '补充单元测试', kind: 'action' as const, source: 'model' as const },
    ]
    useNextIntentsStore.getState().setSessionIntents('sess-split', '199:9999', liveItems)

    harness.begin()
    const result = useChatSurfaceNextIntents({
      sessionId: 'sess-split',
      snapshot,
      readOnly: false,
      isReplyWaiting: false,
      leaseObserver: false,
      turnSummaryVisible: false,
      composerStore: createComposerStore(),
      composerDockRef: { current: null },
      applyEditorText: vi.fn(),
      sendMessage: vi.fn(),
    })

    expect(result.items).toEqual(liveItems)
  })
})

describe('useNextIntentsSettingsState concurrent save sequence guard', () => {
  beforeEach(() => {
    harness.reset()
    saveNextIntentsMock.mockReset()
    applyNextIntentsSettingsValue(DEFAULT_NEXT_INTENTS_SETTINGS)
  })

  function useRenderedSettingsState(callbacks: {
    loadPendingRef?: { current: boolean }
    markSaved?: ReturnType<typeof vi.fn>
    setSaved?: ReturnType<typeof vi.fn>
    setError?: ReturnType<typeof vi.fn>
  } = {}) {
    harness.begin()
    return useNextIntentsSettingsState({
      loadPendingRef: callbacks.loadPendingRef ?? { current: false },
      markSaved: callbacks.markSaved ?? vi.fn(),
      setSaved: callbacks.setSaved ?? vi.fn(),
      setError: callbacks.setError ?? vi.fn(),
    })
  }

  it('ignores a stale earlier save that resolves after a newer save', async () => {
    const first = createDeferred<NextIntentsSettings>()
    const second = createDeferred<NextIntentsSettings>()
    const third = createDeferred<NextIntentsSettings>()
    saveNextIntentsMock
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)

    const markSaved = vi.fn()
    const setSaved = vi.fn()
    const setError = vi.fn()
    const callbacks = { markSaved, setSaved, setError }

    const firstRender = useRenderedSettingsState(callbacks)
    firstRender.updateNextIntentsEnabled(false)
    const secondRender = useRenderedSettingsState(callbacks)
    secondRender.updateNextIntentsMode('rules')

    const secondSettings: NextIntentsSettings = { enabled: false, mode: 'rules', modelRef: null }
    const firstSettings: NextIntentsSettings = { enabled: false, mode: 'auto', modelRef: null }
    second.resolve(secondSettings)
    await Promise.resolve()
    await Promise.resolve()

    first.resolve(firstSettings)
    await Promise.resolve()
    await Promise.resolve()

    expect(markSaved).toHaveBeenCalledTimes(1)
    expect(setError).not.toHaveBeenCalled()

    const afterOutOfOrder = useRenderedSettingsState(callbacks)
    expect(afterOutOfOrder.nextIntentsEnabled).toBe(false)
    expect(afterOutOfOrder.nextIntentsMode).toBe('rules')

    afterOutOfOrder.updateNextIntentsEnabled(true)
    expect(saveNextIntentsMock).toHaveBeenLastCalledWith(expect.anything(), {
      enabled: true,
      mode: 'rules',
      modelRef: null,
    })
    third.resolve({ enabled: true, mode: 'rules', modelRef: null })
    await Promise.resolve()
  })

  it('ignores a stale earlier save that rejects after a newer save succeeds', async () => {
    const first = createDeferred<NextIntentsSettings>()
    const second = createDeferred<NextIntentsSettings>()
    const third = createDeferred<NextIntentsSettings>()
    saveNextIntentsMock
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)

    const markSaved = vi.fn()
    const setSaved = vi.fn()
    const setError = vi.fn()
    const callbacks = { markSaved, setSaved, setError }

    const firstRender = useRenderedSettingsState(callbacks)
    firstRender.updateNextIntentsEnabled(false)
    const secondRender = useRenderedSettingsState(callbacks)
    secondRender.updateNextIntentsMode('sidecar')

    const secondSettings: NextIntentsSettings = { enabled: false, mode: 'sidecar', modelRef: null }
    second.resolve(secondSettings)
    await Promise.resolve()
    await Promise.resolve()

    first.reject(new Error('stale network failure'))
    await Promise.resolve()
    await Promise.resolve()

    const afterReject = useRenderedSettingsState(callbacks)
    expect(afterReject.nextIntentsEnabled).toBe(false)
    expect(afterReject.nextIntentsMode).toBe('sidecar')
    expect(setError).not.toHaveBeenCalled()

    afterReject.updateNextIntentsEnabled(true)
    expect(saveNextIntentsMock).toHaveBeenLastCalledWith(expect.anything(), {
      enabled: true,
      mode: 'sidecar',
      modelRef: null,
    })
    third.resolve({ enabled: true, mode: 'sidecar', modelRef: null })
    await Promise.resolve()
  })
})
