// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSshStore } from '@/stores/ssh-store'
import { applySshSettingsValue, DEFAULT_SSH_SETTINGS } from '@/lib/ssh-settings'
import { useAgentAccessModeStore } from '@/stores/agent-access-mode-store'
import { handleStateFrame } from '@/lib/server-agent/sse-state-frame'
import { doRefreshStateFromServer } from '@/lib/server-agent/state-sync'
import type { ServerAgentCore, ServerAgentState } from '@/lib/server-agent/core'
import type { ServerAgentLocalEvent } from '@/lib/server-agent-types'
import type { SshExecutionTarget, SshHostKeyChallenge, SshHostProfile, SshHostStatus, SshRemoteInfo } from '@/lib/ssh-types'
import { SshHostsSettingsTab } from '@/components/settings/tabs/SshHostsSettingsTab'
import { SshHostFormDialog } from '@/components/settings/SshHostFormDialog'
import { SessionSshTargetBadge } from '@/components/ssh/SessionSshTargetBadge'
import { SshHostKeyDialog } from '@/components/ssh/SshHostKeyDialog'
import { SshRemoteDirectoryDialog } from '@/components/ssh/SshRemoteDirectoryDialog'
import { useSessionSshHeader } from '@/components/ssh/useSessionSshHeader'
import { ProjectDirectoryPicker } from '@/components/project-directory-picker'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const makeHost = (o: Partial<SshHostProfile> = {}): SshHostProfile => ({
  id: 'host-1', name: 'Prod Box', host: '10.0.0.10', port: 22, username: 'deploy', authType: 'agent',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...o,
})

const makeStatus = (hostId: string, status: SshHostStatus['status'], phase = ''): SshHostStatus => ({
  hostId, status, phase, error: null, errorCode: null,
  connectedAt: status === 'ready' ? Date.now() : null, lastPingAt: null, reconnectAttempt: 0, daemon: null, systemInfo: null, logs: [],
})

const makeChallenge = (o: Partial<SshHostKeyChallenge> = {}): SshHostKeyChallenge => ({
  challengeId: 'ch-1', hostId: 'host-1', hostName: 'Prod Box', host: '10.0.0.10', port: 22,
  keyType: 'ssh-ed25519', fingerprint: 'SHA256:abcdef123456', createdAt: 1000, ...o,
})

const makeRemote = (o: Partial<SshRemoteInfo> = {}): SshRemoteInfo => ({
  type: 'ssh', hostId: 'h1', hostName: 'Box 1', host: '10.0.0.10', port: 22, username: 'deploy', remotePath: '/srv/app', ...o,
})

const jsonResp = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

function makeFakeCore(initialState: Partial<ServerAgentState> = {}) {
  const emitted: ServerAgentLocalEvent[] = []
  const state = {
    systemPrompt: '', model: null, thinkingLevel: 'off', messages: [], tools: [],
    accessMode: 'full-access', yoloMode: true, isStreaming: false, pendingToolCalls: new Set<string>(),
    backgroundCommands: [], contextCompaction: null, contextUsage: null, compactionNotice: null,
    pendingToolApproval: null, pendingAsk: null, goal: null, worktree: null, executionTarget: null, remote: null,
    ...initialState,
  } as unknown as ServerAgentState
  const core = {
    sessionId: 'sess-1', baseUrl: '', state, sessionSource: undefined, title: 'Test', disposed: false,
    pendingPrompt: false, runGeneration: 0, messageBaseSeq: 0, stateVersion: 0, lastServerStateVersion: 0,
    lastSseEventAt: 0, syncingThinkingLevel: false, messageReconcileRetryTimer: null, historyHydrateWaiter: null,
    latestGoalIterationMarkers: undefined,
    goalStateController: { capture: () => 0, adopt: () => ({ changed: false }), adoptNewerRevision: () => {} },
    applyServerStreaming: () => false,
    applyLog: () => ({ outcome: 'applied', window: { baseSeq: 0, messages: [], logVersion: 0 } }),
    localMessageEndSeq: () => state.messages.length,
    emitToListeners: (event: ServerAgentLocalEvent) => { emitted.push(event) },
    notifyMessageMetadataChanged: () => { emitted.push({ type: 'message_metadata_updated' }) },
    notifyGoalChanged: () => {}, startStateWatchdog: () => {}, stopStateWatchdog: () => {},
    reconcileMessagesFromSummary: async () => {}, acceptGoalIterationMarkerSnapshot: () => {}, acceptFullGoalIterationMarkerSnapshot: () => {},
  } as unknown as ServerAgentCore
  return { core, emitted }
}

async function flushMicrotasks() {
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

function setNativeValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, value)
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('SSH batch 4 UI, store, and SSE sync fixes', () => {
  const originalFetch = globalThis.fetch
  const originalLoadHosts = useSshStore.getState().loadHosts
  const originalConnectHost = useSshStore.getState().connectHost
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applySshSettingsValue({ enabled: true })
    useSshStore.setState({ loadHosts: originalLoadHosts, connectHost: originalConnectHost })
    useSshStore.getState().reset()
    useAgentAccessModeStore.setState({ agentAccessMode: 'default' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    applySshSettingsValue(DEFAULT_SSH_SETTINGS)
    useSshStore.setState({ loadHosts: originalLoadHosts, connectHost: originalConnectHost })
    useSshStore.getState().reset()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('P0-8: SshHostsSettingsTab passes forceReconnect: true only when host status is ready', async () => {
    const connectHost = vi.fn().mockResolvedValue(undefined)
    useSshStore.setState({
      hosts: [makeHost({ id: 'h-ready', name: 'Ready' }), makeHost({ id: 'h-idle', name: 'Idle' })],
      statuses: { 'h-ready': makeStatus('h-ready', 'ready'), 'h-idle': makeStatus('h-idle', 'disconnected') },
      loaded: true, loading: false, connectHost, loadHosts: vi.fn().mockResolvedValue(undefined),
    })

    act(() => { root.render(createElement(SshHostsSettingsTab)) })
    const buttons = Array.from(container.querySelectorAll('button'))
    await act(async () => { buttons.find((b) => b.textContent?.includes('sshReconnect'))!.click() })
    expect(connectHost).toHaveBeenCalledWith('h-ready', { test: true, forceReconnect: true })

    connectHost.mockClear()
    await act(async () => { buttons.find((b) => b.textContent?.includes('sshTestConnect'))!.click() })
    expect(connectHost).toHaveBeenCalledWith('h-idle', { test: true })
  })

  it('P0-8: SessionSshTargetBadge passes forceReconnect: true when ready and false when disconnected', async () => {
    const connectHost = vi.fn().mockResolvedValue(undefined)
    useSshStore.setState({
      hosts: [makeHost({ id: 'h1', name: 'Box 1' })],
      statuses: { h1: makeStatus('h1', 'disconnected') },
      loaded: true, connectHost,
    })

    act(() => { root.render(createElement(SessionSshTargetBadge, { remote: makeRemote(), canSwitch: true, onChangeTarget: vi.fn() })) })
    act(() => { container.querySelector('button')!.click() })

    await act(async () => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sshConnect'))!.click() })
    expect(connectHost).toHaveBeenCalledWith('h1', { forceReconnect: false })

    connectHost.mockClear()
    act(() => { useSshStore.setState({ statuses: { h1: makeStatus('h1', 'ready') } }) })
    await act(async () => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sshReconnect'))!.click() })
    expect(connectHost).toHaveBeenCalledWith('h1', { forceReconnect: true })
  })

  it('P0-8: sse-state-frame and state-sync sync executionTarget, remote, and accessMode and emit notification on change', async () => {
    const { core, emitted } = makeFakeCore({ accessMode: 'full-access', yoloMode: true, executionTarget: null, remote: null })
    const target: SshExecutionTarget = { type: 'ssh', hostId: 'h-prod', remotePath: '/srv/prod' }
    const remote = makeRemote({ hostId: 'h-prod', hostName: 'Prod', remotePath: '/srv/prod', disallowYolo: true })

    const forwarded = handleStateFrame(core, { type: 'state', executionTarget: target, remote, accessMode: 'default', yoloMode: false })
    expect(forwarded).toBe(false)
    expect(core.state.executionTarget).toEqual(target)
    expect(core.state.remote).toEqual(remote)
    expect(core.state.accessMode).toBe('default')
    expect(emitted).toContainEqual({ type: 'execution_target_updated', executionTarget: target, remote, accessMode: 'default', yoloMode: false })

    emitted.length = 0
    handleStateFrame(core, { type: 'state', executionTarget: target, remote, accessMode: 'default', yoloMode: false })
    expect(emitted.filter((e) => e.type === 'execution_target_updated')).toHaveLength(0)

    globalThis.fetch = vi.fn().mockResolvedValue(jsonResp({
      stateVersion: 2, executionTarget: null, remote: null, accessMode: 'full-access', yoloMode: true,
    })) as typeof fetch
    await doRefreshStateFromServer(core, { notify: false })
    expect(core.state.executionTarget).toBeNull()
    expect(core.state.remote).toBeNull()
    expect(core.state.accessMode).toBe('full-access')
    expect(emitted).toContainEqual({ type: 'execution_target_updated', executionTarget: null, remote: null, accessMode: 'full-access', yoloMode: true })
  })

  it('P0-8: useSessionSshHeader subscribes to agent updates, syncs accessMode on disallowYolo, and ignores stale out-of-order responses', async () => {
    const listeners = new Set<(event: unknown) => void>()
    const agentState: { executionTarget: SshExecutionTarget | null; remote: SshRemoteInfo | null; accessMode: 'default' | 'full-access'; yoloMode: boolean } = {
      executionTarget: null, remote: null, accessMode: 'full-access', yoloMode: true,
    }
    const fakeAgent = {
      state: agentState,
      subscribeEvents: (fn: (event: unknown) => void) => { listeners.add(fn); return () => listeners.delete(fn) },
    }
    useAgentAccessModeStore.setState({ agentAccessMode: 'full-access' })

    let latestHeader: ReturnType<typeof useSessionSshHeader> | null = null
    function Harness() {
      latestHeader = useSessionSshHeader({ currentSessionId: 'sess-1', agent: fakeAgent }, undefined, false)
      return createElement('div', null, latestHeader.sshRemote?.hostName ?? 'local')
    }

    act(() => { root.render(createElement(Harness)) })
    expect(container.textContent).toBe('local')

    const sseTarget: SshExecutionTarget = { type: 'ssh', hostId: 'h-sse', remotePath: '/app' }
    const sseRemote = makeRemote({ hostId: 'h-sse', hostName: 'SSE Host', remotePath: '/app', disallowYolo: true })
    act(() => {
      Object.assign(agentState, { executionTarget: sseTarget, remote: sseRemote, accessMode: 'default', yoloMode: false })
      for (const fn of listeners) {
        fn({ type: 'execution_target_updated', executionTarget: sseTarget, remote: sseRemote, accessMode: 'default', yoloMode: false })
      }
    })
    expect(container.textContent).toBe('SSE Host')
    expect(latestHeader!.sshExecutionTarget).toEqual(sseTarget)
    expect(useAgentAccessModeStore.getState().agentAccessMode).toBe('default')

    let resolveFirst: ((value: Response) => void) | null = null
    let resolveSecond: ((value: Response) => void) | null = null
    let callNum = 0
    globalThis.fetch = vi.fn(() => {
      callNum += 1
      return new Promise<Response>((resolve) => {
        if (callNum === 1) resolveFirst = resolve
        else resolveSecond = resolve
      })
    }) as typeof fetch

    const p1 = latestHeader!.onChangeSshExecutionTarget!({ type: 'ssh', hostId: 'h-old', remotePath: '/old' })
    const p2 = latestHeader!.onChangeSshExecutionTarget!(null)

    await act(async () => {
      resolveSecond!(jsonResp({ sessionId: 'sess-1', executionTarget: null, remote: null, accessMode: 'full-access', yoloMode: true }))
      await p2
    })
    expect(container.textContent).toBe('local')
    expect(useAgentAccessModeStore.getState().agentAccessMode).toBe('full-access')

    await act(async () => {
      resolveFirst!(jsonResp({
        sessionId: 'sess-1',
        executionTarget: { type: 'ssh', hostId: 'h-old', remotePath: '/old' },
        remote: makeRemote({ hostId: 'h-old', hostName: 'Stale Old Host', remotePath: '/old' }),
        accessMode: 'default', yoloMode: false,
      }))
      await p1
    })
    expect(container.textContent).toBe('local')
    expect(latestHeader!.sshExecutionTarget).toBeNull()
    expect(useAgentAccessModeStore.getState().agentAccessMode).toBe('full-access')
  })

  it('P0-8 & P1-8: respondHostKeyChallenge removes challenge on 404, SshHostKeyDialog provides dismiss exit and resets error across challenges', async () => {
    useSshStore.setState({ pendingChallenges: [makeChallenge({ challengeId: 'ch-expired' })] })
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResp({ error: 'Challenge not found' }, 404)) as typeof fetch
    await useSshStore.getState().respondHostKeyChallenge('ch-expired', true)
    expect(useSshStore.getState().pendingChallenges).toEqual([])

    useSshStore.setState({
      pendingChallenges: [makeChallenge({ challengeId: 'ch-a', host: '10.0.0.1' }), makeChallenge({ challengeId: 'ch-b', host: '10.0.0.2' })],
    })
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResp({ error: 'Internal server error' }, 500)) as typeof fetch

    act(() => { root.render(createElement(SshHostKeyDialog)) })
    const trustBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sshHostKeyTrust'))!
    await act(async () => { trustBtn.click() })
    expect(container.textContent).toContain('Internal server error')

    const dismissBtn = container.querySelector('button[data-ssh-host-key-dismiss="true"]') as HTMLButtonElement | null
    expect(dismissBtn).not.toBeNull()
    act(() => { dismissBtn!.click() })

    expect(useSshStore.getState().pendingChallenges.map((c) => c.challengeId)).toEqual(['ch-b'])
    expect(container.textContent).toContain('10.0.0.2')
    expect(container.textContent).not.toContain('Internal server error')
  })

  it('P1-8: ssh-store clears loading when loadHosts is superseded by mutation, and never overwrites fresher SSE status with stale HTTP snapshot', async () => {
    let resolveSlowLoad: ((value: Response) => void) | null = null
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/ssh/hosts' && (!init?.method || init.method === 'GET')) {
        return new Promise<Response>((resolve) => { resolveSlowLoad = resolve })
      }
      if (url === '/api/ssh/hosts' && init?.method === 'POST') {
        return Promise.resolve(jsonResp({ host: makeHost({ id: 'h-created', name: 'Created' }) }, 201))
      }
      return Promise.resolve(jsonResp({}))
    }) as typeof fetch

    const slowLoad = useSshStore.getState().loadHosts()
    expect(useSshStore.getState().loading).toBe(true)

    await useSshStore.getState().createHost({ name: 'Created', host: '10.0.0.11', username: 'ops', authType: 'agent' })
    expect(useSshStore.getState().loading).toBe(false)

    resolveSlowLoad!(jsonResp({ hosts: [makeHost({ id: 'h-stale' })], statuses: {}, secretStorageMode: 'memory' }))
    await slowLoad
    expect(useSshStore.getState().loading).toBe(false)

    useSshStore.getState().reset()
    let resolveStatusLoad: ((value: Response) => void) | null = null
    globalThis.fetch = vi.fn(() => new Promise<Response>((resolve) => { resolveStatusLoad = resolve })) as typeof fetch

    const loadPromise = useSshStore.getState().loadHosts()
    useSshStore.getState().applyStatus(makeStatus('h1', 'ready', 'daemon ready'))
    resolveStatusLoad!(jsonResp({
      hosts: [makeHost({ id: 'h1' }), makeHost({ id: 'h2' })],
      statuses: { h1: makeStatus('h1', 'connecting', 'stale snapshot'), h2: makeStatus('h2', 'disconnected', 'initial') },
      secretStorageMode: 'memory',
    }))
    await loadPromise

    expect(useSshStore.getState().statuses.h1.status).toBe('ready')
    expect(useSshStore.getState().statuses.h1.phase).toBe('daemon ready')
    expect(useSshStore.getState().statuses.h2.status).toBe('disconnected')
  })

  it('P1-8: SshHostFormDialog sends empty strings to clear optional paths, clears stale secrets on authType switch, and supports clearSecret', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const editingHost = makeHost({
      id: 'h-edit', authType: 'password', privateKeyPath: '~/.ssh/id_old', defaultRemotePath: '/srv/old', hasSavedSecret: true,
    })

    act(() => {
      root.render(createElement(SshHostFormDialog, {
        open: true, editingHost, allHosts: [editingHost], onClose: vi.fn(), onSubmit,
      }))
    })

    act(() => { setNativeValue(container.querySelector('input[type="password"]') as HTMLInputElement, 'typed-password') })
    act(() => { setNativeValue(container.querySelector('select') as HTMLSelectElement, 'agent') })

    const textInputs = Array.from(container.querySelectorAll('input[type="text"]')) as HTMLInputElement[]
    act(() => {
      setNativeValue(textInputs.find((el) => el.value === '~/.ssh/id_old')!, '')
      setNativeValue(textInputs.find((el) => el.value === '/srv/old')!, '')
    })

    const clearSecretCheckbox = container.querySelector('input[data-ssh-clear-secret="true"]') as HTMLInputElement | null
    expect(clearSecretCheckbox).not.toBeNull()
    act(() => { clearSecretCheckbox!.click() })

    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const [payload, editingId] = onSubmit.mock.calls[0]
    expect(editingId).toBe('h-edit')
    expect(payload.privateKeyPath).toBe('')
    expect(payload.defaultRemotePath).toBe('')
    expect(payload.password).toBeUndefined()
    expect(payload.passphrase).toBeUndefined()
    expect(payload.clearSecret).toBe(true)
    const serialized = JSON.parse(JSON.stringify(payload))
    expect(serialized.privateKeyPath).toBe('')
    expect(serialized.defaultRemotePath).toBe('')
  })

  it('P1-8: SshRemoteDirectoryDialog sets initial loading, scopes initialRemotePath to initialHostId, and guards mkdir against host switch race', async () => {
    useSshStore.setState({
      hosts: [
        makeHost({ id: 'h1', name: 'Host A', defaultRemotePath: '/home/a' }),
        makeHost({ id: 'h2', name: 'Host B', defaultRemotePath: '/home/b' }),
      ],
      statuses: {}, loaded: true, loadHosts: vi.fn().mockResolvedValue(undefined),
    })

    let resolveInitialDir: ((value: Response) => void) | null = null
    let resolveMkdir: ((value: Response) => void) | null = null
    const requestedUrls: string[] = []
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/hosts/h1/directories') && !resolveInitialDir) {
        return new Promise<Response>((resolve) => { resolveInitialDir = resolve })
      }
      if (url.includes('/hosts/h1/mkdir') && init?.method === 'POST') {
        return new Promise<Response>((resolve) => { resolveMkdir = resolve })
      }
      if (url.includes('/hosts/h2/directories')) {
        return Promise.resolve(jsonResp({
          hostId: 'h2', currentPath: '/home/b', parentPath: '/home', homedir: '/home/b',
          directories: [{ name: 'b-proj', path: '/home/b/b-proj' }],
        }))
      }
      return Promise.resolve(jsonResp({ hostId: 'h1', currentPath: '/custom/a/newdir', parentPath: '/custom/a', homedir: '/home/a', directories: [] }))
    }) as typeof fetch

    act(() => {
      root.render(createElement(SshRemoteDirectoryDialog, {
        open: true, mode: 'session', initialHostId: 'h1', initialRemotePath: '/custom/a', onClose: vi.fn(), onConfirm: vi.fn(),
      }))
    })

    const refreshBtn = Array.from(container.querySelectorAll('button')).find((b) => b.querySelector('.animate-spin'))
    expect(refreshBtn).toBeDefined()
    expect(refreshBtn!.disabled).toBe(true)
    expect(requestedUrls[0]).toContain('/hosts/h1/directories?path=%2Fcustom%2Fa')

    await act(async () => {
      resolveInitialDir!(jsonResp({ hostId: 'h1', currentPath: '/custom/a', parentPath: '/custom', homedir: '/home/a', directories: [] }))
    })
    await flushMicrotasks()

    act(() => { Array.from(container.querySelectorAll('button')).find((b) => b.title === 'sshNewDirectory')!.click() })
    const newDirInput = Array.from(container.querySelectorAll('input[type="text"]'))
      .find((el) => el.getAttribute('placeholder') === 'sshNewDirectoryPlaceholder') as HTMLInputElement
    act(() => { setNativeValue(newDirInput, 'newdir') })
    act(() => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'create')!.click() })
    expect(resolveMkdir).not.toBeNull()

    await act(async () => { setNativeValue(container.querySelector('select') as HTMLSelectElement, 'h2') })
    await flushMicrotasks()

    const h2Call = requestedUrls.find((u) => u.includes('/hosts/h2/directories'))
    expect(h2Call).toContain('path=%2Fhome%2Fb')
    expect(h2Call).not.toContain('%2Fcustom%2Fa')

    await act(async () => { resolveMkdir!(jsonResp({ path: '/custom/a/newdir' }, 201)) })
    await flushMicrotasks()
    expect(container.textContent).toContain('b-proj')
    expect(requestedUrls.some((u) => u.includes('newdir'))).toBe(false)
  })

  it('P1-8: SessionSshTargetBadge resets menuOpen and actionError when target or session changes', async () => {
    useSshStore.setState({
      hosts: [makeHost({ id: 'h1', name: 'Host 1' })],
      statuses: { h1: makeStatus('h1', 'error') },
      loaded: true, connectHost: vi.fn().mockRejectedValue(new Error('dial timeout')),
    })
    const remote1 = makeRemote({ hostId: 'h1', hostName: 'Host 1', remotePath: '/srv/a' })

    act(() => { root.render(createElement(SessionSshTargetBadge, { remote: remote1, canSwitch: true, onChangeTarget: vi.fn() })) })
    act(() => { container.querySelector('button')!.click() })
    await act(async () => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sshConnect'))!.click() })
    expect(container.textContent).toContain('dial timeout')

    act(() => { root.render(createElement(SessionSshTargetBadge, { remote: remote1, canSwitch: true, onChangeTarget: vi.fn() })) })
    expect(container.textContent).not.toContain('dial timeout')
    expect(container.textContent).not.toContain('sshManageHosts')

    act(() => { container.querySelector('button')!.click() })
    expect(container.textContent).not.toContain('dial timeout')
  })

  it('P2-5: ProjectDirectoryPicker closes inner SSH picker first on Escape and resets sshPickerOpen when outer closes', async () => {
    useSshStore.setState({ hosts: [], statuses: {}, loaded: true, loadHosts: vi.fn().mockResolvedValue(undefined) })
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/filesystem/roots')) return Promise.resolve(jsonResp({ roots: [{ name: 'Home', path: '/home/user' }] }))
      if (url.includes('/api/filesystem/directories')) return Promise.resolve(jsonResp({ path: '/home/user', parent: '/home', directories: [] }))
      return Promise.resolve(jsonResp({}))
    }) as typeof fetch

    const onOpenChange = vi.fn()
    act(() => { root.render(createElement(ProjectDirectoryPicker, { open: true, onOpenChange, onSelect: vi.fn().mockResolvedValue(undefined) })) })
    await flushMicrotasks()

    const addRemoteBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('sshAddRemoteProject'))!
    act(() => { addRemoteBtn.click() })
    expect(container.querySelector('[role="dialog"]')).not.toBeNull()

    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(container.querySelector('[role="dialog"]')).toBeNull()

    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onOpenChange).toHaveBeenCalledWith(false)

    act(() => { addRemoteBtn.click() })
    expect(container.querySelector('[role="dialog"]')).not.toBeNull()

    act(() => { root.render(createElement(ProjectDirectoryPicker, { open: false, onOpenChange, onSelect: vi.fn().mockResolvedValue(undefined) })) })
    act(() => { root.render(createElement(ProjectDirectoryPicker, { open: true, onOpenChange, onSelect: vi.fn().mockResolvedValue(undefined) })) })
    await flushMicrotasks()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })
})
