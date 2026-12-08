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
// 只需要一个能被 `instanceof ServerAgent` 识别、且带 sessionId 的最小替身；
// 真实的租约头 / 拦截行为在 server-agent-session-lease.test.ts 里断言。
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

    // 写请求必须走 agent：由它携带会话写租约头。退回「hook 里直接 fetch」时，
    // 请求不带客户端头，主面板持有的租约会让服务端一律 409。
    expect(agent.renameSession).toHaveBeenCalledWith('New name')
    expect(fetchSpy).not.toHaveBeenCalled()
    // 标题以服务端为准（`title_updated` 事件广播回来），hook 不得自己写本地存储。
    expect(env.storageSet).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('propagates a server rejection so the caller can surface it', async () => {
    const agent = new ServerAgent(SESSION_ID)
    agent.renameSession.mockRejectedValue(new Error('Failed to rename session: HTTP 400'))
    const env = useRenameEnv({ agent })

    // 吞掉错误 = 界面毫无提示，用户只看到「点了没反应」。
    await expect(env.actions.renameSession(SESSION_ID, 'Old name')).rejects.toThrow('HTTP 400')
    expect(env.storageSet).not.toHaveBeenCalled()
  })

  it('does nothing when the current agent is not this session', async () => {
    const agent = new ServerAgent('other-session')
    const env = useRenameEnv({ agent })

    await env.actions.renameSession(SESSION_ID, 'Old name')

    // 切换会话的窗口里弹窗还开着：此时不能用另一个会话的身份去改名。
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

    // 同名不发请求：服务端会把它当成一次「手动改名」，作废在途的 AI 自动标题。
    expect(agent.renameSession).not.toHaveBeenCalled()
    expect(env.storageSet).not.toHaveBeenCalled()
  })
})
