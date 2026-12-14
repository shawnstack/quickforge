import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindEditorCallbacks, decorateComposerTextAttachmentTile } from '../../src/components/chat/panel-decoration/editor-bindings'
import type { MessageEditorElement } from '../../src/components/chat/chat-utils'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'

beforeEach(() => {
  applyAppLanguageFromSnapshot('en')
})

afterEach(() => {
  applyAppLanguageFromSnapshot('en')
  vi.unstubAllGlobals()
})

function bind(onBeforeSend: (input: string) => void, attachmentsEnabled = true) {
  const baseOnSend = vi.fn()
  const editor = {
    onSend: baseOnSend,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MessageEditorElement
  bindEditorCallbacks({
    editor,
    onInput: vi.fn(),
    onFilesChange: vi.fn(),
    removeCommandSuggestions: vi.fn(),
    updateCommandSuggestions: vi.fn(),
    removeCapabilitySuggestions: vi.fn(),
    updateCapabilitySuggestions: vi.fn(),
    attachmentsEnabled,
    onBeforeSend,
  })
  return { editor, baseOnSend }
}

describe('editor bindings', () => {
  it('runs onBeforeSend for attachment-only sends when enabled', () => {
    const onBeforeSend = vi.fn()
    const { editor, baseOnSend } = bind(onBeforeSend)

    editor.onSend?.('', [{}])

    expect(onBeforeSend).toHaveBeenCalledWith('')
    expect(baseOnSend).toHaveBeenCalledWith('', [{}])
  })

  it('blocks attachment sends when capabilities disable attachments', () => {
    const onBeforeSend = vi.fn()
    const { editor, baseOnSend } = bind(onBeforeSend, false)

    editor.onSend?.('caption', [{}])
    editor.onSend?.('', [{}])

    expect(onBeforeSend).not.toHaveBeenCalled()
    expect(baseOnSend).not.toHaveBeenCalled()
  })
})

type FakeTileClickEvent = { target: Element | null; stopPropagation: () => void }

class FakeTile {
  dataset: Record<string, string> = {}
  attributes = new Map<string, string>()
  listeners: string[] = []
  handlers: Array<(event: FakeTileClickEvent) => void> = []

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }

  addEventListener(type: string, handler: (event: FakeTileClickEvent) => void) {
    this.listeners.push(type)
    this.handlers.push(handler)
  }
}

function stubTimers() {
  const frames: Array<() => void> = []
  const timeouts: Array<{ handler: () => void; delay: number }> = []
  const windowStub = {
    requestAnimationFrame: (handler: () => void) => { frames.push(handler); return frames.length },
    cancelAnimationFrame: vi.fn(),
    setTimeout: (handler: () => void, delay: number) => { timeouts.push({ handler, delay }); return timeouts.length },
    clearTimeout: vi.fn(),
  }
  vi.stubGlobal('window', windowStub)
  return { frames, timeouts, windowStub }
}

describe('composer text attachment tile decoration', () => {
  function editorWith(tile: FakeTile, isCommitted: () => boolean) {
    return {
      querySelector: (selector: string) => (
        selector === '.qf-attachment-tile:last-of-type' && isCommitted() ? tile : null
      ),
    } as unknown as MessageEditorElement
  }

  it('targets the React tile host and retries until the async commit lands', () => {
    const tile = new FakeTile()
    let committed = false
    const { frames, timeouts, windowStub } = stubTimers()
    const onOpenLocalFilePath = vi.fn()

    decorateComposerTextAttachmentTile(
      editorWith(tile, () => committed),
      '/tmp/pasted.txt',
      onOpenLocalFilePath,
    )

    expect(tile.attributes.size).toBe(0)
    expect(tile.listeners).toEqual([])
    expect(frames).toHaveLength(1)
    expect(timeouts.map((entry) => entry.delay)).toEqual([0, 50, 150, 300, 600])

    committed = true
    frames[0]()

    expect(tile.attributes.get('title')).toBe(`${t('openAttachmentInFileManager')}：/tmp/pasted.txt`)
    expect(tile.dataset.quickforgeTextAttachmentPath).toBe('/tmp/pasted.txt')
    expect(tile.dataset.quickforgeTextAttachmentBound).toBe('1')
    expect(tile.listeners).toEqual(['click'])
    expect(windowStub.clearTimeout).toHaveBeenCalledTimes(5)
    expect(windowStub.cancelAnimationFrame).toHaveBeenCalledTimes(1)
    timeouts.forEach((entry) => entry.handler())
    expect(tile.listeners).toEqual(['click'])
  })

  it('re-decorating the same tile stays idempotent (one listener, fresh path)', () => {
    const tile = new FakeTile()
    const { frames, timeouts, windowStub } = stubTimers()
    const editor = editorWith(tile, () => true)

    decorateComposerTextAttachmentTile(editor, '/tmp/first.txt')
    decorateComposerTextAttachmentTile(editor, '/tmp/second.txt')

    expect(tile.listeners).toEqual(['click'])
    expect(tile.dataset.quickforgeTextAttachmentPath).toBe('/tmp/second.txt')
    expect(timeouts).toHaveLength(0)
    expect(frames).toHaveLength(0)
    expect(windowStub.cancelAnimationFrame).not.toHaveBeenCalled()
  })

  it('leaves clicks on the remove button alone so the attachment can be deleted', () => {
    const tile = new FakeTile()
    stubTimers()
    const onOpenLocalFilePath = vi.fn()
    decorateComposerTextAttachmentTile(editorWith(tile, () => true), '/tmp/pasted.txt', onOpenLocalFilePath)

    const [handler] = tile.handlers
    const removeTarget = {
      closest: (selector: string) => (selector === '.qf-attachment-tile-remove' ? {} : null),
    } as unknown as Element
    const stopOnRemove = vi.fn()
    handler({ target: removeTarget, stopPropagation: stopOnRemove })

    expect(stopOnRemove).not.toHaveBeenCalled()
    expect(onOpenLocalFilePath).not.toHaveBeenCalled()

    const previewTarget = { closest: () => null } as unknown as Element
    const stopOnPreview = vi.fn()
    handler({ target: previewTarget, stopPropagation: stopOnPreview })

    expect(stopOnPreview).toHaveBeenCalled()
    expect(onOpenLocalFilePath).toHaveBeenCalledWith('/tmp/pasted.txt')
  })
})

describe('composer large-paste text attachment fallback', () => {
  const LARGE_PASTE = 'pasted line\n'.repeat(300)

  function bindLargePaste(sessionId?: string) {
    const handlers: Array<{ type: string; handler: (event: ClipboardEvent) => void }> = []
    const requestUpdate = vi.fn()
    const editor = {
      value: 'existing draft',
      attachments: [],
      requestUpdate,
      addEventListener: (type: string, handler: (event: ClipboardEvent) => void) => { handlers.push({ type, handler }) },
      removeEventListener: vi.fn(),
    } as unknown as MessageEditorElement
    bindEditorCallbacks({
      editor,
      onInput: vi.fn(),
      onFilesChange: vi.fn(),
      removeCommandSuggestions: vi.fn(),
      updateCommandSuggestions: vi.fn(),
      removeCapabilitySuggestions: vi.fn(),
      updateCapabilitySuggestions: vi.fn(),
      sessionId,
    })
    return { editor, requestUpdate, handler: handlers.find((entry) => entry.type === 'paste')?.handler }
  }

  function paste(handler: ((event: ClipboardEvent) => void) | undefined, text: string, draft = 'existing draft') {
    handler?.({
      clipboardData: { getData: () => text },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      target: { value: draft },
    } as unknown as ClipboardEvent)
  }

  it('restores draft and pasted text with a real paragraph break when the upload fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })))
    const { editor, requestUpdate, handler } = bindLargePaste('session-1')

    paste(handler, LARGE_PASTE)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(editor.value).toBe(`existing draft\n\n${LARGE_PASTE}`)
    expect(editor.value).not.toContain('\\n')
    expect(requestUpdate).toHaveBeenCalled()
  })

  it('inserts the pasted text without a separator when the composer is empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })))
    const { editor, handler } = bindLargePaste('session-1')

    editor.value = ''
    paste(handler, LARGE_PASTE, '')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(editor.value).toBe(LARGE_PASTE)
    expect(editor.value).not.toContain('\\n')
  })

  it('installs no large-paste handler without a session id', () => {
    const { handler } = bindLargePaste(undefined)
    expect(handler).toBeUndefined()
  })

  it('skips large-paste upload for pending- sessions and preserves live edits on failed upload', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchMock)

    const pending = bindLargePaste('pending-abc')
    paste(pending.handler, LARGE_PASTE)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchMock).not.toHaveBeenCalled()

    let resolveFetch!: (value: unknown) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { resolveFetch = resolve })))
    const live = bindLargePaste('session-live')
    paste(live.handler, LARGE_PASTE)
    live.editor.value = 'existing draft plus new typing'
    resolveFetch({ ok: false, status: 500 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(live.editor.value).toBe(`existing draft plus new typing\n\n${LARGE_PASTE}`)
  })

  it('targets the newly committed attachment tile by data-attachment-id instead of hijacking an older tile', () => {
    const oldTile = new FakeTile()
    oldTile.dataset.attachmentId = 'old-image'
    const newTile = new FakeTile()
    newTile.dataset.attachmentId = 'text-new'
    let newCommitted = false
    const { frames } = stubTimers()
    const editor = {
      querySelectorAll: (selector: string) => (
        selector === '.qf-attachment-tile' ? (newCommitted ? [oldTile, newTile] : [oldTile]) : []
      ),
      querySelector: () => oldTile,
    } as unknown as MessageEditorElement

    decorateComposerTextAttachmentTile(editor, '/tmp/new.txt', vi.fn(), 'text-new')
    expect(oldTile.dataset.quickforgeTextAttachmentPath).toBeUndefined()
    expect(newTile.dataset.quickforgeTextAttachmentPath).toBeUndefined()

    newCommitted = true
    frames[0]()
    expect(oldTile.dataset.quickforgeTextAttachmentPath).toBeUndefined()
    expect(newTile.dataset.quickforgeTextAttachmentPath).toBe('/tmp/new.txt')
  })

  it('blocks dragover as well as drop when attachments are disabled so dragging overlay never sticks', () => {
    const handlers: Array<{ type: string; handler: (event: Event) => void }> = []
    const editor = {
      onSend: vi.fn(),
      addEventListener: (type: string, handler: (event: Event) => void) => { handlers.push({ type, handler }) },
      removeEventListener: vi.fn(),
    } as unknown as MessageEditorElement
    bindEditorCallbacks({
      editor,
      onInput: vi.fn(),
      onFilesChange: vi.fn(),
      removeCommandSuggestions: vi.fn(),
      updateCommandSuggestions: vi.fn(),
      removeCapabilitySuggestions: vi.fn(),
      updateCapabilitySuggestions: vi.fn(),
      attachmentsEnabled: false,
    })

    const dragOver = handlers.find((entry) => entry.type === 'dragover')?.handler
    expect(dragOver).toBeDefined()
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    const dataTransfer = { dropEffect: 'copy' }
    dragOver?.({ preventDefault, stopPropagation, dataTransfer } as unknown as Event)
    expect(preventDefault).toHaveBeenCalled()
    expect(stopPropagation).toHaveBeenCalled()
    expect(dataTransfer.dropEffect).toBe('none')
  })
})
