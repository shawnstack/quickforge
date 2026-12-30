// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Model } from '@earendil-works/pi-ai'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import { useNewChatEmptyState } from '@/hooks/useNewChatEmptyState'
import { ProjectDirectoryPicker } from '@/components/project-directory-picker'
import { SshHostsSettingsTab } from '@/components/settings/tabs/SshHostsSettingsTab'
import { applySshSettingsValue, DEFAULT_SSH_SETTINGS } from '@/lib/ssh-settings'
import { useProjectStore } from '@/stores/project-store'
import { useSshStore } from '@/stores/ssh-store'
import { useUIStore } from '@/stores/ui-store'
import type { ProjectInfo } from '@/lib/types'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const controllerSource = readFileSync(
  path.resolve(process.cwd(), 'src/components/app/useAppSessionController.ts'),
  'utf8',
)
const viewPropsSource = readFileSync(
  path.resolve(process.cwd(), 'src/components/app/app-view-props.ts'),
  'utf8',
)

const jsonResp = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function makeProject(id: string, extra: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    id,
    name: `Project ${id}`,
    path: `D:/work/${id}`,
    lastOpenedAt: '2026-12-30T00:00:00.000Z',
    ...extra,
  }
}

function makeDeferredAgent(scope: 'global' | 'project', project?: ProjectInfo) {
  return new DeferredSessionAgent({
    scope,
    project,
    model: { provider: 'custom', id: 'test-model' } as Model<Api>,
    thinkingLevel: 'off',
    yoloMode: false,
    createAgent: vi.fn(),
  })
}

describe('auto switch to new project chat after adding a project', () => {
  const originalFetch = globalThis.fetch
  const originalLoadHosts = useSshStore.getState().loadHosts
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applySshSettingsValue({ enabled: true })
    useSshStore.setState({ loadHosts: originalLoadHosts })
    useSshStore.getState().reset()
    useProjectStore.setState({ activeProject: undefined, projects: [] })
    useUIStore.setState({
      settingsDialogOpen: false,
      botMode: false,
      workbenchOpen: false,
      openProjectChatRequest: null,
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    applySshSettingsValue(DEFAULT_SSH_SETTINGS)
    useSshStore.setState({ loadHosts: originalLoadHosts })
    useSshStore.getState().reset()
    useUIStore.setState({ openProjectChatRequest: null })
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('switches to the newly added project chat from an existing conversation and enables launcher', async () => {
    const newProject = makeProject('proj-new')
    const existingAgent = makeDeferredAgent('project', makeProject('proj-old'))
    const createdAgent = makeDeferredAgent('project', newProject)
    const agentRef = { current: existingAgent }
    const currentSessionIdRef = { current: 'sess-existing' as string | undefined }
    const startNewProjectChat = vi.fn(async () => {
      agentRef.current = createdAgent
      currentSessionIdRef.current = undefined
      return 'created' as const
    })

    let latestApi!: ReturnType<typeof useNewChatEmptyState>
    function Harness() {
      latestApi = useNewChatEmptyState({
        needsModelSetup: false,
        agent: existingAgent,
        agentRef,
        currentSessionIdRef,
        currentSessionId: 'sess-existing',
        chatScope: 'project',
        activeProject: newProject,
        startNewGlobalChat: vi.fn(async () => 'created' as const),
        startNewProjectChat,
        selectProjectDirectory: vi.fn(),
        createProjectInWorkspace: vi.fn(async () => newProject),
      })
      return null
    }

    act(() => { root.render(createElement(Harness)) })
    expect(latestApi.showNewChatEmptyState).toBe(false)

    let result: string | undefined
    await act(async () => {
      result = await latestApi.switchToAddedProjectChat(newProject)
    })

    expect(result).toBe('created')
    expect(startNewProjectChat).toHaveBeenCalledTimes(1)
    expect(startNewProjectChat).toHaveBeenCalledWith(newProject)
    expect(latestApi.taskLauncherAgent).toBe(createdAgent)
  })

  it('switches to the newly added project even after clearing the project in empty state', async () => {
    const newProject = makeProject('proj-added')
    const blankGlobalAgent = makeDeferredAgent('global')
    const blankProjectAgent = makeDeferredAgent('project', newProject)
    const agentRef = { current: blankGlobalAgent }
    const currentSessionIdRef = { current: undefined as string | undefined }
    const startNewGlobalChat = vi.fn(async () => 'reused' as const)
    const startNewProjectChat = vi.fn(async () => {
      agentRef.current = blankProjectAgent
      return 'created' as const
    })

    let latestApi!: ReturnType<typeof useNewChatEmptyState>
    function Harness() {
      latestApi = useNewChatEmptyState({
        needsModelSetup: false,
        agent: blankGlobalAgent,
        agentRef,
        currentSessionIdRef,
        currentSessionId: undefined,
        chatScope: 'global',
        activeProject: undefined,
        startNewGlobalChat,
        startNewProjectChat,
        selectProjectDirectory: vi.fn(),
        createProjectInWorkspace: vi.fn(async () => newProject),
      })
      return null
    }

    act(() => { root.render(createElement(Harness)) })
    await act(async () => { latestApi.handleClearEmptyStateProject() })

    let result: string | undefined
    await act(async () => {
      result = await latestApi.switchToAddedProjectChat(newProject)
    })

    expect(result).toBe('created')
    expect(startNewProjectChat).toHaveBeenCalledWith(newProject)
  })

  it('skips switching chat without alerting when needsModelSetup is true or project is a bot', async () => {
    const newProject = makeProject('proj-new')
    const botProject = makeProject('proj-bot', { kind: 'bot' })
    const blankAgent = makeDeferredAgent('global')
    const startNewProjectChat = vi.fn(async () => 'created' as const)

    let latestApi!: ReturnType<typeof useNewChatEmptyState>
    function Harness({ needsModelSetup }: { needsModelSetup: boolean }) {
      latestApi = useNewChatEmptyState({
        needsModelSetup,
        agent: blankAgent,
        agentRef: { current: blankAgent },
        currentSessionIdRef: { current: undefined },
        currentSessionId: undefined,
        chatScope: 'global',
        activeProject: undefined,
        startNewGlobalChat: vi.fn(async () => 'created' as const),
        startNewProjectChat,
        selectProjectDirectory: vi.fn(),
        createProjectInWorkspace: vi.fn(async () => newProject),
      })
      return null
    }

    act(() => { root.render(createElement(Harness, { needsModelSetup: true })) })
    expect(await latestApi.switchToAddedProjectChat(newProject)).toBe('cancelled')
    expect(startNewProjectChat).not.toHaveBeenCalled()

    act(() => { root.render(createElement(Harness, { needsModelSetup: false })) })
    expect(await latestApi.switchToAddedProjectChat(botProject)).toBe('cancelled')
    expect(startNewProjectChat).not.toHaveBeenCalled()
  })

  it('ProjectDirectoryPicker calls onProjectAdded after confirming an SSH remote project', async () => {
    const addedRemoteProject = makeProject('proj-ssh-picker', {
      name: 'app (Prod)',
      path: '/srv/app',
      remote: { type: 'ssh', hostId: 'h-1', remotePath: '/srv/app' },
    })
    useSshStore.setState({
      hosts: [{
        id: 'h-1', name: 'Prod', host: '10.0.0.10', port: 22, username: 'deploy', authType: 'agent',
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
      }],
      statuses: {},
      loaded: true,
      loading: false,
      loadHosts: vi.fn().mockResolvedValue(undefined),
    })

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/filesystem/roots') return Promise.resolve(jsonResp({ roots: [] }))
      if (url.startsWith('/api/filesystem/directories')) {
        return Promise.resolve(jsonResp({ path: 'D:/work', parent: 'D:/', directories: [] }))
      }
      if (url.includes('/hosts/h-1/directories')) {
        return Promise.resolve(jsonResp({
          hostId: 'h-1', currentPath: '/srv/app', parentPath: '/srv', homedir: '/home/deploy', directories: [],
        }))
      }
      if (url === '/api/project/ssh' && init?.method === 'POST') {
        return Promise.resolve(jsonResp({ project: addedRemoteProject, projects: [addedRemoteProject], workspaceRoot: '/srv/app' }))
      }
      return Promise.resolve(jsonResp({}))
    }) as typeof fetch

    const onOpenChange = vi.fn()
    const onProjectAdded = vi.fn(async () => {})

    act(() => {
      root.render(createElement(ProjectDirectoryPicker, {
        open: true,
        initialPath: 'D:/work',
        onOpenChange,
        onSelect: vi.fn(async () => {}),
        onProjectAdded,
      }))
    })
    await flushMicrotasks()

    const sshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('sshAddRemoteProject'),
    )!
    act(() => { sshBtn.click() })
    await flushMicrotasks()

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('sshAddRemoteProjectConfirm'),
    )!
    await act(async () => { confirmBtn.click() })
    await flushMicrotasks()

    expect(onProjectAdded).toHaveBeenCalledTimes(1)
    expect(onProjectAdded).toHaveBeenCalledWith(addedRemoteProject)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(useProjectStore.getState().activeProject?.id).toBe('proj-ssh-picker')
  })

  it('SshHostsSettingsTab requests opening the new project chat after adding a remote project', async () => {
    const addedRemoteProject = makeProject('proj-ssh-settings', {
      name: 'svc (Box)',
      path: '/srv/svc',
      remote: { type: 'ssh', hostId: 'h-2', remotePath: '/srv/svc' },
    })
    useUIStore.setState({ settingsDialogOpen: true })
    useSshStore.setState({
      hosts: [{
        id: 'h-2', name: 'Box', host: '10.0.0.11', port: 22, username: 'dev', authType: 'agent',
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
      }],
      statuses: {},
      loaded: true,
      loading: false,
      loadHosts: vi.fn().mockResolvedValue(undefined),
    })

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/hosts/h-2/directories')) {
        return Promise.resolve(jsonResp({
          hostId: 'h-2', currentPath: '/srv/svc', parentPath: '/srv', homedir: '/home/dev', directories: [],
        }))
      }
      if (url === '/api/project/ssh' && init?.method === 'POST') {
        return Promise.resolve(jsonResp({ project: addedRemoteProject, projects: [addedRemoteProject], workspaceRoot: '/srv/svc' }))
      }
      return Promise.resolve(jsonResp({}))
    }) as typeof fetch

    act(() => { root.render(createElement(SshHostsSettingsTab)) })
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('sshAddRemoteProject'),
    )!
    act(() => { addBtn.click() })
    await flushMicrotasks()

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('sshAddRemoteProjectConfirm'),
    )!
    await act(async () => { confirmBtn.click() })
    await flushMicrotasks()

    expect(useUIStore.getState().settingsDialogOpen).toBe(false)
    expect(useUIStore.getState().openProjectChatRequest?.project).toEqual(addedRemoteProject)
  })

  it('wires picker and openProjectChatRequest through the unified handleProjectAdded handler', () => {
    expect(viewPropsSource).toContain('onSelect: session.handleSelectProjectPathAndSwitch')
    expect(viewPropsSource).toContain('onProjectAdded: session.handleProjectAdded')
    expect(controllerSource).toContain('const handleSelectProjectPathAndSwitch = useCallback')
    expect(controllerSource).toContain('const handleProjectAdded = useCallback')
    expect(controllerSource).toContain('activeProjectRef.current = project')
    expect(controllerSource).toContain('if (needsModelSetup || isBotProject(project)) return')
    expect(controllerSource).toContain('if (uiStore.botMode) uiStore.setBotMode(false)')
    expect(controllerSource).toContain('await switchToAddedProjectChat(project)')
    expect(controllerSource).toContain('useUIStore.getState().clearOpenProjectChatRequest()')
  })
})
