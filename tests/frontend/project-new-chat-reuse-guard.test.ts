import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Model } from '@earendil-works/pi-ai'
import { useChatActions } from '../../src/hooks/useChatActions'
import { DeferredSessionAgent } from '../../src/lib/deferred-session-agent'

vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
}))

vi.mock('@/lib/pi-chat', () => ({ initializePiStorage: vi.fn() }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const useChatActionsSource = readFileSync(new URL('../../src/hooks/useChatActions.ts', import.meta.url), 'utf8')

function project(id: string) {
  return { id, name: `Project ${id}`, path: `/workspace/${id}`, lastOpenedAt: '' }
}

function createProjectBlankAgent(projectId: string) {
  return new DeferredSessionAgent({
    scope: 'project',
    project: project(projectId),
    model: { provider: 'custom', id: 'test-model' } as Model<Api>,
    thinkingLevel: 'off',
    yoloMode: false,
    createAgent: vi.fn(),
  })
}

function useChatActionsHarness(options: {
  agent: DeferredSessionAgent
  activeProject: ReturnType<typeof project> | undefined
  chatScope: 'global' | 'project'
}) {
  const startDeferredSession = vi.fn(async () => {})
  const switchActiveProject = vi.fn(async (projectId: string) => project(projectId))
  const actions = useChatActions({
    storageRef: { current: null },
    activeModelRef: { current: { provider: 'custom', id: 'test-model' } },
    activeProjectRef: { current: options.activeProject },
    currentChatScopeRef: { current: options.chatScope },
    currentSessionIdRef: { current: undefined },
    taskMapRef: { current: new Map() },
    agentRef: { current: options.agent },
    startDeferredSession,
    createAgent: vi.fn(),
    syncSessionUI: vi.fn(),
    setChatPanelRevision: vi.fn(),
    refreshSessions: vi.fn(),
    needsModelSetup: false,
    setNeedsModelSetup: vi.fn(),
    switchActiveProject,
    closeWorkspacePage: vi.fn(),
    setRestoredDraft: vi.fn(),
  } as unknown as Parameters<typeof useChatActions>[0])
  return { actions, startDeferredSession, switchActiveProject }
}

describe('project new chat reuse guard', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      location: { href: 'http://localhost/?session=abc' },
      history: { replaceState: vi.fn() },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('validates the deferred agent project binding inside the reusable check (source contract)', () => {
    const startNewProjectChatSource = useChatActionsSource.slice(
      useChatActionsSource.indexOf('const startNewProjectChat = useCallback'),
      useChatActionsSource.indexOf('const rollbackFromMessage = useCallback'),
    )
    const instanceofIndex = startNewProjectChatSource.indexOf('currentAgent instanceof DeferredSessionAgent')
    const projectBindingIndex = startNewProjectChatSource.indexOf('currentAgent.project?.id === nextProject.id')

    expect(startNewProjectChatSource).toContain('const reusableBlankSession = matchesCurrentProject')
    expect(projectBindingIndex, 'reusable check must verify the agent project binding').toBeGreaterThan(instanceofIndex)
    expect(projectBindingIndex).toBeLessThan(startNewProjectChatSource.indexOf('if (reusableBlankSession)'))
  })

  it('does not reuse a blank deferred session bound to a different project than the target', async () => {
    const projectC = project('project-c')
    const agent = createProjectBlankAgent('project-b')
    const { actions, startDeferredSession, switchActiveProject } = useChatActionsHarness({
      agent,
      activeProject: projectC,
      chatScope: 'project',
    })

    const result = await actions.startNewProjectChat(projectC)

    expect(result).toBe('created')
    expect(startDeferredSession).toHaveBeenCalledWith({ scope: 'project', project: projectC })
    expect(switchActiveProject).not.toHaveBeenCalled()
  })

  it('still reuses a blank deferred session bound to the same project', async () => {
    const projectC = project('project-c')
    const agent = createProjectBlankAgent('project-c')
    const { actions, startDeferredSession } = useChatActionsHarness({
      agent,
      activeProject: projectC,
      chatScope: 'project',
    })

    const result = await actions.startNewProjectChat(projectC)

    expect(result).toBe('reused')
    expect(startDeferredSession).not.toHaveBeenCalled()
  })
})
