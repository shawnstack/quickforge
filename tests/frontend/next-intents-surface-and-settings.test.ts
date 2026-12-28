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
import { decorateEditor } from '@/components/chat/panel-decoration/editor-decorations'
import { createComposerStore } from '@/components/chat/surface/composer-store'
import { t } from '@/lib/i18n'
import {
  resolveInlinePredictionKeyDown,
  resolveInlinePredictionSuffix,
} from '@/components/chat/surface/message-editor-helpers'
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

  it('matches server absolute-index signature when split tail window has messageOffset > 0 and exposes pills and inline prediction in parallel without interfering', () => {
    const agent = createSplitTailAgent(150, 50, 9999)
    const snapshot = readAgentSnapshot(agent)
    const liveItems = [
      { id: 'm1', label: '补充单元测试', prompt: '补充单元测试', kind: 'action' as const, source: 'model' as const },
    ]
    useNextIntentsStore.getState().setSessionIntents(
      'sess-split',
      '199:9999',
      liveItems,
      { text: '顺便把单测也补上', source: 'model' },
    )

    const useRenderedSurface = () => {
      harness.begin()
      return useChatSurfaceNextIntents({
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
    }

    const bothResult = useRenderedSurface()
    expect(bothResult.items).toEqual(liveItems)
    expect(bothResult.inlinePrediction).toEqual({
      signature: '199:9999',
      text: '顺便把单测也补上',
    })

    bothResult.onDismiss()
    const afterDismissPills = useRenderedSurface()
    expect(afterDismissPills.items).toBeNull()
    expect(afterDismissPills.inlinePrediction).toEqual({
      signature: '199:9999',
      text: '顺便把单测也补上',
    })

    useNextIntentsStore.getState().reset()
    useNextIntentsStore.getState().setSessionIntents(
      'sess-split',
      '199:9999',
      liveItems,
      { text: '顺便把单测也补上', source: 'model' },
    )
    const freshResult = useRenderedSurface()
    freshResult.onDismissInlinePrediction()
    const afterDismissInline = useRenderedSurface()
    expect(afterDismissInline.items).toEqual(liveItems)
    expect(afterDismissInline.inlinePrediction).toBeNull()

    useNextIntentsStore.getState().reset()
    useNextIntentsStore.getState().setSessionIntents(
      'sess-split',
      '199:9999',
      liveItems,
      { text: '顺便把单测也补上', source: 'model' },
    )
    applyNextIntentsSettingsValue({ ...DEFAULT_NEXT_INTENTS_SETTINGS, inlineEnabled: true, pillsEnabled: false })
    const inlineOnlyResult = useRenderedSurface()
    expect(inlineOnlyResult.items).toBeNull()
    expect(inlineOnlyResult.inlinePrediction).toEqual({
      signature: '199:9999',
      text: '顺便把单测也补上',
    })

    applyNextIntentsSettingsValue({ ...DEFAULT_NEXT_INTENTS_SETTINGS, inlineEnabled: false, pillsEnabled: true })
    const pillsOnlyResult = useRenderedSurface()
    expect(pillsOnlyResult.items).toEqual(liveItems)
    expect(pillsOnlyResult.inlinePrediction).toBeNull()

    applyNextIntentsSettingsValue({ ...DEFAULT_NEXT_INTENTS_SETTINGS, inlineEnabled: false, pillsEnabled: false })
    const noneResult = useRenderedSurface()
    expect(noneResult.items).toBeNull()
    expect(noneResult.inlinePrediction).toBeNull()
  })

  it('suppresses inline prediction when sidecar emits explicit null prediction with rule items', () => {
    const agent = createSplitTailAgent(0, 2, 7777)
    const snapshot = readAgentSnapshot(agent)
    const ruleItems = [
      { id: 'rule-verify-changes', label: '运行测试验证改动', prompt: '请运行测试验证', kind: 'action' as const, source: 'rule' as const },
    ]
    useNextIntentsStore.getState().setSessionIntents('sess-sidecar', '1:7777', ruleItems, null)

    harness.begin()
    const waitingResult = useChatSurfaceNextIntents({
      sessionId: 'sess-sidecar',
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
    expect(waitingResult.inlinePrediction).toBeNull()

    useNextIntentsStore.getState().setSessionIntents(
      'sess-sidecar',
      '1:7777',
      ruleItems,
      { text: '跑下测试看看', source: 'model' },
    )
    harness.begin()
    const readyResult = useChatSurfaceNextIntents({
      sessionId: 'sess-sidecar',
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
    expect(readyResult.inlinePrediction).toEqual({
      signature: '1:7777',
      text: '跑下测试看看',
    })
  })

  it('does not subscribe ChatSurface to composerStore hasText transitions', () => {
    const agent = createSplitTailAgent(0, 2, 8888)
    const snapshot = readAgentSnapshot(agent)
    const items = [
      { id: 'n1', label: '继续', prompt: '继续', kind: 'action' as const, source: 'model' as const },
    ]
    useNextIntentsStore.getState().setSessionIntents('sess-stable', '1:8888', items, { text: '继续执行', source: 'model' })
    const store = createComposerStore()
    const subscribeHasTextSpy = vi.spyOn(store, 'subscribeHasText')

    harness.begin()
    const result = useChatSurfaceNextIntents({
      sessionId: 'sess-stable',
      snapshot,
      readOnly: false,
      isReplyWaiting: false,
      leaseObserver: false,
      turnSummaryVisible: false,
      composerStore: store,
      composerDockRef: { current: null },
      applyEditorText: vi.fn(),
      sendMessage: vi.fn(),
    })
    expect(result.inlinePrediction).toEqual({ signature: '1:8888', text: '继续执行' })
    expect(subscribeHasTextSpy).not.toHaveBeenCalled()
  })
})

describe('inline composer prediction suffix and Tab-only keydown rules', () => {
  it('computes full ghost text on empty input, matching suffix while typing, and hides on divergence or conflicts', () => {
    expect(resolveInlinePredictionSuffix('', '跑下测试看看')).toBe('跑下测试看看')
    expect(resolveInlinePredictionSuffix('跑下', '跑下测试看看')).toBe('测试看看')
    expect(resolveInlinePredictionSuffix('跑下', '跑下测试看看', { caretAtEnd: false })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { caretAtEnd: false })).toBe('跑下测试看看')
    expect(resolveInlinePredictionSuffix('跑下测试看看', '跑下测试看看')).toBeNull()
    expect(resolveInlinePredictionSuffix('改一下', '跑下测试看看')).toBeNull()
    expect(resolveInlinePredictionSuffix('/compact', '/compact')).toBeNull()
    expect(resolveInlinePredictionSuffix('看看 @src', '看看 @src/app.ts')).toBeNull()
    expect(resolveInlinePredictionSuffix('第一行\n', '第一行\n第二行')).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { isComposing: true })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { readOnly: true })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { hasAttachments: true })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { hasPathChips: true })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { hasContextChips: true })).toBeNull()
    expect(resolveInlinePredictionSuffix('', '跑下测试看看', { suppressed: true })).toBeNull()
  })

  it('accepts strictly on unmodified Tab and never on ArrowRight, Enter, Shift+Tab, or IME composing', () => {
    expect(resolveInlinePredictionKeyDown({ key: 'Tab' }, { hasGhostSuffix: true, isStreaming: false })).toBe('accept')
    expect(resolveInlinePredictionKeyDown({ key: 'ArrowRight' }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Enter' }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', shiftKey: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', ctrlKey: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', metaKey: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', altKey: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', isComposing: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab', defaultPrevented: true }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Process' }, { hasGhostSuffix: true, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Tab' }, { hasGhostSuffix: false, isStreaming: false })).toBe('none')
    expect(resolveInlinePredictionKeyDown({ key: 'Escape' }, { hasGhostSuffix: true, isStreaming: false })).toBe('dismiss')
    expect(resolveInlinePredictionKeyDown({ key: 'Escape' }, { hasGhostSuffix: true, isStreaming: true })).toBe('none')
  })

  it('prevents decorateEditor from stamping composerPlaceholder over an active inline prediction', () => {
    const textarea = {
      placeholder: '',
      dataset: { inlinePredictionActive: 'true' } as Record<string, string | undefined>,
    }
    const dock = { classList: { add: vi.fn() } }
    const shell = { classList: { add: vi.fn() }, parentElement: dock }
    const editor = {
      classList: { add: vi.fn() },
      dataset: {} as Record<string, string | undefined>,
      parentElement: shell,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelector: vi.fn((selector: string) => (selector === 'textarea' ? textarea : null)),
      querySelectorAll: vi.fn(() => []),
    }
    const panel = {
      querySelector: vi.fn((selector: string) => (selector === '.qf-message-editor' ? editor : null)),
    }

    const baseDeps = {
      panel: panel as unknown as HTMLElement,
      planMode: false,
      workspaceToolsEnabled: false,
      readOnly: false,
      allowModelControls: false,
      planModeEnabled: false,
      accessModeEnabled: false,
      commandSuggestionsEnabled: false,
      capabilitySuggestionsEnabled: false,
      attachmentsEnabled: false,
      fileReferenceSuggestionsEnabled: false,
      onTogglePlanMode: vi.fn(),
      onInput: vi.fn(),
      onFilesChange: vi.fn(),
      removeCommandSuggestions: vi.fn(),
      updateCommandSuggestions: vi.fn(),
      setupCommandTextareaHandler: vi.fn(),
      removeCapabilitySuggestions: vi.fn(),
      updateCapabilitySuggestions: vi.fn(),
      setupCapabilityTextareaHandler: vi.fn(),
      removeFileReferenceSuggestions: vi.fn(),
      updateFileReferenceSuggestions: vi.fn(),
      setupFileReferenceTextareaHandler: vi.fn(),
      syncContextChips: vi.fn(),
    }

    decorateEditor(baseDeps)
    expect(textarea.placeholder).toBe('')

    delete textarea.dataset.inlinePredictionActive
    decorateEditor(baseDeps)
    expect(textarea.placeholder).toBe(t('composerPlaceholder'))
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

    const secondSettings: NextIntentsSettings = { enabled: false, mode: 'rules', inlineEnabled: true, pillsEnabled: true, modelRef: null }
    const firstSettings: NextIntentsSettings = { enabled: false, mode: 'auto', inlineEnabled: true, pillsEnabled: true, modelRef: null }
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
      inlineEnabled: true,
      pillsEnabled: true,
      modelRef: null,
    })
    third.resolve({ enabled: true, mode: 'rules', inlineEnabled: true, pillsEnabled: true, modelRef: null })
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

    const secondSettings: NextIntentsSettings = { enabled: false, mode: 'sidecar', inlineEnabled: true, pillsEnabled: true, modelRef: null }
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
      inlineEnabled: true,
      pillsEnabled: true,
      modelRef: null,
    })
    third.resolve({ enabled: true, mode: 'sidecar', inlineEnabled: true, pillsEnabled: true, modelRef: null })
    await Promise.resolve()
  })

  it('toggles inlineEnabled and pillsEnabled independently without disabling the other carrier', async () => {
    saveNextIntentsMock.mockImplementation(async (_storage: unknown, next: NextIntentsSettings) => next)
    const callbacks = { markSaved: vi.fn(), setSaved: vi.fn(), setError: vi.fn() }

    const initial = useRenderedSettingsState(callbacks)
    expect(initial.nextIntentsInlineEnabled).toBe(true)
    expect(initial.nextIntentsPillsEnabled).toBe(true)

    initial.updateNextIntentsPillsEnabled(false)
    expect(saveNextIntentsMock).toHaveBeenLastCalledWith(expect.anything(), {
      enabled: true,
      mode: 'auto',
      inlineEnabled: true,
      pillsEnabled: false,
      modelRef: null,
    })

    const afterPillsOff = useRenderedSettingsState(callbacks)
    expect(afterPillsOff.nextIntentsInlineEnabled).toBe(true)
    expect(afterPillsOff.nextIntentsPillsEnabled).toBe(false)

    afterPillsOff.updateNextIntentsInlineEnabled(false)
    expect(saveNextIntentsMock).toHaveBeenLastCalledWith(expect.anything(), {
      enabled: true,
      mode: 'auto',
      inlineEnabled: false,
      pillsEnabled: false,
      modelRef: null,
    })
  })
})
