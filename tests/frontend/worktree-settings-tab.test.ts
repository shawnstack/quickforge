import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes, text } from './settings-react-harness'

vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  ...(await import('./settings-react-harness')).hooks,
}))
vi.mock('@/lib/i18n', () => ({ t: (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key) }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))

const storageMock = vi.hoisted(() => ({
  settings: {
    get: vi.fn(),
    set: vi.fn(),
  },
}))
vi.mock('@/storage', () => ({
  getAppStorage: () => storageMock,
}))

import {
  DEFAULT_WORKTREE_SETTINGS,
  applyWorktreeSettingsValue,
  normalizeWorktreeSettings,
  resolveEffectiveNewSessionWorktreeMode,
  subscribeWorktreeSettings,
} from '../../src/lib/worktree-settings'
import { WorktreeSettingsTab } from '../../src/components/settings/tabs/WorktreeSettingsTab'
import { WorktreeGlobalSections } from '../../src/components/settings/tabs/worktree/WorktreeGlobalSections'
import { WorktreeProjectSection } from '../../src/components/settings/tabs/worktree/WorktreeProjectSection'
import { WorktreeTabHeader } from '../../src/components/settings/tabs/worktree/WorktreeTabHeader'
import { useProjectStore } from '../../src/stores/project-store'

const fetchMock = vi.fn()
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

function expandPresentational(tree: unknown): unknown {
  if (Array.isArray(tree)) return tree.map(expandPresentational)
  if (!tree || typeof tree !== 'object' || !('type' in tree) || !('props' in tree)) return tree
  const el = tree as { type: unknown; props: Record<string, unknown> }
  if (el.type === WorktreeTabHeader) {
    return expandPresentational(WorktreeTabHeader(el.props as Parameters<typeof WorktreeTabHeader>[0]))
  }
  if (el.type === WorktreeGlobalSections) {
    return expandPresentational(WorktreeGlobalSections(el.props as Parameters<typeof WorktreeGlobalSections>[0]))
  }
  if (el.type === WorktreeProjectSection) {
    return expandPresentational(WorktreeProjectSection(el.props as Parameters<typeof WorktreeProjectSection>[0]))
  }
  if (el.props.children !== undefined) {
    return { ...el, props: { ...el.props, children: expandPresentational(el.props.children) } }
  }
  return el
}

function render() {
  harness.begin()
  return nodes(expandPresentational(WorktreeSettingsTab()))
}

function inputByLabel(label: string) {
  return render().find((node) => node.type === 'input' && node.props['aria-label'] === label)!
}

function textareaByLabel(label: string) {
  return render().find((node) => node.type === 'textarea' && node.props['aria-label'] === label)!
}

function switchByLabel(label: string) {
  return render().find((node) => node.props?.label === label && typeof node.props?.checked === 'boolean')!
}

function projectSelect() {
  return render().find((node) => node.type === 'select' && node.props['aria-label'] === 'project')!
}

function buttonByText(label: string) {
  return render().find((node) => node.type === 'button' && text(node) === label)!
}

function hasText(needle: string) {
  return render().some((node) => text(node).includes(needle))
}

async function mountWithCleanups(options: {
  initialSettings?: Record<string, unknown> | null
  projects?: Array<Record<string, unknown>>
  rootInfo?: Record<string, unknown>
  worktreesByProject?: Record<string, Record<string, unknown>>
} = {}) {
  const projects = options.projects ?? [
    { id: 'proj-1', name: 'Alpha', path: '/repo/alpha', lastOpenedAt: '' },
    { id: 'proj-2', name: 'Beta', path: '/repo/beta', lastOpenedAt: '' },
  ]
  const rootInfo = options.rootInfo ?? {
    defaultRoot: '/home/.quickforge/worktrees',
    configuredRoot: '',
    effectiveRoot: '/home/.quickforge/worktrees',
    isLocalRequest: true,
  }
  const worktreesByProject = options.worktreesByProject ?? {
    'proj-1': { isGitRepository: true, worktrees: [{ path: '/repo/alpha', isMain: true, exists: true, prunable: false }, { path: '/wt/1', isMain: false, exists: true, prunable: true }] },
    'proj-2': { isGitRepository: true, worktrees: [{ path: '/repo/beta', isMain: true, exists: true, prunable: false }] },
  }

  storageMock.settings.get.mockResolvedValue(options.initialSettings ?? null)
  storageMock.settings.set.mockResolvedValue(undefined)
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/project') return json({ project: projects[0], projects })
    if (url === '/api/git/worktrees/root') return json(rootInfo)
    if (url.startsWith('/api/git/worktrees?')) {
      const parsed = new URL(url, 'http://localhost')
      const projectId = parsed.searchParams.get('projectId') || ''
      return json(worktreesByProject[projectId] ?? { isGitRepository: false, worktrees: [] })
    }
    return json({ ok: true })
  })

  render()
  const cleanups = harness.effects
    .map((effect) => effect())
    .filter((cleanup): cleanup is () => void => typeof cleanup === 'function')
  await vi.waitFor(() => expect(switchByLabel('worktreeSettingsEnabledTitle')).toBeTruthy())
  await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/git/worktrees?'))).toBe(true))
  await Promise.resolve()
  storageMock.settings.set.mockClear()
  fetchMock.mockClear()
  return cleanups
}

function switchSubTab(label: 'worktreeSettingsTabGlobal' | 'worktreeSettingsTabProject') {
  buttonByText(label).props.onClick()
}

beforeEach(() => {
  harness.reset()
  vi.clearAllMocks()
  applyWorktreeSettingsValue(DEFAULT_WORKTREE_SETTINGS)
  useProjectStore.setState({ projects: [], activeProject: undefined })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('window', globalThis)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('worktree-settings lib', () => {
  it('normalizes settings, notifies subscribers, and resolves effective new-session mode', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeWorktreeSettings(listener)
    const applied = applyWorktreeSettingsValue({
      enabled: true,
      defaultModeForNewSession: 'new',
      branchPrefix: 'bad..name',
      removeAfterMerge: false,
      deleteBranchAfterMerge: true,
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(applied.branchPrefix).toBe('qf')
    expect(applied.deleteBranchAfterMerge).toBe(false)
    unsubscribe()

    expect(resolveEffectiveNewSessionWorktreeMode(applied, { worktree: { defaultMode: 'main' } })).toBe('main')
    expect(resolveEffectiveNewSessionWorktreeMode(applied, { worktree: { defaultMode: 'inherit' } })).toBe('new')
    expect(resolveEffectiveNewSessionWorktreeMode(applied, { kind: 'bot', worktree: { defaultMode: 'new' } })).toBe('main')
    expect(
      resolveEffectiveNewSessionWorktreeMode(
        normalizeWorktreeSettings({ enabled: false, defaultModeForNewSession: 'new' }),
        { worktree: { defaultMode: 'new' } },
      ),
    ).toBe('main')
  })
})

describe('WorktreeSettingsTab', () => {
  it('flushes pending global draft on unmount before debounce fires', async () => {
    const cleanups = await mountWithCleanups()
    vi.useFakeTimers()

    inputByLabel('worktreeSettingsBranchPrefixTitle').props.onChange({ currentTarget: { value: 'feat-wt' } })
    expect(storageMock.settings.set).not.toHaveBeenCalled()

    cleanups.forEach((cleanup) => cleanup())
    await vi.advanceTimersByTimeAsync(0)

    expect(storageMock.settings.set).toHaveBeenCalledTimes(1)
    expect(storageMock.settings.set).toHaveBeenCalledWith(
      'worktree-settings',
      expect.objectContaining({ branchPrefix: 'feat-wt' }),
    )
  })

  it('flushes pending project draft on unmount and on project switch before debounce fires', async () => {
    const cleanups = await mountWithCleanups()
    switchSubTab('worktreeSettingsTabProject')
    vi.useFakeTimers()

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/worktree-config')) {
        const body = JSON.parse(String(init?.body))
        return json({ project: { id: 'proj-1', name: 'Alpha', path: '/repo/alpha', worktree: body.worktree } })
      }
      if (url.startsWith('/api/git/worktrees?')) {
        return json({ isGitRepository: true, worktrees: [{ path: '/repo/beta', isMain: true, exists: true, prunable: false }] })
      }
      return json({ ok: true })
    })

    inputByLabel('worktreeSettingsSetupCommandTitle').props.onChange({ currentTarget: { value: 'npm ci' } })
    expect(fetchMock).not.toHaveBeenCalled()

    projectSelect().props.onChange({ currentTarget: { value: 'proj-2' } })
    await vi.advanceTimersByTimeAsync(0)

    const switchSaves = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/proj-1/worktree-config'))
    expect(switchSaves).toHaveLength(1)
    expect(JSON.parse(String(switchSaves[0][1].body)).worktree.setupCommand).toBe('npm ci')

    inputByLabel('worktreeSettingsSetupCommandTitle').props.onChange({ currentTarget: { value: 'pnpm install' } })
    cleanups.forEach((cleanup) => cleanup())
    await vi.advanceTimersByTimeAsync(0)

    const unmountSaves = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/proj-2/worktree-config'))
    expect(unmountSaves).toHaveLength(1)
    expect(JSON.parse(String(unmountSaves[0][1].body)).worktree.setupCommand).toBe('pnpm install')
  })

  it('ignores stale project worktree stats response when switching projects rapidly', async () => {
    await mountWithCleanups()
    switchSubTab('worktreeSettingsTabProject')

    let resolveAlpha!: (res: Response) => void
    let resolveBeta!: (res: Response) => void
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('projectId=proj-1')) return new Promise<Response>((resolve) => { resolveAlpha = resolve })
      if (url.includes('projectId=proj-2')) return new Promise<Response>((resolve) => { resolveBeta = resolve })
      return json({ ok: true })
    })

    projectSelect().props.onChange({ currentTarget: { value: 'proj-2' } })
    projectSelect().props.onChange({ currentTarget: { value: 'proj-1' } })
    projectSelect().props.onChange({ currentTarget: { value: 'proj-2' } })

    resolveBeta(json({
      isGitRepository: true,
      worktrees: [{ path: '/repo/beta', isMain: true, exists: true, prunable: false }],
    }))
    await vi.waitFor(() => expect(hasText('worktreeSettingsMaintenanceClean')).toBe(true))

    resolveAlpha(json({
      isGitRepository: true,
      worktrees: [
        { path: '/repo/alpha', isMain: true, exists: true, prunable: false },
        { path: '/wt/stale-1', isMain: false, exists: false, prunable: true },
        { path: '/wt/stale-2', isMain: false, exists: false, prunable: true },
      ],
    }))
    await Promise.resolve()

    expect(hasText('worktreeSettingsMaintenanceClean')).toBe(true)
    expect(hasText('worktreeSettingsMaintenanceSummary')).toBe(false)
  })

  it('does not overwrite user toggle made before initial load resolves', async () => {
    let resolveInitialSettings!: (value: unknown) => void
    storageMock.settings.get.mockImplementation(() => new Promise((resolve) => {
      resolveInitialSettings = resolve
    }))
    storageMock.settings.set.mockResolvedValue(undefined)
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/project') return json({ projects: [] })
      if (url === '/api/git/worktrees/root') {
        return json({ defaultRoot: '/d', configuredRoot: '', effectiveRoot: '/d', isLocalRequest: true })
      }
      return json({ ok: true })
    })

    render()
    harness.effects.forEach((effect) => effect())

    applyWorktreeSettingsValue({ enabled: true })
    resolveInitialSettings({ enabled: true })
    await vi.waitFor(() => expect(switchByLabel('worktreeSettingsEnabledTitle')).toBeTruthy())

    let resolveSecondSave!: () => void
    storageMock.settings.set.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecondSave = resolve }))
    switchByLabel('worktreeSettingsEnabledTitle').props.onChange(false)
    expect(switchByLabel('worktreeSettingsEnabledTitle').props.checked).toBe(false)
    resolveSecondSave()
    await vi.waitFor(() => expect(storageMock.settings.set).toHaveBeenCalledWith(
      'worktree-settings',
      expect.objectContaining({ enabled: false }),
    ))
  })

  it('preserves trailing newline in copyIgnoredFiles textarea and queues newer draft during in-flight save', async () => {
    await mountWithCleanups()
    switchSubTab('worktreeSettingsTabProject')
    vi.useFakeTimers()

    let resolveFirstSave!: (res: Response) => void
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!url.endsWith('/worktree-config')) return json({ ok: true })
      const body = JSON.parse(String(init?.body))
      if (body.worktree.setupCommand === 'first-cmd') {
        return new Promise<Response>((resolve) => { resolveFirstSave = resolve })
      }
      return json({ project: { id: 'proj-1', name: 'Alpha', path: '/repo/alpha', worktree: body.worktree } })
    })

    textareaByLabel('worktreeSettingsCopyIgnoredTitle').props.onChange({ currentTarget: { value: '.env.local\n' } })
    inputByLabel('worktreeSettingsSetupCommandTitle').props.onChange({ currentTarget: { value: 'first-cmd' } })
    await vi.advanceTimersByTimeAsync(600)

    inputByLabel('worktreeSettingsSetupCommandTitle').props.onChange({ currentTarget: { value: 'second-cmd' } })
    resolveFirstSave(json({
      project: {
        id: 'proj-1',
        name: 'Alpha',
        path: '/repo/alpha',
        worktree: { defaultMode: 'inherit', defaultBaseBranch: '', copyIgnoredFiles: ['.env.local'], setupCommand: 'first-cmd' },
      },
    }))
    await vi.advanceTimersByTimeAsync(0)

    expect(textareaByLabel('worktreeSettingsCopyIgnoredTitle').props.value).toBe('.env.local\n')
    expect(inputByLabel('worktreeSettingsSetupCommandTitle').props.value).toBe('second-cmd')

    await vi.advanceTimersByTimeAsync(600)
    const saves = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/proj-1/worktree-config'))
    expect(saves.map(([, init]) => JSON.parse(String(init.body)).worktree.setupCommand)).toEqual(['first-cmd', 'second-cmd'])
  })

  it('disables open-root button on remote clients and triggers prune on local clients', async () => {
    await mountWithCleanups({
      rootInfo: {
        defaultRoot: '/home/.quickforge/worktrees',
        configuredRoot: '',
        effectiveRoot: '/home/.quickforge/worktrees',
        isLocalRequest: false,
      },
    })
    expect(buttonByText('worktreeSettingsOpenRoot').props.disabled).toBe(true)

    switchSubTab('worktreeSettingsTabProject')
    fetchMock.mockResolvedValueOnce(json({
      isGitRepository: true,
      worktrees: [{ path: '/repo/alpha', isMain: true, exists: true, prunable: false }],
    }))
    buttonByText('gitWorktreePrune').props.onClick()
    await vi.waitFor(() => expect(hasText('worktreeSettingsPruneDone')).toBe(true))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/git/worktrees/prune',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('hides global/project tabs when disabled and flushes pending global draft when switching sub-tabs', async () => {
    await mountWithCleanups()
    vi.useFakeTimers()

    inputByLabel('worktreeSettingsBranchPrefixTitle').props.onChange({ currentTarget: { value: 'custom-wt' } })
    switchSubTab('worktreeSettingsTabProject')
    await vi.advanceTimersByTimeAsync(0)
    expect(storageMock.settings.set).toHaveBeenCalledWith(
      'worktree-settings',
      expect.objectContaining({ branchPrefix: 'custom-wt' }),
    )

    switchByLabel('worktreeSettingsEnabledTitle').props.onChange(false)
    expect(render().some((node) => node.type === 'button' && text(node) === 'worktreeSettingsTabGlobal')).toBe(false)
    expect(render().some((node) => node.type === 'button' && text(node) === 'worktreeSettingsTabProject')).toBe(false)
  })
})
