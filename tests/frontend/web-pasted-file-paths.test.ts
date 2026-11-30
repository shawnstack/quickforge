// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageEditor, type MessageEditorProps } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'

const file = (name: string, type = 'text/plain') => new File(['data'], name, { type })
const png = file('image.png', 'image/png')
const reply = (paths: unknown) => ({ ok: true, json: async () => ({ paths }) })

describe('local Windows web file paste', () => {
  let root: Root
  let host: HTMLDivElement
  let textarea: HTMLTextAreaElement
  const fetchPaths = vi.fn()
  const load = vi.fn()
  const store = createComposerStore()

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
    vi.stubGlobal('fetch', fetchPaths.mockReset())
    load.mockReset().mockResolvedValue({ id: 'screenshot', fileName: png.name, size: png.size })
    store.setText('abc')
    store.setAttachments([])
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    history.replaceState(null, '', '/')
    sessionStorage.clear()
    document.body.classList.remove('quickforge-desktop-app')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  function render(props?: Partial<MessageEditorProps>) {
    act(() => root.render(createElement(MessageEditor, { store, allowWebPathPaste: true, loadAttachmentFile: load, ...props })))
    textarea = host.querySelector('textarea')!
    textarea.setSelectionRange(1, 2)
  }
  function paste(...files: File[]) {
    const items = files.map(f => ({ kind: 'file', type: f.type, getAsFile: () => f }))
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { items: files.length ? items : [{ kind: 'string', type: 'text/plain' }] } })
    act(() => { textarea.dispatchEvent(event) })
    items.length = 0 // protected clipboard data store after dispatch
    return event
  }
  it('requests only names and replaces the selection with the complete, quoted batch', async () => {
    render()
    fetchPaths.mockResolvedValue(reply(['C:\\some file.md', 'C:\\image.png']))
    expect(paste(file('some file.md'), png).defaultPrevented).toBe(true)
    expect(fetchPaths).toHaveBeenCalledWith('/api/system/pasted-file-paths', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-quickforge-action': 'paste-file-paths' },
      body: JSON.stringify({ names: ['some file.md', 'image.png'] }),
    })
    await act(async () => {})
    expect(store.getText()).toBe('a"C:\\some file.md" C:\\image.pngc')
    expect(textarea.value).toBe('ac')
    expect(textarea.selectionStart).toBe(1)
    expect(textarea.selectionEnd).toBe(1)
    expect([...host.querySelectorAll('.quickforge-context-chip-label')].map(node => node.textContent)).toEqual(['some file.md', 'image.png'])
    expect(load).not.toHaveBeenCalled()
  })
  it.each([[], ['C:\\image.png'], ['C:\\image.png', 'C:\\other.txt'], [null, 'C:\\doc.txt']])(
    'falls back to the snapshotted screenshot for an empty or invalid batch (%j)', async (...paths) => {
      render()
      fetchPaths.mockResolvedValue(reply(paths))
      paste(png, file('doc.txt'))
      await act(async () => {})
      expect(load).toHaveBeenCalledExactlyOnceWith(png)
      expect(store.getAttachments()).toHaveLength(1)
      expect(store.getText()).toBe('abc')
    },
  )
  it('ignores an older result after the newer paste resolves first, even if the draft did not change', async () => {
    render()
    let resolveFirst!: (value: unknown) => void
    fetchPaths.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve })).mockResolvedValueOnce(reply([]))
    paste(png)
    paste(file('unresolved.txt'))
    await act(async () => {})
    await act(async () => resolveFirst(reply([])))
    expect(fetchPaths).toHaveBeenCalledTimes(2)
    expect(load).not.toHaveBeenCalled()
    expect(store.getAttachments()).toEqual([])
  })
  it('does not attach a screenshot if the draft changes while the fallback loader is running', async () => {
    render()
    let finish!: (attachment: unknown) => void
    fetchPaths.mockRejectedValue(new Error('offline'))
    load.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    paste(png)
    await act(async () => {})
    expect(load).toHaveBeenCalledExactlyOnceWith(png)
    act(() => store.setText('new draft'))
    await act(async () => finish({ id: 'old', size: 1 }))
    expect(store.getAttachments()).toEqual([])
  })
  it.each(['edit', 'selection', 'unmount', 'plain paste'])('discards results after %s', async change => {
    render()
    fetchPaths.mockResolvedValue(reply(['C:\\image.png']))
    paste(png)
    act(() => {
      if (change === 'edit') { store.setText('new'); store.setText('abc') }
      if (change === 'selection') textarea.setSelectionRange(0, 0)
      if (change === 'unmount') root.render(null)
      if (change === 'plain paste') expect(paste().defaultPrevented).toBe(false)
    })
    await act(async () => {})
    expect(store.getText()).toBe('abc')
    expect(load).not.toHaveBeenCalled()
  })
  it.each(['desktop', 'remote', 'mac', 'share', 'mobile', 'disabled', 'readOnly', 'side chat'])('does not query server in %s', mode => {
    if (mode === 'desktop') document.body.classList.add('quickforge-desktop-app') // no usable native bridge
    if (mode === 'remote') vi.stubGlobal('location', new URL('http://192.168.1.3/'))
    if (mode === 'mac') vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    if (mode === 'share') history.replaceState(null, '', '/share/example')
    if (mode === 'mobile') history.replaceState(null, '', '/?quickforgeMobile=1')
    render({ allowWebPathPaste: mode !== 'disabled', composerReadOnly: mode === 'readOnly', composerControlsDisabled: mode === 'side chat' })
    expect(paste(file('doc.txt')).defaultPrevented).toBe(false)
    expect(fetchPaths).not.toHaveBeenCalled()
  })
})
