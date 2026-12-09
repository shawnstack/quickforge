// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { MessageEditor } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'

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
})
