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
})
