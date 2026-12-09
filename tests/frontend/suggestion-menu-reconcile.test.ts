// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

import { createCommandSuggestions } from '../../src/components/chat/command-suggestions'
import type { MessageEditorElement } from '../../src/components/chat/chat-utils'

describe('slash menu render reconciliation', () => {
  let panel: HTMLElement
  let editor: MessageEditorElement
  let textarea: HTMLTextAreaElement

  beforeEach(() => {
    document.body.innerHTML = ''
    panel = document.createElement('div')
    panel.className = 'qf-chat-panel'
    editor = document.createElement('div') as MessageEditorElement
    editor.className = 'qf-message-editor'
    textarea = document.createElement('textarea')
    editor.append(textarea)
    panel.append(editor)
    document.body.append(panel)
    editor.value = ''
  })

  function makeController() {
    return createCommandSuggestions({
      panel,
      getCustomCommands: () => [],
      getComposerDrafts: () => new Map(),
      sessionId: 's1',
      setComposerDrafts: () => {},
      restoreDraftIntoComposer: () => {},
      // Never resolves: keeps the catalog in `loading` so the entry list is
      // stable and the assertions below isolate the signature logic.
      loadSlashCatalog: () => new Promise(() => {}),
    })
  }

  const menu = () => panel.querySelector<HTMLElement>('.quickforge-command-suggestions')
  const rows = () => Array.from(panel.querySelectorAll<HTMLElement>('.quickforge-command-suggestion-item'))

  it('keeps the same row nodes when the signature is unchanged', () => {
    const controller = makeController()
    controller.update('/')
    const first = rows()
    expect(first.length).toBeGreaterThan(0)

    controller.update('/')
    expect(rows()).toEqual(first)
    expect(menu()!.contains(first[0])).toBe(true)

    controller.remove()
  })

  it('re-renders when the query changes', () => {
    const controller = makeController()
    controller.update('/')
    const before = rows()

    controller.update('/comp')

    const after = rows()
    expect(after).not.toEqual(before)
    const bold = after
      .flatMap((row) => Array.from(row.querySelectorAll('b')))
      .map((node) => node.textContent)
    expect(bold).toContain('comp')

    controller.remove()
  })

  it('renders fresh nodes when the menu reopens after being closed', () => {
    const controller = makeController()
    controller.update('/')
    const firstRow = rows()[0]
    expect(firstRow).toBeDefined()
    expect(firstRow.isConnected).toBe(true)

    controller.remove()
    expect(menu()).toBeNull()
    expect(firstRow.isConnected).toBe(false)

    controller.update('/')
    const reopened = rows()
    expect(menu()).not.toBeNull()
    expect(reopened[0]).not.toBe(firstRow)
    expect(reopened[0].isConnected).toBe(true)

    controller.remove()
  })
})
