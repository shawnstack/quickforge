import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSlashInvocationChip } from '../../src/components/chat/slash-invocation-chip'
import {
  agentInvocation,
  collectByClass,
  createDocumentStub,
  createEnv,
  createFakeElement,
  installDocument,
  type FakeNode,
} from './helpers/slash-invocation-chip-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('slash invocation chip controller DOM resilience and layout', () => {
  beforeEach(() => {
    vi.stubGlobal('document', undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('update: rebuilds the overlay when it was removed externally', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)
    const first = h.overlay()
    expect(first).not.toBeNull()
    first?.remove()
    expect(h.overlay()).toBeNull()

    h.setText('/agent explore task two')
    h.chip.update('/agent explore task two')

    expect(h.chip.isActive()).toBe(true)
    expect(h.overlay()).not.toBeNull()
    expect(h.overlay() === first).toBe(false)
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(true)
    expect(h.ghostText()).toBe(' task two')
  })

  it('update: re-resolves the textarea when the editor internals were rebuilt', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)

    const oldTextarea = h.textarea
    oldTextarea.isConnected = false
    const replacement = createFakeElement('textarea')
    replacement.value = '/agent explore reborn'
    replacement.selectionStart = 20
    replacement.selectionEnd = 20
    h.editor.append(replacement)

    h.chip.update('/agent explore reborn')

    expect(h.chip.isActive()).toBe(true)
    expect(h.overlay()).not.toBeNull()
    expect(h.ghostText()).toBe(' reborn')
  })

  it('observes textarea and shell resize, recomputes overlay geometry, and cleans both observers', () => {
    const resizeCallbacks = new Map<FakeNode, () => void>()
    const cleanupByNode = new Map<FakeNode, ReturnType<typeof vi.fn>>()
    const observeResize = vi.fn((element: HTMLElement, callback: () => void) => {
      const node = element as unknown as FakeNode
      resizeCallbacks.set(node, callback)
      const cleanup = vi.fn(() => resizeCallbacks.delete(node))
      cleanupByNode.set(node, cleanup)
      return cleanup
    })
    const h = createEnv({ observeResize })
    vi.stubGlobal('document', h.documentStub)
    h.setGeometry({ shellLeft: 10, shellTop: 20, textareaLeft: 34, textareaTop: 72 })
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)

    expect(observeResize).toHaveBeenCalledTimes(2)
    expect(observeResize).toHaveBeenNthCalledWith(1, h.textarea, expect.any(Function))
    expect(observeResize).toHaveBeenNthCalledWith(2, h.shell, expect.any(Function))
    expect(h.overlay()?.style.top).toBe('52px')
    expect(h.overlay()?.style.left).toBe('24px')

    h.setGeometry({ textareaTop: 116 })
    resizeCallbacks.get(h.shell)?.()
    expect(h.overlay()?.style.top).toBe('96px')

    const firstTextareaCleanup = cleanupByNode.get(h.textarea)
    const firstShellCleanup = cleanupByNode.get(h.shell)
    h.chip.engage(agentInvocation)
    expect(firstTextareaCleanup).toHaveBeenCalledTimes(1)
    expect(firstShellCleanup).toHaveBeenCalledTimes(1)
    expect(observeResize).toHaveBeenCalledTimes(4)
    expect(resizeCallbacks.size).toBe(2)

    h.chip.cleanup()
    expect(cleanupByNode.get(h.textarea)).toHaveBeenCalledTimes(1)
    expect(cleanupByNode.get(h.shell)).toHaveBeenCalledTimes(1)
    expect(resizeCallbacks.size).toBe(0)
  })

  it('spacer width: measured as prefix width minus chip width, clamped at zero', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)
    const spacer = collectByClass(h.overlay()!, 'quickforge-slash-spacer')[0]

    expect(spacer.style.width).toBe('100px')

    const wide = createEnv({ measureElementWidth: vi.fn(() => 300) })
    vi.stubGlobal('document', wide.documentStub)
    wide.setText('/agent explore task')
    wide.chip.engage(agentInvocation)
    const wideSpacer = collectByClass(wide.overlay()!, 'quickforge-slash-spacer')[0]
    expect(wideSpacer.style.width).toBe('0px')
  })

  it('engage without a composer shell or textarea is a safe no-op', () => {
    const textarea = createFakeElement('textarea')
    const editor = createFakeElement('div')
    editor.className = 'qf-message-editor'
    editor.append(textarea)
    const panel = createFakeElement('div')
    panel.append(editor)

    const documentStub = createDocumentStub()
    vi.stubGlobal('document', documentStub)

    const chip = createSlashInvocationChip({ panel: panel as unknown as HTMLElement })
    chip.engage(agentInvocation)
    expect(chip.isActive()).toBe(false)
    expect(collectByClass(panel, 'quickforge-slash-overlay')).toHaveLength(0)
  })

  it('skips font and geometry layout measurements on steady typing and IME updates until resize occurs', () => {
    const resizeCallbacks = new Map<FakeNode, () => void>()
    const observeResize = vi.fn((element: HTMLElement, callback: () => void) => {
      const node = element as unknown as FakeNode
      resizeCallbacks.set(node, callback)
      return () => { resizeCallbacks.delete(node) }
    })
    const getFont = vi.fn(() => ({
      fontFamily: 'sans-serif',
      fontSize: '14px',
      fontWeight: '400',
      letterSpacing: '0px',
      lineHeight: '21px',
      tabSize: '8',
      paddingTop: '16px',
      paddingRight: '16px',
      paddingBottom: '8px',
      paddingLeft: '16px',
    }))
    const measure = vi.fn(() => 140)
    const measureElementWidth = vi.fn(() => 40)
    const h = createEnv({ observeResize, getFont, measure, measureElementWidth })
    vi.stubGlobal('document', h.documentStub)
    const shellRectSpy = vi.spyOn(h.shell, 'getBoundingClientRect')
    const textareaRectSpy = vi.spyOn(h.textarea, 'getBoundingClientRect')

    h.setText('/agent explore ')
    h.chip.engage(agentInvocation)
    expect(getFont).toHaveBeenCalledTimes(1)
    expect(measure).toHaveBeenCalledTimes(1)
    expect(measureElementWidth).toHaveBeenCalledTimes(1)
    expect(shellRectSpy).toHaveBeenCalledTimes(1)
    expect(textareaRectSpy).toHaveBeenCalledTimes(1)

    h.setText('/agent explore a')
    h.chip.update('/agent explore a')
    h.setText('/agent explore ab')
    h.chip.update('/agent explore ab')
    h.textarea.dispatchEvent({ type: 'compositionstart' })
    h.setText('/agent explore abcd')
    for (const handler of h.textarea.listeners.compositionupdate ?? []) handler({ data: 'cd' })

    expect(h.ghostText()).toBe(' ab')
    expect(getFont).toHaveBeenCalledTimes(1)
    expect(measure).toHaveBeenCalledTimes(1)
    expect(measureElementWidth).toHaveBeenCalledTimes(1)
    expect(shellRectSpy).toHaveBeenCalledTimes(1)
    expect(textareaRectSpy).toHaveBeenCalledTimes(1)

    h.setGeometry({ textareaTop: 96 })
    resizeCallbacks.get(h.textarea)?.()
    expect(getFont).toHaveBeenCalledTimes(2)
    expect(measure).toHaveBeenCalledTimes(2)
    expect(measureElementWidth).toHaveBeenCalledTimes(2)
    expect(shellRectSpy).toHaveBeenCalledTimes(2)
    expect(textareaRectSpy).toHaveBeenCalledTimes(2)
  })
})
