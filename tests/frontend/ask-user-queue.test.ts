// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { setupMessageQueueWiring } from '@/components/chat/panel-wiring/message-queue'
import { QUICKFORGE_CHAT_CAPABILITIES } from '@/lib/chat-capabilities'
import { MAX_QUEUED_MESSAGES, MAX_QUEUED_MESSAGE_TEXT_LENGTH } from '@/lib/message-queue'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))

function mountQueue(askPending = true) {
  const panel = document.createElement('div')
  const editor = Object.assign(document.createElement('div'), { value: '' })
  editor.className = 'qf-message-editor'
  const textarea = document.createElement('textarea')
  editor.append(textarea)
  panel.append(editor)
  document.body.append(panel)
  const bubble = vi.fn()
  panel.addEventListener('keydown', bubble)
  const agent = { state: { isStreaming: true }, steer: vi.fn(), prompt: vi.fn() }
  const submitAskText = vi.fn<(text: string) => boolean>().mockReturnValue(false)
  const onComposerCleared = vi.fn()
  const wiring = setupMessageQueueWiring({
    panel,
    sessionId: 'pending-ask-queue-test',
    agent,
    sideChatMode: false,
    readOnly: false,
    isDisposed: () => false,
    getCapabilities: () => QUICKFORGE_CHAT_CAPABILITIES,
    isAskPending: () => askPending,
    submitAskText,
    onComposerCleared,
  })
  onTestFinished(() => {
    wiring.cleanup()
    panel.remove()
  })
  const queue = wiring.controller
  queue.update()
  function enter(text: string, init: KeyboardEventInit = {}) {
    editor.value = text
    textarea.value = text
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
    textarea.dispatchEvent(event)
    return event
  }
  const jump = (index: number) => panel.querySelectorAll<HTMLButtonElement>('.quickforge-msg-queue-jump-btn')[index].click()
  return { editor, textarea, agent, queue, submitAskText, onComposerCleared, bubble, enter, jump }
}

describe('composer and queue routing while ask_user is pending', () => {
  it.each([true, false])('keeps a rejected answer and consumes Enter even when streaming=%s', (streaming) => {
    const { agent, queue, submitAskText, enter, editor, textarea, onComposerCleared, bubble } = mountQueue()
    agent.state.isStreaming = streaming
    expect(textarea.placeholder).toBe('askUserComposerPlaceholder')
    const text = '  未匹配的选项  '
    expect(enter(text).defaultPrevented).toBe(true)
    expect(submitAskText).toHaveBeenCalledWith(text)
    expect(bubble).not.toHaveBeenCalled()
    expect(queue.getState().items).toEqual([])
    expect(editor.value).toBe(text)
    expect(textarea.value).toBe(text)
    expect(onComposerCleared).not.toHaveBeenCalled()
  })

  it('clears the editor once when the card accepts the answer without enqueueing it', () => {
    const { queue, submitAskText, enter, editor, textarea, onComposerCleared, bubble } = mountQueue()
    submitAskText.mockReturnValue(true)
    expect(enter('Prod').defaultPrevented).toBe(true)
    expect(submitAskText).toHaveBeenCalledWith('Prod')
    expect(bubble).not.toHaveBeenCalled()
    expect(queue.getState().items).toEqual([])
    expect(editor.value).toBe('')
    expect(textarea.value).toBe('')
    expect(onComposerCleared).toHaveBeenCalledTimes(1)
  })

  it('leaves IME confirmation and Shift+Enter to the editor', () => {
    const { enter, textarea, submitAskText, queue, onComposerCleared, bubble } = mountQueue()
    submitAskText.mockReturnValue(true)
    expect(enter('选', { keyCode: 229 }).defaultPrevented).toBe(false)
    expect(bubble).not.toHaveBeenCalled()
    for (const init of [{ isComposing: true }, { key: 'Process' }, { shiftKey: true }]) {
      expect(enter('选', init).defaultPrevented).toBe(false)
      expect(textarea.value).toBe('选')
    }
    expect(submitAskText).not.toHaveBeenCalled()
    expect(onComposerCleared).not.toHaveBeenCalled()
    expect(queue.getState().items).toEqual([])
  })

  it.each([true, false])('does not steer or send a rejected jump when streaming=%s at click time', async (streaming) => {
    const { agent, queue, submitAskText, jump } = mountQueue()
    queue.enqueueText('先前消息')
    queue.enqueueText('不匹配')
    const before = queue.getState()
    agent.state.isStreaming = streaming
    jump(1)
    await Promise.resolve()
    expect(submitAskText).toHaveBeenCalledWith('不匹配')
    expect(agent.steer).not.toHaveBeenCalled()
    expect(agent.prompt).not.toHaveBeenCalled()
    expect(queue.getState()).toEqual(before)
  })

  it('removes only the accepted jump, leaving the current draft intact', async () => {
    const { agent, queue, submitAskText, jump, textarea, onComposerCleared } = mountQueue()
    const first = queue.enqueueText('先前消息')
    queue.enqueueText('Prod')
    textarea.value = '另一条草稿'
    submitAskText.mockReturnValue(true)
    jump(1)
    await Promise.resolve()
    expect(submitAskText).toHaveBeenCalledWith('Prod')
    expect(queue.getState().items).toEqual([first])
    expect(agent.steer).not.toHaveBeenCalled()
    expect(agent.prompt).not.toHaveBeenCalled()
    expect(textarea.value).toBe('另一条草稿')
    expect(onComposerCleared).not.toHaveBeenCalled()
  })

  it('keeps oversized and over-capacity drafts but clears successfully queued text', () => {
    const { queue, enter, editor, textarea, onComposerCleared, submitAskText } = mountQueue(false)
    const oversized = 'x'.repeat(MAX_QUEUED_MESSAGE_TEXT_LENGTH + 1)
    expect(enter(oversized).defaultPrevented).toBe(true)
    expect(editor.value).toBe(oversized)
    expect(textarea.value).toBe(oversized)
    expect(queue.getState().items).toEqual([])
    expect(onComposerCleared).not.toHaveBeenCalled()
    const items = Array.from({ length: MAX_QUEUED_MESSAGES - 1 }, (_, i) => ({ id: `q${i}`, text: `消息${i}` }))
    queue.hydrate({ items, paused: false })
    enter('最后一条')
    expect(textarea.value).toBe('')
    expect(onComposerCleared).toHaveBeenCalledTimes(1)
    const full = queue.getState()
    expect(full.items).toHaveLength(MAX_QUEUED_MESSAGES)
    expect(full.items.at(-1)?.text).toBe('最后一条')
    expect(enter('不能丢').defaultPrevented).toBe(true)
    expect(queue.getState()).toEqual(full)
    expect(editor.value).toBe('不能丢')
    expect(textarea.value).toBe('不能丢')
    expect(onComposerCleared).toHaveBeenCalledTimes(1)
    expect(submitAskText).not.toHaveBeenCalled()
  })
})
