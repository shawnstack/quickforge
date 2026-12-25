// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { QUICKFORGE_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import { MessageActionsContext, type MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'
import type { AssistantMessage as AssistantMessageType } from '../../src/components/chat/surface/ChatTypes'
import { createTurnErrorTracker } from '../../src/components/chat/panel-decoration/turn-error-state'
import { useChatSurfaceExtraProps } from '../../src/components/chat/panel-host/surface-props'
import type { MessageWithUsage } from '../../src/components/chat/chat-utils'
import { retryFailedPrompt } from '../../src/lib/server-agent/prompt-actions'
import type { ServerAgentCore } from '../../src/lib/server-agent/core'

function makeErrorAssistant(timestamp: number, extra: Record<string, unknown> = {}): AgentMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: '' }],
    api: 'openai-completions',
    provider: 'mock',
    model: 'mock-model',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'error',
    errorMessage: 'AI stream idle timeout after 60000ms',
    timestamp,
    ...extra,
  } as unknown as AgentMessage
}

function makeAssistantReply(text: string, timestamp: number): AssistantMessageType {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'mock',
    model: 'mock-model',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp,
  }
}

describe('turn error retry React flow (D-13 & D-14)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function renderList(messages: AgentMessage[], isStreaming: boolean, config: MessageActionsConfig) {
    act(() => {
      root.render(
        createElement(
          MessageActionsContext.Provider,
          { value: config },
          createElement(MessageList, { messages, isStreaming, enableNativeProcessFolding: true }),
        ),
      )
    })
  }

  function makeConfig(overrides: Partial<MessageActionsConfig> = {}): MessageActionsConfig {
    return {
      readOnly: false,
      historyActionsDisabled: false,
      allowRollback: true,
      allowRetry: true,
      disableFork: false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      onRetryAfterError: vi.fn(),
      onSwitchModel: vi.fn(),
      turnErrorTracker: createTurnErrorTracker(),
      ...overrides,
    }
  }

  it('D-13: escalates after a retried stream fails again and clears after a retried stream succeeds', async () => {
    const tracker = createTurnErrorTracker()
    const config = makeConfig({ turnErrorTracker: tracker })
    const user: AgentMessage = { role: 'user', content: 'hello', timestamp: 1000 }
    const error1 = makeErrorAssistant(2000)
    const error2 = makeErrorAssistant(3000)
    const error3 = makeErrorAssistant(5000)

    renderList([user, error1], false, config)
    expect(container.querySelector('.quickforge-error-escalate')).toBeNull()

    const retryButton = container.querySelector<HTMLButtonElement>('button[data-quickforge-action="error-retry"]')
    expect(retryButton).not.toBeNull()
    act(() => { retryButton!.click() })
    expect(container.querySelector('.quickforge-error-retrying')).not.toBeNull()

    renderList([user], true, config)
    renderList([user, error2], false, config)

    expect(container.querySelector('.quickforge-error-retrying')).toBeNull()
    expect(container.querySelector('.quickforge-error-escalate')).not.toBeNull()
    expect(container.querySelector('button[data-quickforge-action="error-switch-model"]')).not.toBeNull()

    const retryAgainButton = container.querySelector<HTMLButtonElement>('button[data-quickforge-action="error-retry"]')
    expect(retryAgainButton).not.toBeNull()
    act(() => { retryAgainButton!.click() })
    renderList([user], true, config)
    await act(async () => {
      root.render(
        createElement(
          MessageActionsContext.Provider,
          { value: config },
          createElement(MessageList, {
            messages: [user, makeAssistantReply('done', 4000) as unknown as AgentMessage],
            isStreaming: false,
            enableNativeProcessFolding: true,
          }),
        ),
      )
      await Promise.resolve()
    })

    const user2: AgentMessage = { role: 'user', content: 'next turn', timestamp: 4500 }
    await act(async () => {
      root.render(
        createElement(
          MessageActionsContext.Provider,
          { value: config },
          createElement(MessageList, {
            messages: [user, makeAssistantReply('done', 4000) as unknown as AgentMessage, user2, error3],
            isStreaming: false,
            enableNativeProcessFolding: true,
          }),
        ),
      )
      await Promise.resolve()
    })
    expect(container.querySelector('.quickforge-error-escalate')).toBeNull()
  })

  it('D-13: exits retrying and restores buttons when onRetryAfterError resolves false or rejects, even after a mid-flight re-render', async () => {
    for (const outcomeFactory of [
      () => new Promise<boolean>((resolve) => { queueMicrotask(() => resolve(false)) }),
      () => new Promise<boolean>((_resolve, reject) => { queueMicrotask(() => reject(new Error('network down'))) }),
    ]) {
      const tracker = createTurnErrorTracker()
      const onRetryAfterError = vi.fn(outcomeFactory)
      const config = makeConfig({ turnErrorTracker: tracker, onRetryAfterError })
      const user: AgentMessage = { role: 'user', content: 'hello', timestamp: 1000 }
      const error1 = makeErrorAssistant(2000)

      renderList([user, error1], false, config)
      const retryButton = container.querySelector<HTMLButtonElement>('button[data-quickforge-action="error-retry"]')
      expect(retryButton).not.toBeNull()

      act(() => { retryButton!.click() })
      expect(container.querySelector('.quickforge-error-retrying')).not.toBeNull()

      renderList([user, error1], false, { ...config })
      expect(container.querySelector('.quickforge-error-retrying')).not.toBeNull()

      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(container.querySelector('.quickforge-error-retrying')).toBeNull()
      expect(container.querySelector('button[data-quickforge-action="error-retry"]')).not.toBeNull()
    }
  })

  it('does not offer retry while a Goal still owns the session and opens the Goal summary instead', async () => {
    const onOpenGoal = vi.fn()
    const onRetryAfterError = vi.fn().mockResolvedValue(true)
    const fallbackRetry = vi.fn().mockResolvedValue(true)
    const config = makeConfig({
      onOpenGoal,
      onRetryAfterError,
      goal: {
        id: 'goal-1',
        sessionId: 'session-1',
        phase: 'paused',
        activation: 'disarmed',
      } as never,
    })
    const user: AgentMessage = { role: 'user', content: 'hello', timestamp: 1000 }
    const error = makeErrorAssistant(2000)

    renderList([user, error], false, config)

    expect(container.querySelector('button[data-quickforge-action="error-retry"]')).toBeNull()
    const openGoalButton = container.querySelector<HTMLButtonElement>('button[data-quickforge-action="error-open-goal"]')
    expect(openGoalButton).not.toBeNull()

    await act(async () => {
      openGoalButton!.click()
      await Promise.resolve()
    })

    expect(onOpenGoal).toHaveBeenCalledTimes(1)
    expect(onRetryAfterError).not.toHaveBeenCalled()
    expect(fallbackRetry).not.toHaveBeenCalled()
  })

  it('D-14: renders and executes retry for a blank-session first-message failed prompt, while hiding retry without stash', async () => {
    const tracker = createTurnErrorTracker()
    const onRetryAfterError = vi.fn().mockResolvedValue(true)
    const onRetryFromMessage = vi.fn()
    const config = makeConfig({
      turnErrorTracker: tracker,
      onRetryAfterError,
      onRetryFromMessage,
    })

    const bareError = makeErrorAssistant(2000)
    renderList([bareError], false, config)
    expect(container.querySelector('button[data-quickforge-action="error-retry"]')).toBeNull()

    const failedFirstError = makeErrorAssistant(3000, {
      quickforgeFailedPrompt: { role: 'user', content: 'first hello', timestamp: 2999 },
    })
    renderList([failedFirstError], false, config)
    const retryButton = container.querySelector<HTMLButtonElement>('button[data-quickforge-action="error-retry"]')
    expect(retryButton).not.toBeNull()

    await act(async () => {
      retryButton!.click()
      await Promise.resolve()
    })
    expect(onRetryAfterError).toHaveBeenCalledTimes(1)
    expect(onRetryAfterError.mock.calls[0][0]).toBe(failedFirstError)
    const fallback = onRetryAfterError.mock.calls[0][1] as () => unknown
    expect(fallback()).toBe(false)
    expect(onRetryFromMessage).not.toHaveBeenCalled()
  })

  it('D-14: useChatSurfaceExtraProps does not call fallbackRetry when retryFailedPrompt returns failed, and falls back only on not-applicable', async () => {
    const retryFailedPrompt = vi.fn<() => Promise<'not-applicable' | 'sent' | 'failed'>>()
    const onRetryFromMessage = vi.fn().mockResolvedValue(true)
    let capturedOnRetryAfterError: MessageActionsConfig['onRetryAfterError']

    function Harness() {
      const extra = useChatSurfaceExtraProps({
        agent: { retryFailedPrompt } as never,
        hostRef: { current: null },
        turnErrorTracker: createTurnErrorTracker(),
        hasRollbackForResend: false,
        hasOpenFilePreview: false,
        hasRollbackTurn: false,
        hasReviewFileChanges: false,
        hasRevealFile: false,
        hostProps: { readOnly: false, agentAccessMode: 'default', workspaceToolsEnabled: false } as never,
        sideChatMode: false,
        effectiveCapabilities: QUICKFORGE_CHAT_CAPABILITIES,
        replyWaiting: false,
        planMode: false,
        leaseObserver: false,
        leaseDegraded: false,
        takeOverLease: async () => true,
        turnSummaryHandoff: null,
        runtimeRefs: {
          surfaceSendHooksRef: { current: null },
          confirmTurnSummary: vi.fn(),
          snoozeTurnSummary: vi.fn(),
        } as never,
        propsRef: {
          current: {
            onTogglePlanMode: vi.fn(),
            onAccessModeChange: vi.fn(),
            onCopyAnswer: vi.fn(),
            onRollbackFromMessage: vi.fn(),
            onRetryFromMessage,
            onForkFromMessage: vi.fn(),
          },
        } as never,
      })
      capturedOnRetryAfterError = extra.messageActions?.onRetryAfterError
      return null
    }

    act(() => { root.render(createElement(Harness)) })
    expect(capturedOnRetryAfterError).toBeTypeOf('function')

    const failedPromptError = makeErrorAssistant(2000, {
      quickforgeFailedPrompt: { role: 'user', content: 'U2', timestamp: 1999 },
    }) as unknown as MessageWithUsage
    const fallbackRetry = vi.fn().mockResolvedValue(true)

    retryFailedPrompt.mockResolvedValueOnce('failed')
    const failedOutcome = await capturedOnRetryAfterError!(failedPromptError, fallbackRetry)
    expect(failedOutcome).toBe(false)
    expect(fallbackRetry).not.toHaveBeenCalled()

    retryFailedPrompt.mockResolvedValueOnce('sent')
    const sentOutcome = await capturedOnRetryAfterError!(failedPromptError, fallbackRetry)
    expect(sentOutcome).toBe(true)
    expect(fallbackRetry).not.toHaveBeenCalled()

    retryFailedPrompt.mockResolvedValueOnce('not-applicable')
    const fallbackOutcome = await capturedOnRetryAfterError!(makeErrorAssistant(3000) as unknown as MessageWithUsage, fallbackRetry)
    expect(fallbackOutcome).toBe(true)
    expect(fallbackRetry).toHaveBeenCalledTimes(1)

    const failingFallback = vi.fn().mockResolvedValue(false)
    retryFailedPrompt.mockResolvedValueOnce('not-applicable')
    const failingFallbackOutcome = await capturedOnRetryAfterError!(makeErrorAssistant(4000) as unknown as MessageWithUsage, failingFallback)
    expect(failingFallbackOutcome).toBe(false)
    expect(failingFallback).toHaveBeenCalledTimes(1)
  })

  it('D-14: retryFailedPrompt returns failed without mutating messages when session lacks write lease', async () => {
    const failedPromptError = makeErrorAssistant(2000, {
      quickforgeFailedPrompt: { role: 'user', content: 'first prompt', timestamp: 1999 },
    })
    const promptSpy = vi.fn()
    const setCapsSpy = vi.fn()
    const core = {
      disposed: false,
      state: { isStreaming: false, messages: [failedPromptError] },
      canWrite: () => false,
      setNextPromptCapabilities: setCapsSpy,
      setNextPromptContextReferences: vi.fn(),
      prompt: promptSpy,
    } as unknown as ServerAgentCore

    await expect(retryFailedPrompt(core, failedPromptError)).resolves.toBe('failed')
    expect(core.state.messages).toEqual([failedPromptError])
    expect(promptSpy).not.toHaveBeenCalled()
    expect(setCapsSpy).not.toHaveBeenCalled()
  })
})
