import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({
  useCallback<T>(callback: T) {
    return callback
  },
}))
vi.mock('@/lib/pi-chat', () => ({ initializePiStorage: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/components/ui/prompt-dialog', () => ({ showPrompt: vi.fn() }))
vi.mock('@/lib/agent-task-retention', () => ({ disposeAgentTask: vi.fn() }))
vi.mock('@/lib/server-agent', () => ({
  ServerAgent: class {
    sessionId: string
    renameSession: ReturnType<typeof vi.fn>
    constructor(sessionId: string) {
      this.sessionId = sessionId
      this.renameSession = vi.fn(async () => true)
    }
  },
}))

import { showPrompt } from '@/components/ui/prompt-dialog'
import { ServerAgent } from '@/lib/server-agent'
import { useSessionActions } from '../../src/hooks/useSessionActions'

const SESSION_ID = 'session-1'

function useRenameEnv(options: { agent?: ServerAgent | null } = {}) {
  const storageSet = vi.fn()
  const storageRef = { current: { backend: { set: storageSet } } }
  const agentRef = { current: options.agent ?? null }
  const actions = useSessionActions({
    storageRef: storageRef as never,
    taskMapRef: { current: new Map() } as never,
    currentSessionIdRef: { current: SESSION_ID } as never,
    agentRef: agentRef as never,
    loadAgentSession: vi.fn() as never,
    refreshSessions: vi.fn(async () => undefined),
    removeSession: vi.fn(),
    notifySessionsChanged: vi.fn(),
    closeWorkspacePage: vi.fn(),
    startNewGlobalChat: vi.fn(async () => undefined),
  })
  return { actions, storageSet }
}

describe('useSessionActions.renameSession', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(showPrompt).mockResolvedValue('New name')
  })

  it('sends the rename through the current agent, not a bare fetch', async () => {
    const agent = new ServerAgent(SESSION_ID)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const env = useRenameEnv({ agent })

    await env.actions.renameSession(SESSION_ID, 'Old name')

    expect(agent.renameSession).toHaveBeenCalledWith('New name')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(env.storageSet).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('propagates a server rejection so the caller can surface it', async () => {
    const agent = new ServerAgent(SESSION_ID)
    agent.renameSession.mockRejectedValue(new Error('Failed to rename session: HTTP 400'))
    const env = useRenameEnv({ agent })

    await expect(env.actions.renameSession(SESSION_ID, 'Old name')).rejects.toThrow('HTTP 400')
    expect(env.storageSet).not.toHaveBeenCalled()
  })

  it('does nothing when the current agent is not this session', async () => {
    const agent = new ServerAgent('other-session')
    const env = useRenameEnv({ agent })

    await env.actions.renameSession(SESSION_ID, 'Old name')

    expect(agent.renameSession).not.toHaveBeenCalled()
    expect(env.storageSet).not.toHaveBeenCalled()
  })

  it('does nothing when no agent is mounted', async () => {
    const env = useRenameEnv({ agent: null })

    await expect(env.actions.renameSession(SESSION_ID, 'Old name')).resolves.toBeUndefined()
    expect(env.storageSet).not.toHaveBeenCalled()
  })

  it('keeps the title unchanged when the prompt is cancelled', async () => {
    vi.mocked(showPrompt).mockResolvedValueOnce(null)
    const agent = new ServerAgent(SESSION_ID)
    const env = useRenameEnv({ agent })

    await env.actions.renameSession(SESSION_ID, 'Old name')

    expect(agent.renameSession).not.toHaveBeenCalled()
    expect(env.storageSet).not.toHaveBeenCalled()
  })

  it('keeps the title unchanged when the entered name equals the current one', async () => {
    vi.mocked(showPrompt).mockResolvedValueOnce('Old name')
    const agent = new ServerAgent(SESSION_ID)
    const env = useRenameEnv({ agent })

    await env.actions.renameSession(SESSION_ID, 'Old name')

    expect(agent.renameSession).not.toHaveBeenCalled()
    expect(env.storageSet).not.toHaveBeenCalled()
  })
})
