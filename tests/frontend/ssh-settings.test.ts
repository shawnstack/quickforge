// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppStorage } from '@/storage'
import { setAppStorage } from '@/storage'
import {
  DEFAULT_SSH_SETTINGS,
  SSH_SETTINGS_KEY,
  applySshSettingsValue,
  getCachedSshSettings,
  loadSshSettings,
  normalizeSshSettings,
  saveSshSettings,
  subscribeSshSettings,
} from '@/lib/ssh-settings'
import { useSshStore } from '@/stores/ssh-store'
import type { SshHostProfile, SshRemoteInfo } from '@/lib/ssh-types'
import { SshHostsSettingsTab } from '@/components/settings/tabs/SshHostsSettingsTab'
import { SessionSshTargetBadge } from '@/components/ssh/SessionSshTargetBadge'
import { ProjectDirectoryPicker } from '@/components/project-directory-picker'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeMockStorage(overrides: {
  get?: ReturnType<typeof vi.fn>
  set?: ReturnType<typeof vi.fn>
} = {}) {
  const get = overrides.get ?? vi.fn().mockResolvedValue(null)
  const set = overrides.set ?? vi.fn().mockResolvedValue(undefined)
  return {
    storage: { settings: { get, set } } as unknown as AppStorage,
    get,
    set,
  }
}

const makeHost = (overrides: Partial<SshHostProfile> = {}): SshHostProfile => ({
  id: 'host-1',
  name: 'Prod Box',
  host: '10.0.0.10',
  port: 22,
  username: 'deploy',
  authType: 'agent',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

const makeRemote = (overrides: Partial<SshRemoteInfo> = {}): SshRemoteInfo => ({
  type: 'ssh',
  hostId: 'host-1',
  hostName: 'Prod Box',
  host: '10.0.0.10',
  port: 22,
  username: 'deploy',
  remotePath: '/srv/app',
  ...overrides,
})

const jsonResp = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('SSH feature enable/disable setting', () => {
  const originalFetch = globalThis.fetch
  const originalLoadHosts = useSshStore.getState().loadHosts
  const originalStartEventStream = useSshStore.getState().startEventStream
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applySshSettingsValue(DEFAULT_SSH_SETTINGS)
    useSshStore.setState({
      loadHosts: originalLoadHosts,
      startEventStream: originalStartEventStream,
    })
    useSshStore.getState().reset()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    applySshSettingsValue(DEFAULT_SSH_SETTINGS)
    useSshStore.setState({
      loadHosts: originalLoadHosts,
      startEventStream: originalStartEventStream,
    })
    useSshStore.getState().reset()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('keeps SSH disabled unless explicitly enabled with a boolean', () => {
    expect(getCachedSshSettings()).toEqual({ enabled: false })
    for (const value of [null, undefined, {}, { enabled: 'true' }, { enabled: 'false' }, { enabled: false }]) {
      expect(normalizeSshSettings(value)).toEqual({ enabled: false })
    }
    expect(normalizeSshSettings({ enabled: true })).toEqual({ enabled: true })
  })

  it('broadcasts cache changes immediately and blocks stale load/save responses from overwriting newer state', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeSshSettings(listener)
    const staleLoad = deferred<unknown>()
    const slowFirstSave = deferred<void>()
    const fastSecondSave = deferred<void>()
    let saveCall = 0
    const { storage } = makeMockStorage({
      get: vi.fn(() => staleLoad.promise),
      set: vi.fn(() => {
        saveCall += 1
        return saveCall === 1 ? slowFirstSave.promise : fastSecondSave.promise
      }),
    })

    const loadPromise = loadSshSettings(storage)
    const firstSavePromise = saveSshSettings(storage, { enabled: false })
    const secondSavePromise = saveSshSettings(storage, { enabled: true })

    fastSecondSave.resolve()
    await secondSavePromise
    expect(getCachedSshSettings()).toEqual({ enabled: true })
    expect(listener).toHaveBeenCalledTimes(1)

    slowFirstSave.resolve()
    await firstSavePromise
    expect(getCachedSshSettings()).toEqual({ enabled: true })

    staleLoad.resolve({ enabled: false })
    await loadPromise
    expect(getCachedSshSettings()).toEqual({ enabled: true })

    unsubscribe()
  })

  it('hides SessionSshTargetBadge immediately for local sessions when toggled off, without remounting', async () => {
    const { storage } = makeMockStorage({ get: vi.fn().mockResolvedValue({ enabled: true }) })
    const onChangeTarget = vi.fn()
    act(() => {
      root.render(createElement(SessionSshTargetBadge, { canSwitch: true, onChangeTarget }))
    })
    expect(container.innerHTML).toBe('')
    await act(async () => {
      await loadSshSettings(storage)
    })
    expect(container.querySelector('button')).not.toBeNull()
    expect(container.textContent).toContain('SSH')

    await act(async () => {
      await saveSshSettings(storage, { enabled: false })
    })
    expect(container.querySelector('button')).toBeNull()
    expect(container.innerHTML).toBe('')

    await act(async () => {
      await saveSshSettings(storage, { enabled: true })
    })
    expect(container.querySelector('button')).not.toBeNull()
  })

  it('keeps active remote badge visible with switch-back-to-local when SSH is disabled, then hides once switched back', async () => {
    const stopStream = vi.fn()
    const startEventStream = vi.fn(() => stopStream)
    useSshStore.setState({
      hosts: [makeHost()],
      statuses: {},
      loaded: true,
      startEventStream,
    })
    applySshSettingsValue({ enabled: false })

    const onChangeTarget = vi.fn().mockResolvedValue(undefined)
    const remote = makeRemote()
    act(() => {
      root.render(createElement(SessionSshTargetBadge, { remote, canSwitch: true, onChangeTarget }))
    })
    expect(startEventStream).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('Prod Box')

    act(() => {
      container.querySelector('button')!.click()
    })
    expect(container.textContent).toContain('sshSwitchBackToLocal')
    expect(container.textContent).not.toContain('sshChangeSessionTarget')

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('sshSwitchBackToLocal'))!
        .click()
    })
    expect(onChangeTarget).toHaveBeenCalledWith(null)

    act(() => {
      root.render(createElement(SessionSshTargetBadge, { remote: null, executionTarget: null, canSwitch: true, onChangeTarget }))
    })
    expect(container.innerHTML).toBe('')
    expect(stopStream).toHaveBeenCalledTimes(1)
  })

  it('toggles SSH in SshHostsSettingsTab with serialized saves, stale load guard, and error rollback', async () => {
    applySshSettingsValue({ enabled: true })
    const initialLoad = deferred<unknown>()
    const firstSave = deferred<void>()
    const secondSave = deferred<void>()
    let setCalls = 0
    const { storage, set } = makeMockStorage({
      get: vi.fn(() => initialLoad.promise),
      set: vi.fn(() => {
        setCalls += 1
        if (setCalls === 1) return firstSave.promise
        if (setCalls === 2) return secondSave.promise
        return Promise.reject(new Error('disk full'))
      }),
    })
    setAppStorage(storage)

    const loadHosts = vi.fn().mockResolvedValue(undefined)
    useSshStore.setState({
      hosts: [makeHost()],
      statuses: {},
      loaded: true,
      loading: false,
      loadHosts,
    })

    act(() => {
      root.render(createElement(SshHostsSettingsTab))
    })
    const toggle = () => container.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(toggle().checked).toBe(true)
    expect(container.textContent).toContain('sshAddHost')

    act(() => {
      toggle().click()
    })
    expect(toggle().checked).toBe(false)
    expect(container.textContent).not.toContain('sshAddHost')

    initialLoad.resolve({ enabled: true })
    await flushMicrotasks()
    expect(toggle().checked).toBe(false)

    act(() => {
      toggle().click()
    })
    expect(toggle().checked).toBe(true)

    firstSave.resolve()
    await flushMicrotasks()
    secondSave.resolve()
    await flushMicrotasks()

    expect(set).toHaveBeenNthCalledWith(1, SSH_SETTINGS_KEY, { enabled: false })
    expect(set).toHaveBeenNthCalledWith(2, SSH_SETTINGS_KEY, { enabled: true })
    expect(getCachedSshSettings()).toEqual({ enabled: true })
    expect(toggle().checked).toBe(true)

    await act(async () => {
      toggle().click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(toggle().checked).toBe(true)
    expect(container.textContent).toContain('disk full')
  })

  it('hides the Add Remote SSH Project button in ProjectDirectoryPicker when SSH is disabled', async () => {
    useSshStore.setState({ hosts: [], statuses: {}, loaded: true, loadHosts: vi.fn().mockResolvedValue(undefined) })
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/filesystem/roots')) {
        return Promise.resolve(jsonResp({ roots: [{ name: 'Home', path: '/home/user' }] }))
      }
      if (url.includes('/api/filesystem/directories')) {
        return Promise.resolve(jsonResp({ path: '/home/user', parent: '/home', directories: [] }))
      }
      return Promise.resolve(jsonResp({}))
    }) as typeof fetch

    const { storage } = makeMockStorage()
    act(() => {
      root.render(createElement(ProjectDirectoryPicker, {
        open: true,
        onOpenChange: vi.fn(),
        onSelect: vi.fn().mockResolvedValue(undefined),
      }))
    })
    await flushMicrotasks()
    expect(container.textContent).not.toContain('sshAddRemoteProject')
    await act(async () => {
      await saveSshSettings(storage, { enabled: true })
    })
    expect(container.textContent).toContain('sshAddRemoteProject')

    await act(async () => {
      await saveSshSettings(storage, { enabled: false })
    })
    expect(container.textContent).not.toContain('sshAddRemoteProject')
  })
})
