import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  parseSlashInvocationPrefix,
  planSlashChipText,
  slashChipSpacerWidth,
  slashInvocationPrefixMatches,
  type SlashInvocation,
} from '../../src/components/chat/slash-invocation-chip'
import { appCss } from '../helpers/app-css'
import {
  agentInvocation,
  collectByClass,
  installDocument,
} from './helpers/slash-invocation-chip-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('slash invocation prefix parsing (pure logic)', () => {
  it('parses skill/agent invocations with a trailing space or end of line', () => {
    expect(parseSlashInvocationPrefix('/agent explore fix the bug')).toEqual({
      kind: 'agent',
      name: 'explore',
      cmd: '/agent explore',
    })
    expect(parseSlashInvocationPrefix('/skill skill-creator')).toEqual({
      kind: 'skill',
      name: 'skill-creator',
      cmd: '/skill skill-creator',
    })
    expect(parseSlashInvocationPrefix('/agent  explore  task')).toEqual({
      kind: 'agent',
      name: 'explore',
      cmd: '/agent explore',
    })
  })

  it('keeps the typed casing in cmd (length matches the raw prefix)', () => {
    expect(parseSlashInvocationPrefix('/Skill Skill-Creator task')).toEqual({
      kind: 'skill',
      name: 'Skill-Creator',
      cmd: '/Skill Skill-Creator',
    })
  })

  it('rejects non-invocations, mid-word kinds, and non-leading slashes', () => {
    expect(parseSlashInvocationPrefix('/plan do stuff')).toBeNull()
    expect(parseSlashInvocationPrefix('/agentx explore task')).toBeNull()
    expect(parseSlashInvocationPrefix('/agent')).toBeNull()
    expect(parseSlashInvocationPrefix('/agents ')).toBeNull()
    expect(parseSlashInvocationPrefix('hello /agent explore task')).toBeNull()
    expect(parseSlashInvocationPrefix('')).toBeNull()
  })

  it('validates active prefixes case-insensitively with a word boundary', () => {
    expect(slashInvocationPrefixMatches('/agent explore task', '/agent explore')).toBe(true)
    expect(slashInvocationPrefixMatches('/agent explore', '/agent explore')).toBe(true)
    expect(slashInvocationPrefixMatches('/AGENT EXPLORE task', '/agent explore')).toBe(true)
    expect(slashInvocationPrefixMatches('/agent explore-deep task', '/agent explore')).toBe(false)
    expect(slashInvocationPrefixMatches('/agentexplore', '/agent explore')).toBe(false)
    expect(slashInvocationPrefixMatches('plain text', '/agent explore')).toBe(false)
  })

  it('plans the first-text-node strip/restore for message decoration', () => {
    expect(planSlashChipText('/agent explore do it')).toEqual({
      invocation: { kind: 'agent', name: 'explore', cmd: '/agent explore' },
      prefix: '/agent explore ',
      rest: 'do it',
    })
    expect(planSlashChipText('/skill skill-creator')).toEqual({
      invocation: { kind: 'skill', name: 'skill-creator', cmd: '/skill skill-creator' },
      prefix: '/skill skill-creator',
      rest: '',
    })
    expect(planSlashChipText('just a task')).toBeNull()
  })

  it('clamps the spacer width at zero when the chip is wider than the prefix', () => {
    expect(slashChipSpacerWidth(140, 40)).toBe(100)
    expect(slashChipSpacerWidth(40, 140)).toBe(0)
    expect(slashChipSpacerWidth(Number.NaN, 40)).toBe(0)
  })
})

describe('slash invocation chip controller', () => {
  it('reuses BookOpen/Bot and neutralizes only the shared Slash chip icon', () => {
    const source = readFileSync('src/components/chat/slash-invocation-chip.ts', 'utf8')
    const css = appCss

    expect(source).toContain("import { slashIcons } from './slash-icons'")
    expect(source).toContain('icon.innerHTML = slashIcons[invocation.kind]')
    expect(source).not.toContain('slashAgentIcon')
    expect(css).toMatch(/\.quickforge-slash-chip-icon\s*\{[^}]*color:\s*var\(--muted-foreground\)/s)
    expect(css).not.toMatch(/\.quickforge-slash-chip-icon\s*\{[^}]*rgb\(/s)
  })

  beforeEach(() => {
    vi.stubGlobal('document', undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('engages: mounts the overlay under the composer shell and mirrors the task text', () => {
    const h = installDocument()
    h.setText('/agent explore fix the bug')
    h.chip.engage(agentInvocation)

    expect(h.chip.isActive()).toBe(true)
    expect(h.chip.getInvocation()).toEqual(agentInvocation)
    expect(h.slashChipIcon()?.innerHTML).toContain('lucide-bot')
    const overlay = h.overlay()
    expect(overlay).not.toBeNull()
    expect(overlay!.parentElement).toBe(h.shell)
    expect(overlay!.getAttribute('aria-hidden')).toBe('true')
    expect(h.ghostText()).toBe(' fix the bug')
    const spacer = collectByClass(overlay!, 'quickforge-slash-spacer')[0]
    expect(spacer).toBeDefined()
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(true)
  })

  it('uses the BookOpen icon for skill chips', () => {
    const h = installDocument()
    const skillInvocation: SlashInvocation = { kind: 'skill', name: 'skill-creator', cmd: '/skill skill-creator' }
    h.setText('/skill skill-creator write a skill')
    h.chip.engage(skillInvocation)

    expect(h.slashChip()?.className).toContain('quickforge-slash-chip-skill')
    expect(h.slashChipIcon()?.innerHTML).toContain('lucide-book-open')
  })

  it('update: self-destructs on prefix mismatch and keeps the text untouched', () => {
    const h = installDocument()
    h.setText('/agent explore fix the bug')
    h.chip.engage(agentInvocation)

    h.setText('/agxnt explore fix the bug')
    h.chip.update('/agxnt explore fix the bug')

    expect(h.chip.isActive()).toBe(false)
    expect(h.overlay()).toBeNull()
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(false)
    expect(h.textarea.value).toBe('/agxnt explore fix the bug')
  })

  it('update: re-renders the ghost when the task text grows', () => {
    const h = installDocument()
    h.setText('/agent explore ')
    h.chip.engage(agentInvocation)
    expect(h.ghostText()).toBe(' ')

    h.setText('/agent explore do things')
    h.chip.update('/agent explore do things')
    expect(h.chip.isActive()).toBe(true)
    expect(h.ghostText()).toBe(' do things')
  })

  it('removePrefix: deletes the cmd plus one space and keeps the task text', () => {
    const h = installDocument()
    h.setText('/agent explore do things')
    h.chip.engage(agentInvocation)

    const inputListener = vi.fn()
    h.textarea.addEventListener('input', inputListener)
    h.chip.removePrefix()

    expect(h.chip.isActive()).toBe(false)
    expect(h.textarea.value).toBe('do things')
    expect(h.editor.value).toBe('do things')
    expect(inputListener).toHaveBeenCalledTimes(1)
    expect(h.textarea.focus).toHaveBeenCalled()
    expect(h.textarea.selectionStart).toBe(0)
    expect(h.textarea.selectionEnd).toBe(0)
    expect(h.overlay()).toBeNull()
  })

  it('removePrefix: strips nothing extra when the text ends right after the cmd', () => {
    const h = installDocument()
    h.setText('/agent explore')
    h.chip.engage(agentInvocation)
    h.chip.removePrefix()
    expect(h.textarea.value).toBe('')
  })

  it('clear: exits the selected state, keeps the text, and remembers the dismissed prefix', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)

    h.chip.clear()

    expect(h.chip.isActive()).toBe(false)
    expect(h.overlay()).toBeNull()
    expect(h.textarea.value).toBe('/agent explore task')
    expect(h.chip.isDismissed('/agent explore')).toBe(true)
    expect(h.chip.isDismissed('/AGENT EXPLORE')).toBe(true)
    expect(h.chip.isDismissed('/skill other')).toBe(false)
    h.chip.engage(agentInvocation)
    expect(h.chip.isDismissed('/agent explore')).toBe(false)
  })

  it('cleanup: removes the overlay, the textarea class, and the document listener', () => {
    const h = installDocument()
    h.setText('/agent explore task')
    h.chip.engage(agentInvocation)
    expect(h.documentStub.documentListeners.selectionchange?.length).toBe(1)

    h.chip.cleanup()

    expect(h.overlay()).toBeNull()
    expect(h.chip.isActive()).toBe(false)
    expect(h.textarea.classList.contains('quickforge-slash-source-text')).toBe(false)
    expect(h.documentStub.documentListeners.selectionchange?.length ?? 0).toBe(0)
    expect(h.documentStub.removeEventListener).toHaveBeenCalled()
  })
})
