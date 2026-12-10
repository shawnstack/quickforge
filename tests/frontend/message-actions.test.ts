import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assistantActionDisplayIndexes } from '../../src/components/chat/panel-decoration/message-action-visibility'
import { decorateProcessBlocks } from '../../src/components/chat/panel-decoration/process-folding'
import { decorateMessages, messageDecorationFingerprint } from '../../src/components/chat/panel-decoration/message-actions'
import { formatMessageTime } from '../../src/components/chat/chat-utils'
import { decorateUserMessageInputClamp } from '@/lib/input-clamp'
import { appCss } from '../helpers/app-css'
import {
  buildMessagePanel,
  createAssistantMessageHost,
  createFakeElement,
  createUserMessageElement,
  createUserMessageHost,
  stubMessageActionsDomGlobals,
} from './helpers/message-actions-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

vi.mock('../../src/components/chat/chat-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/components/chat/chat-utils')>()
  return { ...actual, replaceSvg: vi.fn() }
})

vi.mock('@/lib/input-clamp', () => ({
  decorateUserMessageInputClamp: vi.fn(),
}))

vi.mock('../../src/components/chat/panel-decoration/process-folding', () => ({
  decorateProcessBlocks: vi.fn(),
}))

vi.mock('../../src/components/chat/panel-decoration/local-file-path-links', () => ({
  decorateLocalFilePathLinks: vi.fn(),
}))

describe('assistant message actions', () => {
  beforeEach(() => {
    stubMessageActionsDomGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(['assistant', 'user'])('syncs a completed planning task into an existing %s host without rebuilding messages', (role) => {
    const host = role === 'user' ? createUserMessageElement().element : createAssistantMessageHost()
    const { panel, messageList } = buildMessagePanel([host])
    const message: Record<string, unknown> = {
      role, content: role === 'user' ? 'internal planning' : [{ type: 'text', text: 'Plan' }],
      ...(role === 'user' ? { metadata: { quickforgeGoalRun: 'planning' } } : {}),
    }
    const decorate = () => decorateMessages({
      panel: panel as unknown as HTMLElement, getMessages: () => [message] as never,
      isStreaming: () => false, onCopyAnswer: vi.fn(), onRollbackFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(), onRetryFromMessage: vi.fn(),
    })
    decorate()
    expect(host.querySelector('.quickforge-goal-iteration-divider')).toBeNull()
    message.details = JSON.parse(JSON.stringify({ quickforgeGoalIteration: {
      goalId: 'old-goal', kind: 'planning', iteration: 0, outcome: 'running',
    } }))
    decorate()
    const divider = host.querySelector('.quickforge-goal-iteration-divider')!
    expect(divider?.querySelector('span')?.textContent).toBe('goalPlanningLabel · goalPlanningReady')
    host.append(createFakeElement())
    decorate()
    decorate()
    expect(messageList.children).toEqual([host])
    expect(host.querySelectorAll('.quickforge-goal-iteration-divider')).toEqual([divider])
    expect(host.lastElementChild).toBe(divider)
    if (role === 'user') {
      expect(host.className).toContain('quickforge-goal-internal-user-message')
      expect(host.querySelector('.quickforge-message-actions')).toBeNull()
    }
    message.details = {}
    decorate()
    expect(host.querySelector('.quickforge-goal-iteration-divider')).toBeNull()
  })

  it('keeps internal user hosts and original offsets, removes actions, and reverses on DOM reuse', () => {
    const internal = createUserMessageElement().element
    const user = createUserMessageElement().element
    const assistant = createAssistantMessageHost()
    const { panel, messageList } = buildMessagePanel([internal, user, assistant])
    const onRollbackFromMessage = vi.fn()
    const onForkFromMessage = vi.fn()
    const onCopyAnswer = vi.fn()
    const messages = [
      { role: 'user', content: '继续执行目标（第 2/8 轮）', metadata: { quickforgeGoalRun: 'execution' } },
      { role: 'user', content: '继续执行目标（第 2/8 轮）' },
      { role: 'assistant', content: [{ type: 'text', text: 'substantive answer' }] },
    ]
    const decorate = () => decorateMessages({
      panel: panel as unknown as HTMLElement, getMessages: () => messages as never,
      messageIndexOffset: 10, isStreaming: () => false, onCopyAnswer,
      onRollbackFromMessage, onForkFromMessage, onRetryFromMessage: vi.fn(),
    })
    decorate()
    decorate()
    expect(messageList.children).toEqual([internal, user, assistant])
    expect(vi.mocked(decorateProcessBlocks).mock.calls.at(-1)?.[1]).toEqual([internal, user, assistant])
    expect(internal.className).toContain('quickforge-goal-internal-user-message')
    expect(internal.querySelector('.quickforge-message-actions')).toBeNull()
    expect(user.className).not.toContain('quickforge-goal-internal-user-message')
    user.querySelector('button[data-quickforge-action="copy"]')?.onclick?.({ stopPropagation() {} })
    expect(onCopyAnswer).toHaveBeenCalledWith(messages[1].content)
    assistant.querySelector('button[data-quickforge-action="fork"]')?.onclick?.({ stopPropagation() {} })
    expect(onForkFromMessage).toHaveBeenCalledWith(12)
    delete messages[0].metadata
    decorate()
    expect(internal.className).not.toContain('quickforge-goal-internal-user-message')
    expect(internal.querySelector('.quickforge-message-actions')).not.toBeNull()
    messages[0].metadata = { quickforgeGoalRun: 'planning' }
    decorate()
    expect(internal.querySelector('.quickforge-message-actions')).toBeNull()
  })

  it('keeps the background command callback row as a turn boundary without attaching actions', () => {
    const user = createUserMessageElement().element
    const before = createAssistantMessageHost()
    const notice = createUserMessageHost()
    notice.className = 'qf-user-message quickforge-background-command-notice'
    notice.setAttribute('data-quickforge-background-command', 'true')
    const after = createAssistantMessageHost()
    const { panel } = buildMessagePanel([user, before, notice, after])
    const messages = [
      { role: 'user', content: 'run the build in the background' },
      { role: 'assistant', content: [{ type: 'text', text: 'started' }] },
      {
        role: 'user',
        content: '<task-notification> build finished',
        details: { quickforgeBackgroundCommand: { taskId: 'task-1', toolCallId: 'call-1', status: 'completed' } },
      },
      { role: 'assistant', content: [{ type: 'text', text: 'build is green' }] },
    ]
    decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => messages as never,
      messageIndexOffset: 10,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
    })

    expect(vi.mocked(decorateProcessBlocks).mock.calls.at(-1)?.[1]).toEqual([user, before, notice, after])
    expect(notice.querySelector('.quickforge-message-actions')).toBeNull()
    expect(before.querySelector('button[data-quickforge-action="copy"]')).not.toBeNull()
    expect(after.querySelector('button[data-quickforge-action="copy"]')).not.toBeNull()
  })

  it('only shows actions on the final assistant message of each completed turn', () => {
    const indexes = assistantActionDisplayIndexes([
      { role: 'user' },
      { role: 'assistant' },
      { role: 'assistant' },
      { role: 'user-with-attachments' },
      { role: 'assistant' },
    ], false)

    expect([...indexes]).toEqual([2, 4])
  })

  it('hides actions for every assistant message in the active streaming turn', () => {
    const indexes = assistantActionDisplayIndexes([
      { role: 'user' },
      { role: 'assistant' },
      { role: 'user' },
      { role: 'assistant' },
      { role: 'assistant' },
    ], true)

    expect([...indexes]).toEqual([1])
  })

  it('shows the final assistant actions after streaming completes', () => {
    const messages = [
      { role: 'user' },
      { role: 'assistant' },
      { role: 'assistant' },
    ]

    expect([...assistantActionDisplayIndexes(messages, true)]).toEqual([])
    expect([...assistantActionDisplayIndexes(messages, false)]).toEqual([2])
  })

  it('does not create assistant action targets before an assistant response exists', () => {
    expect([...assistantActionDisplayIndexes([], false)]).toEqual([])
    expect([...assistantActionDisplayIndexes([{ role: 'user' }], true)]).toEqual([])
  })

  it('keeps copy enabled while rendering rollback, retry, and fork disabled', () => {
    const user = createFakeElement('user-message')
    const userContainer = createFakeElement('div')
    userContainer.className = 'user-message-container'
    user.append(userContainer)
    const assistant = createAssistantMessageHost()
    const { panel } = buildMessagePanel([user, assistant])

    decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => [
        { role: 'user', content: 'question' },
        { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      ] as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: true,
      allowRollback: false,
      allowRetry: false,
      historyActionsDisabled: true,
    })

    expect(user.querySelector('button[data-quickforge-action="copy"]')?.disabled).toBe(false)
    expect(user.querySelector('button[data-quickforge-action="rollback"]')?.disabled).toBe(true)
    expect(user.querySelector('button[data-quickforge-action="retry"]')?.disabled).toBe(true)
    expect(assistant.querySelector('button[data-quickforge-action="copy"]')?.disabled).toBe(false)
    expect(assistant.querySelector('button[data-quickforge-action="fork"]')?.disabled).toBe(true)
  })

  it('hides the retry button on the last user message when the turn was stopped by the user', () => {
    const user = createUserMessageElement().element
    const assistant = createAssistantMessageHost()
    const { panel } = buildMessagePanel([user, assistant])
    const decorateWithTurn = (stopReason?: string) => decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => [
        { role: 'user', content: 'question' },
        { role: 'assistant', content: [{ type: 'text', text: 'partial answer' }], ...(stopReason ? { stopReason } : {}) },
      ] as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
      allowRollback: true,
      allowRetry: true,
    })

    decorateWithTurn('aborted')
    expect(user.querySelector('button[data-quickforge-action="retry"]')).toBeNull()
    expect(user.querySelector('button[data-quickforge-action="rollback"]')).not.toBeNull()

    decorateWithTurn()
    expect(user.querySelector('button[data-quickforge-action="retry"]')).not.toBeNull()
  })

  it('does not apply content visibility to message hosts containing rollback popovers', () => {
    const css = appCss

    expect(css).not.toMatch(
      /message-list\s+(?:user-message|assistant-message)[^{}]*\{[^{}]*content-visibility\s*:/s,
    )
  })

  it('skips rewriting the message time when the formatted text is unchanged', () => {
    const user = createUserMessageElement().element
    const message = { role: 'user', content: 'question', timestamp: 1_750_000_000_000 }
    const { panel } = buildMessagePanel([user])
    const decorate = (messages: Record<string, unknown>[]) => decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => messages as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
    })

    decorate([message])
    const actions = user.querySelector('.quickforge-message-actions')
    expect(actions).not.toBeNull()
    const createdTime = actions?.querySelector('.quickforge-message-time')
    expect(createdTime?.textContent).toBe(formatMessageTime(1_750_000_000_000))

    const timeWrites: string[] = []
    const spyTime = createFakeElement('span')
    spyTime.className = 'quickforge-message-time'
    let currentText = createdTime?.textContent ?? ''
    Object.defineProperty(spyTime, 'textContent', {
      get: () => currentText,
      set: (value: string) => {
        timeWrites.push(value)
        currentText = value
      },
    })
    createdTime?.remove()
    actions?.prepend(spyTime)

    decorate([{ ...message }])
    expect(timeWrites).toEqual([])
    expect(actions?.querySelector('.quickforge-message-time')).toBe(spyTime)
  })

  it('skips rows whose decoration fingerprint is unchanged and re-decorates on input changes', () => {
    const { element } = createUserMessageElement()
    const message = { role: 'user', content: 'question', timestamp: 1_750_000_000_000 }
    const { panel } = buildMessagePanel([element])
    let currentMessages: Record<string, unknown>[] = [message]
    const decorate = () => decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => currentMessages as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
    })

    const clamp = vi.mocked(decorateUserMessageInputClamp)
    clamp.mockClear()
    decorate()
    expect(clamp).toHaveBeenCalledTimes(1)
    decorate()
    decorate()
    expect(clamp).toHaveBeenCalledTimes(1)

    message.details = { quickforgeGoalIteration: { goalId: 'g', kind: 'planning', iteration: 0, outcome: 'running' } }
    decorate()
    expect(clamp).toHaveBeenCalledTimes(2)

    currentMessages = [{ ...message }]
    decorate()
    expect(clamp).toHaveBeenCalledTimes(3)
  })

  it('fingerprints message content structurally without serializing full text', () => {
    const base = { role: 'assistant', timestamp: 5, content: [{ type: 'text', text: 'a long answer body' }] }
    expect(messageDecorationFingerprint(base as never)).toBe(messageDecorationFingerprint({ ...base } as never))
    expect(messageDecorationFingerprint(base as never)).not.toBe(
      messageDecorationFingerprint({ ...base, stopReason: 'aborted' } as never),
    )
    expect(messageDecorationFingerprint(base as never)).not.toBe(
      messageDecorationFingerprint({ ...base, content: [{ type: 'text', text: 'a long answer body2' }] } as never),
    )
    expect(messageDecorationFingerprint(base as never)).not.toBe(
      messageDecorationFingerprint({ ...base, details: { marker: 1 } } as never),
    )
  })
})
