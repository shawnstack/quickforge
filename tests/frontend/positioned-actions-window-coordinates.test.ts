import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatActions } from '../../src/hooks/useChatActions'
import { QUICKFORGE_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'

vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
}))
vi.mock('@/lib/pi-chat', () => ({ initializePiStorage: vi.fn() }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const SESSION_ID = 'sess-windowed'
const OFFSET = 1000

type WindowedHarnessOptions = {
  window: unknown[]
  offset?: number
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
      const window = [
        ...Array.from({ length: 198 }, (_, i) => (i % 2 ? assistantMessage(`a${i}`) : userMessage(`q${i}`))),
        userMessage('last question'),
        assistantMessage('last answer'),
      ]
      const { actions, agent } = useWindowedActionsHarness({ window })

      await actions.retryFromMessage(1198)

      expect(agent.continue).toHaveBeenCalledTimes(1)
      expect(agent.continue).toHaveBeenCalledWith(undefined, { fromSeq: 1198 })
      expect(agent.trimTrailingMessages).toHaveBeenCalledWith(1199)
    })

    it('retries a failed turn by appending a continuation and keeping the history', async () => {
      const window = [userMessage('q'), assistantMessage('boom', 'error', 'upstream failed')]
      const { actions, agent } = useWindowedActionsHarness({ window })

      await actions.retryFromMessage(OFFSET)

      expect(agent.continue).toHaveBeenCalledTimes(1)
      const [message] = agent.continue.mock.calls[0] as [{ role: string; content: string }]
      expect(message).toMatchObject({ role: 'user', content: 'errorContinueMessage' })
      expect(agent.trimTrailingMessages).not.toHaveBeenCalled()
    })

    it('loads the older page first when the target turn is before the local window', async () => {
      const window = [userMessage('tail question'), assistantMessage('tail answer')]
      const older = [userMessage('old question'), assistantMessage('old answer')]
      const holder: { agent?: { state: { messages: unknown[] }; messageOffset: number } } = {}
      const ensureMessagesLoaded = vi.fn(async () => {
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

      expect(agent.rollback).toHaveBeenCalledWith(OFFSET + 2)
      expect(setRestoredDraft).toHaveBeenCalledWith(expect.objectContaining({ text: 'q2' }))
    })

    it('resolves an assistant-row click back to the user message that started the turn', async () => {
      const window = [userMessage('q1', 101), assistantMessage('a1'), userMessage('q2', 102), assistantMessage('a2')]
      const { actions, agent, setRestoredDraft } = useWindowedActionsHarness({ window })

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
      const window = [userMessage('hello'), assistantMessage('hi'), userMessage('next'), assistantMessage('ok')]
      const { actions, agent } = useWindowedActionsHarness({ window, offset: 0 })

      const rolled = await actions.rollbackForResend(0)

      expect(rolled).toBe(true)
      expect(agent.rollback).toHaveBeenCalledWith(0)
    })
  })
})
