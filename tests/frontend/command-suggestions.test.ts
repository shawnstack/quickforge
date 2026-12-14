import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { appCss } from '../helpers/app-css'
import {
  catalog,
  createEnv,
  deferred,
  flush,
  rowDescription,
  rowName,
  stubCommandSuggestionsDocument,
  visibleText,
} from './helpers/command-suggestions-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

describe('command suggestions slash menu', () => {
  it('reuses the existing Lucide category icons and keeps all Slash menu icon states neutral', () => {
    const iconSource = readFileSync('src/components/chat/slash-icons.ts', 'utf8')
    const css = appCss

    expect(iconSource).toContain('command: SquareTerminal')
    expect(iconSource).toContain('skill: BookOpen')
    expect(iconSource).toContain('agent: Bot')
    expect(iconSource).not.toContain('<svg')

    expect(css).toMatch(/\.quickforge-command-suggestion-icon-command,\s*\.quickforge-command-suggestion-icon-skill,\s*\.quickforge-command-suggestion-icon-agent\s*\{[^}]*color:\s*var\(--muted-foreground\)/s)
    expect(css).toMatch(/\.quickforge-command-suggestion-item:hover \.quickforge-command-suggestion-icon,\s*\.quickforge-command-suggestion-item\[aria-selected='true'\] \.quickforge-command-suggestion-icon\s*\{[^}]*color:\s*var\(--foreground\)/s)
    expect(css).not.toMatch(/\.quickforge-command-suggestion-icon-(?:command|skill|agent)\s*\{[^}]*rgb\(/s)
  })

  beforeEach(() => {
    stubCommandSuggestionsDocument()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders commands plus loading skeletons and starts one catalog load on "/"', async () => {
    const pending = deferred()
    const loadSlashCatalog = vi.fn(() => pending.promise)
    const { instance, setText, menu, optionRows, skeletonRows, heads } = createEnv(loadSlashCatalog)

    setText('/')
    instance.update('/')

    expect(loadSlashCatalog).toHaveBeenCalledTimes(1)
    expect(menu()).not.toBeNull()
    expect(menu()!.getAttribute('role')).toBe('listbox')
    expect(menu()!.getAttribute('aria-busy')).toBe('true')
    expect(optionRows()).toHaveLength(12)
    expect(optionRows()[0].dataset.quickforgeCommandName).toBe('init')
    expect(optionRows()[11].dataset.quickforgeCommandName).toBe('deploy')
    expect(heads()).toHaveLength(3)
    expect(skeletonRows()).toHaveLength(4)
    expect(skeletonRows().every((row) => row.dataset.skeleton !== undefined)).toBe(true)

    pending.resolve(catalog)
    await flush()
    expect(loadSlashCatalog).toHaveBeenCalledTimes(1)
  })

  it('re-renders grouped rows with counts once the catalog resolves', async () => {
    const pending = deferred()
    const { instance, setText, optionRows, heads, menu } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    expect(menu()!.getAttribute('aria-busy')).toBeNull()
    const labels = heads().map((head) => head.children[0].textContent)
    const counts = heads().map((head) => head.children[1].textContent)
    expect(labels).toEqual(['slashGroupCommands', 'slashGroupSkills', 'slashGroupAgents'])
    expect(counts).toEqual(['12', '1', '1'])

    const commandRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'plan')
    expect(commandRow).toBeDefined()
    expect(commandRow!.innerHTML).toContain('lucide-square-terminal')
    expect(visibleText(rowName(commandRow!))).toBe('/plan [task]')
    expect(commandRow!.dataset.quickforgeInsert).toBe('/plan ')

    const commitRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'commit')
    expect(commitRow).toBeDefined()
    expect(visibleText(rowName(commitRow!))).toBe('/commit [message]')
    expect(commitRow!.dataset.quickforgeInsert).toBe('/commit ')
    expect(rowDescription(commitRow!)).toBe('commitCommandDescription')

    const skillRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'skill-creator')
    expect(skillRow).toBeDefined()
    expect(skillRow!.innerHTML).toContain('lucide-book-open')
    expect(visibleText(rowName(skillRow!))).toBe('skill-creator')
    expect(skillRow!.dataset.quickforgeInsert).toBe('/skill skill-creator ')
    expect(rowDescription(skillRow!)).toBe('Create and evaluate skills')

    const agentRow = optionRows().find((row) => row.dataset.quickforgeCommandName === 'explore')
    expect(agentRow).toBeDefined()
    expect(agentRow!.innerHTML).toContain('lucide-bot')
    expect(visibleText(rowName(agentRow!))).toBe('explore')
    expect(agentRow!.dataset.quickforgeInsert).toBe('/agent explore ')
    expect(rowDescription(agentRow!)).toBe('只读调研 · Locate files and call chains')
  })

  it('filters rows by query and bolds the matched segment', async () => {
    const pending = deferred()
    const { instance, setText, optionRows, heads } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()

    setText('/sk')
    instance.update('/sk')

    const rows = optionRows()
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.dataset.quickforgeCommandName)).toEqual(['plan', 'skill-creator'])
    expect(heads().map((head) => head.children[0].textContent)).toEqual(['slashGroupCommands', 'slashGroupSkills'])
    const skillRow = rows[1]
    const name = rowName(skillRow)
    const bold = name.children.find((child) => child.tagName === 'B')
    expect(bold).toBeDefined()
    expect(bold!.textContent).toBe('sk')

    setText('/skill ')
    instance.update('/skill ')
    const skillRows = optionRows()
    expect(skillRows).toHaveLength(1)
    expect(skillRows[0].dataset.quickforgeCommandName).toBe('skill-creator')
    expect(visibleText(rowName(skillRows[0]))).toBe('skill-creator')
    expect(heads().map((head) => head.children[0].textContent)).toEqual(['slashGroupSkills'])

    setText('/agent ')
    instance.update('/agent ')
    const agentRows = optionRows()
    expect(agentRows).toHaveLength(1)
    expect(agentRows[0].dataset.quickforgeCommandName).toBe('explore')
    expect(heads().map((head) => head.children[0].textContent)).toEqual(['slashGroupAgents'])
  })

  it('degrades to commands-only on rejection and retries once after reopening', async () => {
    const loadSlashCatalog = vi.fn(() => Promise.reject(new Error('boom')))
    const { instance, setText, optionRows, skeletonRows, heads, menu } = createEnv(loadSlashCatalog)

    setText('/')
    instance.update('/')
    await flush()

    expect(menu()).not.toBeNull()
    expect(optionRows()).toHaveLength(12)
    expect(skeletonRows()).toHaveLength(0)
    expect(heads()).toHaveLength(1)
    expect(loadSlashCatalog).toHaveBeenCalledTimes(1)

    setText('/de')
    instance.update('/de')
    await flush()
    expect(loadSlashCatalog).toHaveBeenCalledTimes(1)

    setText('plain text')
    instance.update('plain text')
    expect(menu()).toBeNull()
    setText('/')
    instance.update('/')
    expect(loadSlashCatalog).toHaveBeenCalledTimes(2)
  })

  it('removes the menu for non-slash text', async () => {
    const pending = deferred()
    const { instance, setText, menu } = createEnv(() => pending.promise)

    setText('/')
    instance.update('/')
    pending.resolve(catalog)
    await flush()
    expect(menu()).not.toBeNull()

    setText('hello world')
    instance.update('hello world')
    expect(menu()).toBeNull()
  })
})
