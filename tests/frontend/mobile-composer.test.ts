// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMessageQueuePanelController } from '@/components/chat/panel-decoration/message-queue'
import { ComposerPlusPopover, ComposerPlusTrigger, useComposerPlusMenu } from '@/components/chat/surface/ComposerPlusMenu'
import { MessageEditor } from '@/components/chat/surface/MessageEditor'
import { createComposerStore } from '@/components/chat/surface/composer-store'
import { showAlert } from '@/components/ui/confirm-dialog'
import { t } from '@/lib/i18n'
import { MAX_QUEUED_MESSAGES } from '@/lib/message-queue'

vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))

describe('mobile composer queue controls', () => {
  let panel: HTMLDivElement
  let root: Root
  let controller: ReturnType<typeof createMessageQueuePanelController>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    panel = document.createElement('div')
    document.body.appendChild(panel)
    root = createRoot(panel)
  })

  afterEach(() => {
    act(() => {
      controller?.cleanup()
      root.unmount()
    })
    panel.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function setup({ mobile = true, enabled = true, readOnly = false, ask = false, streaming = true } = {}) {
    vi.stubGlobal('matchMedia', () => ({ matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const store = createComposerStore({ text: 'draft' })
    const submitAskText = vi.fn(() => false)
    const onComposerCleared = vi.fn()
    const isAskPending = vi.fn(() => ask)
    const isStreaming = vi.fn(() => streaming)
    const onSend = vi.fn()
    act(() => root.render(createElement(MessageEditor, { store, isStreaming: streaming, composerReadOnly: readOnly, onSend })))
    const editor = panel.querySelector<HTMLElement>('.qf-message-editor')!
    const textarea = editor.querySelector('textarea')!
    Object.defineProperties(editor, {
      value: { get: store.getText, set: store.setText },
      pastedFilePaths: { get: store.getPastedFilePaths },
      attachments: { get: store.getAttachments, set: store.setAttachments },
    })
    controller = createMessageQueuePanelController({
      panel, enabled, isStreaming, isAskPending, submitAskText, onComposerCleared,
      steeringEnabled: () => false, onChange: vi.fn(), resumeQueue: vi.fn(), submitJump: vi.fn(),
    })
    expect(action()).toBeNull()
    act(() => controller.update())
    const enter = () => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      act(() => { textarea.dispatchEvent(event) })
      return event
    }
    return { store, textarea, enter, submitAskText, isAskPending, isStreaming, onComposerCleared, onSend }
  }

  function action() {
    return panel.querySelector<HTMLButtonElement>('.quickforge-composer-queue-action')
  }

  it('leaves touch Enter to the textarea, then queues only on tap with pasted path metadata', () => {
    const { store, enter, onComposerCleared, onSend } = setup()
    const ranges = [{ start: 5, end: 10 }]
    act(() => store.setText('edit /a.ts', ranges))
    expect(enter().defaultPrevented).toBe(false)
    expect(controller.getState().items).toEqual([])
    expect(onSend).not.toHaveBeenCalled()
    expect(store.getText()).toBe('edit /a.ts')
    expect(action()?.textContent).toBe(t('composerQueue'))
    expect(panel.querySelector('.quickforge-stop-button')).not.toBeNull()
    act(() => action()!.click())
    expect(controller.getState().items).toMatchObject([{ text: 'edit /a.ts', details: { pastedFilePaths: ranges } }])
    expect(store.getText()).toBe('')
    expect(onComposerCleared).toHaveBeenCalledTimes(1)
    expect(action()).toBeNull()
    expect(panel.querySelector('.quickforge-stop-button')).not.toBeNull()
  })

  it('prioritizes pending questions, retaining the draft until the card accepts it', () => {
    const { enter, store, isAskPending, submitAskText, textarea, onComposerCleared } = setup()
    isAskPending.mockReturnValue(true)
    act(() => controller.update())
    expect(textarea.placeholder).toBe(t('askUserMobileComposerPlaceholder'))
    expect(action()?.textContent).toBe(t('composerFillAnswer'))
    expect(enter().defaultPrevented).toBe(false)
    expect(submitAskText).not.toHaveBeenCalled()
    act(() => action()!.click())
    expect(submitAskText).toHaveBeenCalledWith('draft')
    expect(store.getText()).toBe('draft')
    expect(onComposerCleared).not.toHaveBeenCalled()
    submitAskText.mockReturnValue(true)
    act(() => action()!.click())
    expect(controller.getState().items).toEqual([])
    expect(store.getText()).toBe('')
    expect(onComposerCleared).toHaveBeenCalledTimes(1)
  })

  it('offers only fill-answer while an idle question is pending and restores send when it closes', () => {
    const { enter, isAskPending, onSend, submitAskText } = setup({ ask: true, streaming: false })
    expect(enter().defaultPrevented).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
    expect(panel.querySelector('.quickforge-send-button')).toBeNull()
    act(() => action()!.click())
    expect(submitAskText).toHaveBeenCalledWith('draft')
    isAskPending.mockReturnValue(false)
    act(() => controller.update())
    expect(action()).toBeNull()
    expect(panel.querySelector('.quickforge-send-button')).not.toBeNull()
  })

  it.each([true, false])('preserves text and attachments when submission is unsupported (ask=%s)', async (ask) => {
    const { store, submitAskText, onComposerCleared } = setup({ ask })
    const attachments = [{ id: 'upload', type: 'document' as const, fileName: 'a.txt', mimeType: 'text/plain', size: 8 }]
    await act(async () => store.setAttachments(attachments))
    act(() => action()!.click())
    expect(showAlert).toHaveBeenCalledWith(t('queueAttachmentsUnsupported'))
    expect(submitAskText).not.toHaveBeenCalled()
    expect(controller.getState().items).toEqual([])
    expect(store.getText()).toBe('draft')
    expect(store.getAttachments()).toBe(attachments)
    expect(onComposerCleared).not.toHaveBeenCalled()
  })

  it('retains the full queue and the next unsent draft when capacity is exhausted', () => {
    const { store, onComposerCleared } = setup()
    const items = Array.from({ length: MAX_QUEUED_MESSAGES }, (_, i) => ({ id: String(i), text: `queued ${i}` }))
    act(() => controller.hydrate({ items, paused: false }))
    act(() => action()!.click())
    expect(controller.getState().items).toEqual(items)
    expect(store.getText()).toBe('draft')
    expect(onComposerCleared).not.toHaveBeenCalled()
  })

  it.each([{ enabled: false }, { readOnly: true }])('does not expose unavailable actions: %o', (options) => {
    setup(options)
    expect(action()).toBeNull()
  })

  it('rejects a late tap once streaming has ended and removes the action on cleanup', () => {
    const { store, isStreaming } = setup()
    isStreaming.mockReturnValue(false)
    act(() => action()!.click())
    expect(controller.getState().items).toEqual([])
    expect(store.getText()).toBe('draft')
    act(() => controller.cleanup())
    expect(action()).toBeNull()
  })

  it.each([true, false])('does not reinterpret a stale button tap when pending ask changes from %s', ask => {
    const { store, isAskPending, submitAskText } = setup({ ask })
    isAskPending.mockReturnValue(!ask)
    act(() => action()!.click())
    expect(submitAskText).not.toHaveBeenCalled()
    expect(controller.getState().items).toEqual([])
    expect(store.getText()).toBe('draft')
  })

  it('keeps desktop Enter capture and its original answer placeholder', () => {
    const { enter, submitAskText, isAskPending, textarea } = setup({ mobile: false, ask: true })
    expect(action()).toBeNull()
    expect(textarea.placeholder).toBe(t('askUserComposerPlaceholder'))
    expect(enter().defaultPrevented).toBe(true)
    expect(submitAskText).toHaveBeenCalledWith('draft')
    isAskPending.mockReturnValue(false)
    expect(enter().defaultPrevented).toBe(true)
    expect(controller.getState().items).toMatchObject([{ text: 'draft' }])
  })

  it('houses model selector, permissions, and full-access warning dot in the mobile + sheet', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    const onPickAttachment = vi.fn()
    const onOpenModelSelector = vi.fn()
    const onOpenAccessMenu = vi.fn()
    function Harness() {
      const plus = useComposerPlusMenu()
      return createElement(
        'div',
        null,
        createElement(ComposerPlusTrigger, { controller: plus, showAccessWarning: true }),
        createElement(ComposerPlusPopover, {
          controller: plus,
          attachmentsEnabled: true,
          pluginsEnabled: false,
          availablePluginRows: () => [],
          selectPluginCapability: vi.fn(),
          onPickAttachment,
          mobileModelLabel: 'Sonnet 4 · 高',
          onOpenModelSelector,
          showAccessControl: true,
          agentAccessMode: 'full-access',
          onOpenAccessMenu,
        }),
      )
    }
    act(() => root.render(createElement(Harness)))
    const trigger = panel.querySelector<HTMLButtonElement>('.quickforge-plus-inline')!
    expect(trigger.querySelector('.quickforge-plus-warn-dot')).not.toBeNull()

    // Mobile "+" trigger opens on click (not pointerdown) so lifting the finger cannot click-through onto the bottom permissions row.
    act(() => { trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()

    act(() => { trigger.click() })
    const modelRow = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.quickforge-mobile-plus-row'))[0]!
    expect(modelRow.textContent).toContain('Sonnet 4 · 高')
    act(() => modelRow.click())
    expect(onOpenModelSelector).toHaveBeenCalledTimes(1)

    act(() => { trigger.click() })
    const accessRow = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.quickforge-mobile-plus-row'))[1]!
    expect(accessRow.textContent).toContain(t('agentAccessFullLabel'))
    act(() => accessRow.click())
    expect(onOpenAccessMenu).toHaveBeenCalledTimes(1)
  })
})
