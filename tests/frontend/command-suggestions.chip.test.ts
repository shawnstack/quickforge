import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  catalog,
  createEnv,
  deferred,
  flush,
  stubCommandSuggestionsDocument,
  wireDraftRestore,
} from './helpers/command-suggestions-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('command suggestions slash chip', () => {
  beforeEach(() => {
    stubCommandSuggestionsDocument()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('engages the chip when an agent row is selected and suppresses the menu', async () => {
    const pending = deferred()
    const h = createEnv(() => pending.promise)
    wireDraftRestore(h)
    const { instance, setText, optionRows, menu, overlay, textarea } = h

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const agentRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'explore')
    h.clickRow(agentRow!)

    expect(h.restoreDraftIntoComposer).toHaveBeenCalledTimes(1)
    expect(textarea.value).toBe('/agent explore ')
    expect(overlay()).not.toBeNull()
    expect(menu()).toBeNull()
    expect(textarea.classList.contains('quickforge-slash-source-text')).toBe(true)

    setText('/agent explore fix the bug')
    instance.update('/agent explore fix the bug')
    expect(overlay()).not.toBeNull()
    expect(menu()).toBeNull()
  })

  it('does not engage the chip for command rows', async () => {
    const pending = deferred()
    const h = createEnv(() => pending.promise)
    wireDraftRestore(h)
    const { instance, setText, optionRows, overlay } = h

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    h.clickRow(optionRows()[0])
    expect(h.restoreDraftIntoComposer.mock.calls[0][0]).toMatchObject({ text: '/init ' })
    expect(overlay()).toBeNull()
  })

  it('auto-engages a fully typed command once the catalog is ready', async () => {
    const pending = deferred()
    const { instance, setText, menu, overlay } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    setText('/skill skill-creator ')
    instance.update('/skill skill-creator ')
    expect(overlay()).not.toBeNull()
    expect(menu()).toBeNull()
  })

  it('Backspace at the chip boundary removes the whole prefix', async () => {
    const pending = deferred()
    const h = createEnv(() => pending.promise)
    wireDraftRestore(h)
    const { instance, setText, optionRows, textarea, keydown } = h

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const skillRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'skill-creator')
    h.clickRow(skillRow!)
    expect(textarea.value).toBe('/skill skill-creator ')

    setText('/skill skill-creator do things')
    instance.update('/skill skill-creator do things')
    textarea.selectionStart = '/skill skill-creator'.length
    textarea.selectionEnd = '/skill skill-creator'.length
    const backspace = keydown('Backspace')
    expect(backspace.preventDefault).toHaveBeenCalledTimes(1)
    expect(backspace.stopPropagation).toHaveBeenCalledTimes(1)
    expect(textarea.value).toBe('do things')

    setText('/skill skill-creator do things')
    instance.update('/skill skill-creator do things')
    const passthrough = keydown('Backspace')
    expect(passthrough.preventDefault).not.toHaveBeenCalled()
    expect(textarea.value).toBe('/skill skill-creator do things')
  })

  it('Escape exits the chip keeping the text and the prefix stays dismissed', async () => {
    const pending = deferred()
    const h = createEnv(() => pending.promise)
    wireDraftRestore(h)
    const { instance, setText, optionRows, menu, overlay, textarea, keydown } = h

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const agentRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'explore')
    h.clickRow(agentRow!)
    expect(overlay()).not.toBeNull()

    setText('/agent explore task')
    instance.update('/agent explore task')
    keydown('Escape')
    expect(overlay()).toBeNull()
    expect(textarea.value).toBe('/agent explore task')

    setText('/agent explore task continues')
    instance.update('/agent explore task continues')
    expect(overlay()).toBeNull()

    setText('/agent ')
    instance.update('/agent ')
    const agentRowAgain = optionRows().find((row) => row.dataset.quickforgeCommandName === 'explore')
    h.clickRow(agentRowAgain!)
    expect(overlay()).not.toBeNull()
    expect(menu()).toBeNull()
  })

  it('editing the prefix self-destructs the chip and the menu can open again', async () => {
    const pending = deferred()
    const h = createEnv(() => pending.promise)
    wireDraftRestore(h)
    const { instance, setText, optionRows, menu, overlay } = h

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    const agentRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'explore')
    h.clickRow(agentRow!)
    expect(overlay()).not.toBeNull()

    setText('/age')
    instance.update('/age')
    expect(overlay()).toBeNull()
    expect(menu()).not.toBeNull()
  })
})
