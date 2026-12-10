import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appCss } from '../helpers/app-css'
import {
  agentInvocation,
  fire,
  installDocument,
} from './helpers/slash-invocation-chip-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('slash invocation chip controller interactions', () => {
  beforeEach(() => {
    vi.stubGlobal('document', undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('composition: keeps the chip visible during IME and mirrors the pre-edit into the ghost', () => {
    const h = installDocument()
    h.setText('/agent explore ')
    h.chip.engage(agentInvocation)
    const overlay = h.overlay()!

    fire(h.textarea, 'compositionstart')
    expect(overlay.style.display ?? '').not.toBe('none')
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(true)

    h.setText('/agent explore renw')
    fire(h.textarea, 'compositionupdate', { data: 'renw' })
    expect(h.chip.isActive()).toBe(true)
    expect(h.ghostText()).toBe(' ')
    const preedit = overlay.querySelector('.quickforge-slash-preedit') as { textContent?: string } | null
    expect(preedit?.textContent).toBe('renw')

    h.chip.update('/agent explore renw')
    expect(h.ghostText()).toBe(' ')
    expect(preedit?.textContent).toBe('renw')

    h.setText('/agent explore ')
    fire(h.textarea, 'compositionend', { data: '任务' })
    expect(h.ghostText()).toBe(' 任务')

    fire(h.textarea, 'compositionstart')
    h.setText('/agent explore 任务2')
    fire(h.textarea, 'compositionupdate', { data: '任务2' })
    fire(h.textarea, 'compositionend')
    expect(h.ghostText()).toBe(' 任务2')
    const preeditAfter = overlay.querySelector('.quickforge-slash-preedit') as { textContent?: string } | null
    expect(preeditAfter?.textContent ?? '').toBe('')
  })

  it('selectionchange: degrades to raw text when the caret enters the prefix region and self-heals on return', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)

    h.textarea.selectionStart = 3
    h.textarea.selectionEnd = 3
    for (const handler of [...h.documentStub.documentListeners.selectionchange ?? []]) handler({})

    expect(h.chip.isActive()).toBe(true)
    expect(h.overlay()).not.toBeNull()
    expect(h.overlay()?.style.display).toBe('none')
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(false)

    h.textarea.selectionStart = 18
    h.textarea.selectionEnd = 18
    for (const handler of [...h.documentStub.documentListeners.selectionchange ?? []]) handler({})

    expect(h.overlay()?.style.display).toBe('')
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(true)
    expect(h.chip.isDismissed('/agent explore')).toBe(false)
  })

  it('pointerdown on the chip: keeps the chip visible and moves the caret to the end', () => {
    const h = installDocument()
    h.setText('/agent explore fix the bug')
    h.chip.engage(agentInvocation)

    const chipEl = h.slashChip()!
    expect(chipEl.listeners['pointerdown']?.length).toBe(1)

    const preventDefault = vi.fn()
    fire(chipEl, 'pointerdown', { preventDefault })

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(h.textarea.focus).toHaveBeenCalled()
    expect(h.textarea.selectionStart).toBe('/agent explore fix the bug'.length)
    expect(h.textarea.selectionEnd).toBe('/agent explore fix the bug'.length)
    expect(h.chip.isActive()).toBe(true)
    expect(h.overlay()?.style.display ?? '').not.toBe('none')
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(true)

    const css = appCss
    expect(css).toMatch(/\.quickforge-slash-overlay \.quickforge-slash-chip\s*\{[^}]*pointer-events:\s*auto/s)
  })
})
