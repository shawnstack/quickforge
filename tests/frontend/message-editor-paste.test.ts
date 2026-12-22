// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageEditor } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'

function pastePaths(textarea: HTMLTextAreaElement, ...paths: string[]) {
  const items = paths.map(path => {
    const file = new File([''], path.split(/[\\/]/).at(-1)!)
    Object.assign(file, { path })
    return { kind: 'file', type: file.type, getAsFile: () => file }
  })
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { items } })
  act(() => { textarea.dispatchEvent(event) })
  expect(event.defaultPrevented).toBe(true)
}

function typeAtCaret(textarea: HTMLTextAreaElement, text: string) {
  act(() => {
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end')
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
  })
}

describe('MessageEditor file paste', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.body.classList.add('quickforge-desktop-app')
    Object.defineProperty(window, 'QuickForgeDesktopFiles', {
      configurable: true,
      value: { getPathForFile: (file: File & { path: string }) => file.path },
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.classList.remove('quickforge-desktop-app')
    delete (window as Window & { QuickForgeDesktopFiles?: unknown }).QuickForgeDesktopFiles
    vi.unstubAllGlobals()
  })

  it('replaces a selection, types after the quoted batch and removes only the selected occurrence', () => {
    const first = 'C:\\My Folder\\readme.md'
    const second = '/tmp/readme.md'
    const store = createComposerStore({ text: 'before SELECT after ' + second })
    const onInput = vi.fn(), onSend = vi.fn(), loadAttachmentFile = vi.fn()
    act(() => root.render(createElement(MessageEditor, { store, onInput, onSend, loadAttachmentFile })))
    const textarea = container.querySelector('textarea')!
    textarea.setSelectionRange(7, 13)
    pastePaths(textarea, first, second)
    const chips = [...container.querySelectorAll<HTMLElement>('.quickforge-context-chip')]
    expect(chips.map(chip => chip.title)).toEqual([first, second])
    expect(chips.map(chip => chip.textContent)).toEqual(['readme.md×', 'readme.md×'])
    expect(textarea.value).toBe('before  after ' + second)
    expect(textarea.selectionStart).toBe(7)
    typeAtCaret(textarea, '!')
    expect(store.getText()).toBe(`before "${first}" ${second}! after ${second}`)
    expect(onInput).toHaveBeenLastCalledWith(store.getText())
    const remove = chips[1].querySelector('button')!
    expect(remove.getAttribute('aria-label')).toContain(second)
    act(() => remove.click())
    const result = `before "${first}"! after ${second}`
    expect(store.getText()).toBe(result)
    expect(store.getPastedFilePaths().map(({start, end}) => result.slice(start, end))).toEqual([`"${first}"`])
    expect(onInput).toHaveBeenLastCalledWith(result)
    act(() => { textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(onSend).toHaveBeenCalledWith(result, [])
    expect(loadAttachmentFile).not.toHaveBeenCalled()
  })

  it('separates successive file pastes even with an empty visible textarea', () => {
    const store = createComposerStore()
    act(() => root.render(createElement(MessageEditor, { store })))
    const textarea = container.querySelector('textarea')!
    pastePaths(textarea, '/a.txt')
    pastePaths(textarea, '/b.txt')
    expect(store.getText()).toBe('/a.txt /b.txt')
    expect(textarea.value).toBe('')
  })

  it('discards chip metadata across a clear and restore, even in one render', () => {
    const store = createComposerStore()
    act(() => root.render(createElement(MessageEditor, { store })))
    const textarea = container.querySelector('textarea')!
    const path = '/work/a.txt'
    pastePaths(textarea, path)
    expect(textarea.value).toBe('')
    act(() => { store.setText(''); store.setText(path) })
    expect(container.querySelector('.quickforge-context-chip')).toBeNull()
    expect(textarea.value).toBe(path)
    typeAtCaret(textarea, '!')
    expect(store.getText()).toBe(path + '!')
  })

  it('removes file input accept restriction in local desktop sessions and keeps it when disabled', () => {
    const store = createComposerStore()
    act(() => root.render(createElement(MessageEditor, { store })))
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input.getAttribute('accept')).toBeNull()

    act(() => root.render(createElement(MessageEditor, { store, allowDesktopFilePaths: false })))
    expect(input.getAttribute('accept')).toContain('image/*')
    expect(input.getAttribute('accept')).toContain('.py')
  })

  it('routes non-image file picks and drops to zero-copy path chips regardless of type or size while keeping images multimodal', async () => {
    const store = createComposerStore()
    const loadAttachmentFile = vi.fn(async (file: File) => ({
      id: `img-${file.name}`,
      type: 'image' as const,
      fileName: file.name,
      mimeType: file.type || 'image/png',
      size: file.size,
      content: 'AQID',
    }))
    act(() => root.render(createElement(MessageEditor, { store, loadAttachmentFile })))
    const editor = container.querySelector<HTMLElement>('.qf-message-editor')!

    const png = new File(['png'], 'shot.png', { type: 'image/png' })
    Object.assign(png, { path: 'D:\\shots\\shot.png' })
    const hugeZip = new File(['z'], 'backup.zip', { type: 'application/zip' })
    Object.defineProperty(hugeZip, 'size', { value: 500 * 1024 * 1024 })
    Object.assign(hugeZip, { path: 'D:\\archives\\my backup.zip' })
    const py = new File(['print(1)'], 'tool.py', { type: '' })
    Object.assign(py, { path: 'D:\\scripts\\tool.py' })

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [png, hugeZip, py] } })
    await act(async () => { editor.dispatchEvent(dropEvent) })

    expect(store.getText()).toBe('"D:\\archives\\my backup.zip" D:\\scripts\\tool.py')
    expect(store.getAttachments().map((item) => item.fileName)).toEqual(['shot.png'])
    expect(loadAttachmentFile).toHaveBeenCalledExactlyOnceWith(png)

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    const pickPng = new File(['png2'], 'pick.png', { type: 'image/png' })
    Object.assign(pickPng, { path: 'D:\\shots\\pick.png' })
    const pickSql = new File(['SELECT 1'], 'query.sql', { type: '' })
    Object.assign(pickSql, { path: 'D:\\sql\\query.sql' })
    Object.defineProperty(input, 'files', { configurable: true, value: [pickPng, pickSql] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })

    expect(store.getText()).toContain('D:\\sql\\query.sql')
    expect(store.getAttachments().map((item) => item.fileName)).toEqual(['shot.png', 'pick.png'])
    expect(loadAttachmentFile).toHaveBeenCalledTimes(2)
  })

  it('keeps copied raster image files on the multimodal attachment channel on desktop paste', async () => {
    const store = createComposerStore()
    const loadAttachmentFile = vi.fn(async (file: File) => ({
      id: `img-${file.name}`,
      type: 'image' as const,
      fileName: file.name,
      mimeType: file.type || 'image/png',
      size: file.size,
      content: 'AQID',
    }))
    act(() => root.render(createElement(MessageEditor, { store, loadAttachmentFile })))
    const textarea = container.querySelector('textarea')!

    const png = new File(['png'], 'capture.png', { type: 'image/png' })
    Object.assign(png, { path: 'C:\\Pictures\\capture.png' })
    const script = new File(['x=1'], 'run.py', { type: '' })
    Object.assign(script, { path: 'C:\\Work\\run.py' })

    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          { kind: 'file', type: png.type, getAsFile: () => png },
          { kind: 'file', type: script.type, getAsFile: () => script },
        ],
      },
    })
    await act(async () => { textarea.dispatchEvent(event) })

    expect(event.defaultPrevented).toBe(true)
    expect(store.getText()).toBe('C:\\Work\\run.py')
    expect(store.getAttachments().map((item) => item.fileName)).toEqual(['capture.png'])
    expect(loadAttachmentFile).toHaveBeenCalledExactlyOnceWith(png)
  })

  it('does not insert local desktop paths when allowDesktopFilePaths is false (e.g. remote SSH or share)', async () => {
    const store = createComposerStore()
    const loadAttachmentFile = vi.fn(async (file: File) => ({
      id: `doc-${file.name}`,
      type: 'document' as const,
      fileName: file.name,
      mimeType: 'text/plain',
      size: file.size,
      content: 'eD0x',
      extractedText: 'x=1',
    }))
    act(() => root.render(createElement(MessageEditor, { store, allowDesktopFilePaths: false, loadAttachmentFile })))
    const editor = container.querySelector<HTMLElement>('.qf-message-editor')!

    const script = new File(['x=1'], 'run.py', { type: 'text/plain' })
    Object.assign(script, { path: 'C:\\Work\\run.py' })
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [script] } })
    await act(async () => { editor.dispatchEvent(dropEvent) })

    expect(store.getText()).toBe('')
    expect(store.getAttachments().map((item) => item.fileName)).toEqual(['run.py'])
    expect(loadAttachmentFile).toHaveBeenCalledExactlyOnceWith(script)
  })

  it('routes file picker selections to zero-copy path chips for non-images while uploading raster images', async () => {
    const store = createComposerStore()
    const loadAttachmentFile = vi.fn(async (file: File) => ({
      id: `img-${file.name}`,
      type: 'image' as const,
      fileName: file.name,
      mimeType: file.type || 'image/png',
      size: file.size,
      content: 'AQID',
    }))
    act(() => root.render(createElement(MessageEditor, { store, loadAttachmentFile })))
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    const png = new File(['png'], 'diagram.png', { type: 'image/png' })
    Object.assign(png, { path: 'D:\\pics\\diagram.png' })
    const db = new File(['sqlite'], 'prod.sqlite', { type: '' })
    Object.assign(db, { path: 'D:\\data\\prod.sqlite' })

    Object.defineProperty(input, 'files', { configurable: true, value: [png, db] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })

    expect(store.getText()).toBe('D:\\data\\prod.sqlite')
    expect(store.getPastedFilePaths()).toEqual([{ start: 0, end: 'D:\\data\\prod.sqlite'.length }])
    expect(store.getAttachments().map((item) => item.fileName)).toEqual(['diagram.png'])
    expect(loadAttachmentFile).toHaveBeenCalledExactlyOnceWith(png)
  })

  it('enforces maxPathReferences without silently truncating the batch', async () => {
    const store = createComposerStore()
    act(() => root.render(createElement(MessageEditor, { store, maxPathReferences: 2 })))
    const textarea = container.querySelector('textarea')!
    pastePaths(textarea, '/a.py', '/b.py')
    expect(store.getText()).toBe('/a.py /b.py')

    pastePaths(textarea, '/c.py')
    expect(store.getText()).toBe('/a.py /b.py')
    expect(store.getPastedFilePaths()).toHaveLength(2)
  })
})
