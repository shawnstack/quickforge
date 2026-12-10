import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  catalog,
  createEnv,
  createFakeElement,
  deferred,
  documentPointerdown,
  flush,
  getDocumentPointerdownListeners,
  stubCommandSuggestionsDocument,
} from './helpers/command-suggestions-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('command suggestions menu interactions and dismissal', () => {
  beforeEach(() => {
    stubCommandSuggestionsDocument()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('inserts the full usage text with a trailing space on row click', async () => {
    const pending = deferred()
    const { instance, setText, optionRows, restoreDraftIntoComposer } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const skillRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'skill-creator')
    skillRow!.onpointerdown?.({ preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() })

    expect(restoreDraftIntoComposer).toHaveBeenCalledTimes(1)
    expect(restoreDraftIntoComposer.mock.calls[0][0]).toEqual({
      text: '/skill skill-creator ',
      attachments: [],
      contextReferences: [],
      selectedCapabilities: [],
    })
  })

  it('inserts /commit with a trailing space for an optional message', async () => {
    const pending = deferred()
    const { instance, setText, optionRows, restoreDraftIntoComposer } = createEnv(() => pending.promise)

    setText('/commit')
    instance.update('/commit')
    pending.resolve(catalog)
    await flush()

    const commitRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'commit')
    expect(commitRow).toBeDefined()
    commitRow!.onpointerdown?.({ preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() })

    expect(restoreDraftIntoComposer).toHaveBeenCalledWith({
      text: '/commit ',
      attachments: [],
      contextReferences: [],
      selectedCapabilities: [],
    })
  })

  it('supports arrow navigation, Tab completion, Escape close, and Enter passthrough', async () => {
    const pending = deferred()
    const { instance, setText, optionRows, menu, keydown, restoreDraftIntoComposer } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const rows = optionRows()
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
    expect(rows[1].getAttribute('aria-selected')).toBeNull()

    const down = keydown('ArrowDown')
    expect(down.preventDefault).toHaveBeenCalledTimes(1)
    expect(rows[0].getAttribute('aria-selected')).toBeNull()
    expect(rows[1].getAttribute('aria-selected')).toBe('true')

    keydown('ArrowUp')
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
    expect(rows[1].getAttribute('aria-selected')).toBeNull()

    const tab = keydown('Tab')
    expect(tab.preventDefault).toHaveBeenCalledTimes(1)
    expect(tab.stopPropagation).toHaveBeenCalledTimes(1)
    expect(restoreDraftIntoComposer).toHaveBeenCalledTimes(1)
    expect(restoreDraftIntoComposer.mock.calls[0][0]).toMatchObject({ text: '/init ' })

    setText('/')
    instance.update('/')
    expect(menu()).not.toBeNull()
    const escape = keydown('Escape')
    expect(escape.preventDefault).not.toHaveBeenCalled()
    expect(menu()).toBeNull()

    setText('/')
    instance.update('/')
    const enter = keydown('Enter')
    expect(enter.preventDefault).not.toHaveBeenCalled()
    expect(menu()).not.toBeNull()
  })

  it('dismisses the menu on any pointerdown outside it, including the composer', async () => {
    const pending = deferred()
    const { instance, setText, menu, panel, textarea, heads } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()
    expect(menu()).not.toBeNull()

    documentPointerdown(heads()[0])
    expect(menu()).not.toBeNull()

    documentPointerdown(textarea)
    expect(menu()).toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(0)

    instance.update()
    expect(menu()).toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(0)

    setText('/pl')
    instance.update('/pl')
    expect(menu()).not.toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(1)

    const outside = createFakeElement('div')
    panel.append(outside)
    documentPointerdown(outside)
    expect(menu()).toBeNull()
  })

  it('suppresses no-argument refreshes after Escape and public remove until explicit input', async () => {
    const pending = deferred()
    const { instance, setText, menu, keydown } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()
    expect(menu()).not.toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(1)

    keydown('Escape')
    expect(menu()).toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(0)
    instance.update()
    expect(menu()).toBeNull()

    instance.update('/')
    expect(menu()).not.toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(1)

    instance.remove()
    expect(menu()).toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(0)
    instance.update()
    expect(menu()).toBeNull()

    setText('/co')
    instance.update('/co')
    expect(menu()).not.toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(1)
  })

  it('keeps one document listener across rerenders and cleans it up with the controller', async () => {
    const pending = deferred()
    const { instance, setText, menu } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    expect(getDocumentPointerdownListeners().length).toBe(1)

    setText('/p')
    instance.update('/p')
    setText('/pl')
    instance.update('/pl')
    expect(menu()).not.toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(1)

    pending.resolve(catalog)
    await flush()
    expect(getDocumentPointerdownListeners().length).toBe(1)

    instance.cleanupTextareaHandler()
    expect(menu()).toBeNull()
    expect(getDocumentPointerdownListeners().length).toBe(0)
  })
})
