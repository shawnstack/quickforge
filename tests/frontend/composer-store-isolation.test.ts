// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { ComposerNextIntentsSlot } from '../../src/components/chat/surface/NextIntentsStrip'
import { useComposerPlusMenu, type ComposerPlusMenuController } from '../../src/components/chat/surface/ComposerPlusMenu'
import { useChatSurfaceNextIntents, type InlineComposerPrediction } from '../../src/components/chat/surface/use-next-intents-surface'
import { MessageEditor } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'
import { useNextIntentsStore } from '../../src/stores/next-intents-store'
import type { AgentSurfaceSnapshot } from '../../src/components/chat/surface/chat-surface-agent'

describe('composer store isolation', () => {
  it('notifies text subscribers only when the text changes', () => {
    const store = createComposerStore()
    const textListener = vi.fn()
    const attachmentListener = vi.fn()
    store.subscribeText(textListener)
    store.subscribeAttachments(attachmentListener)

    store.setText('a')

    expect(textListener).toHaveBeenCalledTimes(1)
    expect(attachmentListener).not.toHaveBeenCalled()
  })

  it('notifies attachment subscribers only when the list changes', () => {
    const store = createComposerStore()
    const textListener = vi.fn()
    const attachmentListener = vi.fn()
    store.subscribeText(textListener)
    store.subscribeAttachments(attachmentListener)

    store.setAttachments([{ id: 'a1', type: 'image', fileName: 'f.png', mimeType: 'image/png', size: 1, content: '' }])

    expect(attachmentListener).toHaveBeenCalledTimes(1)
    expect(textListener).not.toHaveBeenCalled()
  })

  it('keeps snapshot identities stable for unchanged writes', () => {
    const store = createComposerStore({ text: 'same' })
    const textListener = vi.fn()
    store.subscribeText(textListener)

    store.setText('same')

    expect(textListener).not.toHaveBeenCalled()
    expect(store.getText()).toBe('same')

    const list = store.getAttachments()
    store.setAttachments(list)
    expect(store.getAttachments()).toBe(list)
  })

  it('does not re-render MessageEditor when only the text changes', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    const store = createComposerStore()

    try {
      act(() => {
        root.render(createElement(MessageEditor, { store, currentModel: undefined }))
      })
      const editorRoot = container.querySelector('.qf-message-editor')
      const card = container.querySelector('.qf-message-editor > div')
      const textarea = container.querySelector('textarea')
      expect(editorRoot).not.toBeNull()

      act(() => store.setText('typed'))

      expect(container.querySelector('.qf-message-editor')).toBe(editorRoot)
      expect(container.querySelector('.qf-message-editor > div')).toBe(card)
      expect(container.querySelector('textarea')).toBe(textarea)
      expect(textarea!.value).toBe('typed')
    } finally {
      act(() => root.unmount())
      container.remove()
    }
  })

  it('keeps the send button live from the text slice alone', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    const store = createComposerStore()

    try {
      act(() => {
        root.render(createElement(MessageEditor, { store }))
      })
      const send = () => container.querySelector<HTMLButtonElement>('.quickforge-send-button')
      expect(send()!.disabled).toBe(true)

      act(() => store.setText('hello'))

      expect(send()!.disabled).toBe(false)
    } finally {
      act(() => root.unmount())
      container.remove()
    }
  })

  it('hides and restores ComposerNextIntentsSlot on empty/non-empty transitions without re-rendering its parent', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    const store = createComposerStore()
    const items = [{ id: 'n1', label: 'Run tests', prompt: 'Run tests', kind: 'action' as const, source: 'model' as const }]
    let parentRenders = 0

    function Host() {
      parentRenders += 1
      return createElement(ComposerNextIntentsSlot, {
        composerStore: store,
        items,
        onFill: () => {},
        onSend: () => {},
        onDismiss: () => {},
      })
    }

    try {
      act(() => {
        root.render(createElement(Host))
      })
      expect(parentRenders).toBe(1)
      expect(container.querySelector('.quickforge-next-intents-strip')).not.toBeNull()

      act(() => store.setText('a'))
      expect(parentRenders).toBe(1)
      expect(container.querySelector('.quickforge-next-intents-strip')).toBeNull()

      act(() => store.setText(''))
      expect(parentRenders).toBe(1)
      expect(container.querySelector('.quickforge-next-intents-strip')).not.toBeNull()
    } finally {
      act(() => root.unmount())
      container.remove()
    }
  })

  it('keeps useComposerPlusMenu controller reference stable across unrelated parent re-renders', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    const seen: ComposerPlusMenuController[] = []
    const onBeforeOpen = vi.fn()

    function Harness({ tick }: { tick: number }) {
      const controller = useComposerPlusMenu(onBeforeOpen)
      seen.push(controller)
      return createElement('div', { 'data-tick': tick })
    }

    try {
      act(() => root.render(createElement(Harness, { tick: 1 })))
      act(() => root.render(createElement(Harness, { tick: 2 })))
      expect(seen).toHaveLength(2)
      expect(seen[1]).toBe(seen[0])
    } finally {
      act(() => root.unmount())
      container.remove()
    }
  })

  it('keeps useChatSurfaceNextIntents inlinePrediction reference stable under real React re-renders', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    const store = createComposerStore()
    const dockRef = { current: null }
    const applyEditorText = vi.fn()
    const sendMessage = vi.fn()
    const snapshot = {
      messages: [
        { role: 'user', content: 'hi', timestamp: 1 },
        { role: 'assistant', content: [{ type: 'text', text: 'hello' }], timestamp: 2 },
      ],
      messageOffset: 0,
      isStreaming: false,
      tools: [],
      pendingToolCalls: new Set<string>(),
      model: undefined,
      thinkingLevel: 'off',
    } as unknown as AgentSurfaceSnapshot
    useNextIntentsStore.getState().reset()
    useNextIntentsStore.getState().setSessionIntents(
      'sess-real-react',
      '1:2',
      [{ id: 'i1', label: '继续', prompt: '继续', kind: 'action', source: 'model' }],
      { text: '继续执行', source: 'model' },
    )
    const predictions: Array<InlineComposerPrediction | null> = []

    function Harness({ tick }: { tick: number }) {
      const result = useChatSurfaceNextIntents({
        sessionId: 'sess-real-react',
        snapshot,
        readOnly: false,
        isReplyWaiting: false,
        leaseObserver: false,
        turnSummaryVisible: false,
        composerStore: store,
        composerDockRef: dockRef,
        applyEditorText,
        sendMessage,
      })
      predictions.push(result.inlinePrediction)
      return createElement('div', { 'data-tick': tick })
    }

    try {
      act(() => root.render(createElement(Harness, { tick: 1 })))
      act(() => root.render(createElement(Harness, { tick: 2 })))
      expect(predictions).toHaveLength(2)
      expect(predictions[0]).toEqual({ signature: '1:2', text: '继续执行' })
      expect(predictions[1]).toBe(predictions[0])
    } finally {
      act(() => root.unmount())
      useNextIntentsStore.getState().reset()
      container.remove()
    }
  })
})
