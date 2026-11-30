import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatActions } from '../../src/hooks/useChatActions'
import { QUICKFORGE_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'

/**
 * 回归：按位置的动作（重试 / 回滚 / 就地编辑 / 分叉）在**窗口态**下必须正确。
 *
 * 按需分页后本地 `state.messages` 可能只是会话尾部窗口（`messageOffset > 0`），
 * 而行上 `data-message-index` 是会话绝对 seq。旧实现把绝对 seq 当本地下标用：
 * 长会话里点「重试」越界静默返回（界面停在「正在重试…」、实际零请求），回滚
 * 则截错轮、草稿回填成别的消息。
 *
 * 判据：把实现换回「直接拿入参当本地数组下标」，这里每一条都必须变红。
 */
vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
}))
vi.mock('@/lib/pi-chat', () => ({ initializePiStorage: vi.fn() }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const SESSION_ID = 'sess-windowed'
/** 会话共 1200 条，本地只持有尾部 [1000, 1200)。 */
const OFFSET = 1000

type WindowedHarnessOptions = {
  /** 本地窗口里的消息。 */
  window: unknown[]
  /** `messageOffset`：本地 `window[0]` 的会话绝对 seq。 */
  offset?: number
  /** `ensureMessagesLoaded(seq)` 的行为；缺省 = 目标已在本地。 */
  ensureMessagesLoaded?: (seq: number) => Promise<boolean>
}

function userMessage(text: string, timestamp = 0) {
  return { role: 'user' as const, content: text, timestamp }
}

function assistantMessage(text: string, stopReason?: 'error', errorMessage?: string) {
  return {
    role: 'assistant' as const,
    content: [{ type: 'text' as const, text }],
    timestamp: 1,
    ...(stopReason ? { stopReason, errorMessage } : {}),
  }
}

function useWindowedActionsHarness(options: WindowedHarnessOptions) {
  const offset = options.offset ?? OFFSET
  const agent = {
    sessionId: SESSION_ID,
    messageOffset: offset,
    state: {
      messages: options.window,
      isStreaming: false,
      model: { provider: 'custom', id: 'test-model' },
      thinkingLevel: 'off',
    },
    ensureMessagesLoaded: vi.fn(options.ensureMessagesLoaded ?? (async () => true)),
    continue: vi.fn(async () => {}),
    rollback: vi.fn(async () => ({ session: { messages: [] } })),
    trimTrailingMessages: vi.fn(),
    dispose: vi.fn(),
  }
  const task = { sessionId: SESSION_ID, agent, title: 't', scope: 'global', unsubscribe: vi.fn() }
  const setRestoredDraft = vi.fn()
  const actions = useChatActions({
    activeModelRef: { current: { provider: 'custom', id: 'test-model' } },
    activeProjectRef: { current: undefined },
    currentChatScopeRef: { current: 'global' },
    currentSessionIdRef: { current: SESSION_ID },
    taskMapRef: { current: new Map([[SESSION_ID, task]]) },
    agentRef: { current: agent },
    startDeferredSession: vi.fn(),
    createAgent: vi.fn(async () => agent),
    syncSessionUI: vi.fn(async () => {}),
    setChatPanelRevision: vi.fn(),
    refreshSessions: vi.fn(async () => {}),
    capabilities: QUICKFORGE_CHAT_CAPABILITIES,
    needsModelSetup: false,
    setNeedsModelSetup: vi.fn(),
    switchActiveProject: vi.fn(),
    closeWorkspacePage: vi.fn(),
    setRestoredDraft,
  } as unknown as Parameters<typeof useChatActions>[0])
  return { actions, agent, setRestoredDraft }
}

describe('positioned actions in a tail-window conversation', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('retry', () => {
    it('retries the last user message by its absolute seq even though it exceeds the local array', async () => {
      // 本地尾窗：最后一条用户消息的绝对 seq = 1000 + 199 = 1199 ≥ 本地长度 200。
      // 旧实现在 `messageIndex >= messages.length` 处静默 return，零请求。
      const window = [
        ...Array.from({ length: 198 }, (_, i) => (i % 2 ? assistantMessage(`a${i}`) : userMessage(`q${i}`))),
        userMessage('last question'),
        assistantMessage('last answer'),
      ]
      const { actions, agent } = useWindowedActionsHarness({ window })

      await actions.retryFromMessage(1198)

      expect(agent.continue).toHaveBeenCalledTimes(1)
      // 请求必须带上被点那一轮的绝对 seq，服务端才知道截到哪一轮。
      expect(agent.continue).toHaveBeenCalledWith(undefined, { fromSeq: 1198 })
      // 乐观截断按绝对 seq 表达：保留 seq < 1199。
      expect(agent.trimTrailingMessages).toHaveBeenCalledWith(1199)
    })

    it('retries a failed turn by appending a continuation and keeping the history', async () => {
      const window = [userMessage('q'), assistantMessage('boom', 'error', 'upstream failed')]
      const { actions, agent } = useWindowedActionsHarness({ window })

      // 被点的是窗口里第一条（绝对 seq = OFFSET）。
      await actions.retryFromMessage(OFFSET)

      expect(agent.continue).toHaveBeenCalledTimes(1)
      const [message] = agent.continue.mock.calls[0] as [{ role: string; content: string }]
      expect(message).toMatchObject({ role: 'user', content: 'errorContinueMessage' })
      // 失败轮不截断：已跑过的工具调用要留在上下文里。
      expect(agent.trimTrailingMessages).not.toHaveBeenCalled()
    })

    it('loads the older page first when the target turn is before the local window', async () => {
      // 读者翻到过更早的历史后又停在了尾部窗口，点的是一条已被逐出的消息。
      const window = [userMessage('tail question'), assistantMessage('tail answer')]
      const older = [userMessage('old question'), assistantMessage('old answer')]
      const holder: { agent?: { state: { messages: unknown[] }; messageOffset: number } } = {}
      const ensureMessagesLoaded = vi.fn(async () => {
        // 模拟 agent 取页后的状态：头部接上更早的历史，窗口起点随之前移。
        if (holder.agent) {
          holder.agent.state.messages = [...older, ...window]
          holder.agent.messageOffset = OFFSET - older.length
        }
        return true
      })
      const { actions, agent } = useWindowedActionsHarness({ window, ensureMessagesLoaded })
      holder.agent = agent

      await actions.retryFromMessage(OFFSET - 2)

      expect(agent.ensureMessagesLoaded).toHaveBeenCalledWith(OFFSET - 2)
      expect(agent.continue).toHaveBeenCalledWith(undefined, { fromSeq: OFFSET - 2 })
      // 换算以取页**之后**的窗口起点为准：保留 seq < OFFSET - 1。
      expect(agent.trimTrailingMessages).toHaveBeenCalledWith(OFFSET - 1)
    })

    it('tells the user instead of silently doing nothing when the history cannot be loaded', async () => {
      const { showAlert } = await import('@/components/ui/confirm-dialog')
      const window = [userMessage('tail question')]
      const { actions, agent } = useWindowedActionsHarness({
        window,
        ensureMessagesLoaded: async () => false,
      })

      await actions.retryFromMessage(3)

      expect(agent.continue).not.toHaveBeenCalled()
      expect(showAlert).toHaveBeenCalledWith('historyUnavailable')
    })

    it('does not send anything when the seq points at a non-user message', async () => {
      const window = [userMessage('q'), assistantMessage('a')]
      const { actions, agent } = useWindowedActionsHarness({ window })

      await actions.retryFromMessage(OFFSET + 1)

      expect(agent.continue).not.toHaveBeenCalled()
    })
  })

  describe('rollback', () => {
    it('sends the clicked absolute seq to the server unchanged and restores the right draft', async () => {
      const window = [
        userMessage('q1', 101), assistantMessage('a1'),
        userMessage('q2', 102), assistantMessage('a2'),
      ]
      const { actions, agent, setRestoredDraft } = useWindowedActionsHarness({ window })

      await actions.rollbackFromMessage(OFFSET + 2)

      // 请求体必须是绝对 seq 本身：旧实现在 agent 层再加一次 offset，
      // 服务端收到 2002 被 clamp 到末尾，等于把最后一整轮删掉。
      expect(agent.rollback).toHaveBeenCalledWith(OFFSET + 2)
      // 回填到输入框的草稿必须是被点的那条，而不是偏后 offset 条的别的消息。
      expect(setRestoredDraft).toHaveBeenCalledWith(expect.objectContaining({ text: 'q2' }))
    })

    it('resolves an assistant-row click back to the user message that started the turn', async () => {
      const window = [userMessage('q1', 101), assistantMessage('a1'), userMessage('q2', 102), assistantMessage('a2')]
      const { actions, agent, setRestoredDraft } = useWindowedActionsHarness({ window })

      // 点在第二条回答上：回滚到它所属的那一轮 = q2。
      await actions.rollbackFromMessage(OFFSET + 3)

      expect(setRestoredDraft).toHaveBeenCalledWith(expect.objectContaining({ text: 'q2' }))
      expect(agent.rollback).toHaveBeenCalledTimes(1)
    })

    it('does not touch the server when the clicked message is not loadable', async () => {
      const { actions, agent } = useWindowedActionsHarness({
        window: [userMessage('tail')],
        ensureMessagesLoaded: async () => false,
      })

      const rolled = await actions.rollbackForResend(5)

      expect(rolled).toBe(false)
      expect(agent.rollback).not.toHaveBeenCalled()
    })

    it('edit-and-resend keeps working when the local window is the whole conversation', async () => {
      // offset = 0 时绝对 seq 就是本地下标：短会话行为不变。
      const window = [userMessage('hello'), assistantMessage('hi'), userMessage('next'), assistantMessage('ok')]
      const { actions, agent } = useWindowedActionsHarness({ window, offset: 0 })

      const rolled = await actions.rollbackForResend(0)

      expect(rolled).toBe(true)
      expect(agent.rollback).toHaveBeenCalledWith(0)
    })
  })
})
