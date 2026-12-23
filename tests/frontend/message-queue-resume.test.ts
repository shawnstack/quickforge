// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupMessageQueueWiring } from '@/components/chat/panel-wiring/message-queue'
import { QUICKFORGE_CHAT_CAPABILITIES } from '@/lib/chat-capabilities'
import { loadStoredMessageQueueState, saveStoredMessageQueueState } from '@/lib/message-queue'
import { drainStoredMessageQueue } from '@/lib/message-queue-drainer'

vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string, data?: { count: number }) => data ? `${key}:${data.count}` : key }))

const sessionId = 'resume-test'
const first = { id: 'a', text: 'first' }
const second = { id: 'b', text: 'second' }
const cleanups = new Set<() => void>()

function mount(agent = { state: { isStreaming: false }, prompt: vi.fn() }) {
  const panel = document.createElement('div')
  panel.innerHTML = '<div class="qf-message-editor"><textarea></textarea></div>'
  document.body.append(panel)
  let disposed = false
  const wiring = setupMessageQueueWiring({
    panel, sessionId, agent, sideChatMode: false, readOnly: false,
    isDisposed: () => disposed, getCapabilities: () => QUICKFORGE_CHAT_CAPABILITIES,
    isAskPending: () => false, submitAskText: () => false, onComposerCleared: vi.fn(),
  })
  const close = () => {
    disposed = true
    wiring.cleanup()
    panel.remove()
    cleanups.delete(close)
  }
  cleanups.add(close)
  wiring.hydrate()
  const resume = () => panel.querySelector<HTMLButtonElement>('.quickforge-msg-queue-resume')!
  return { panel, agent, wiring, queue: wiring.controller, resume, close }
}

beforeEach(() => {
  vi.useFakeTimers()
  saveStoredMessageQueueState(sessionId, { items: [first], paused: true })
})

afterEach(() => {
  for (const close of cleanups) close()
  localStorage.clear()
  vi.useRealTimers()
})

describe('paused message queue', () => {
  it('uses one header, keeps the paused item during a new turn, and ignores a stale click', async () => {
    const { panel, agent, wiring, queue, resume } = mount()
    const oldButton = resume()
    agent.state.isStreaming = true
    oldButton.click()
    expect(queue.getState()).toEqual({ items: [first], paused: true })
    queue.update()
    expect(resume().disabled).toBe(true)
    agent.state.isStreaming = false
    wiring.onAgentEnd('idle')
    await vi.advanceTimersByTimeAsync(500)
    expect(agent.prompt).not.toHaveBeenCalled()
    expect(panel.querySelector('.quickforge-msg-queue-paused')).toBeNull()
    expect(panel.querySelector('.quickforge-msg-queue-head')?.textContent).toBe('messageQueuePendingcomposerSend')
    expect(resume().disabled).toBe(false)
    queue.enqueueText('another')
    expect(panel.querySelector('.quickforge-msg-queue-head')?.textContent).toBe('messageQueuePaused:2messageQueueResume')
    queue.editItem('a', 'edited')
    expect(queue.getState().paused).toBe(true)
    for (const item of queue.getState().items) queue.removeItem(item.id)
    expect(panel.querySelector('.quickforge-msg-queue')).toBeNull()
  })

  it('keeps the head until acceptance and preserves a later enqueue across remount', async () => {
    const { agent, resume, queue, close } = mount()
    let accept!: (value: boolean) => void
    agent.prompt.mockReturnValue(new Promise<boolean>((resolve) => { accept = resolve }))
    const button = resume()
    button.click()
    button.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(queue.getState().items).toEqual([first])
    expect(agent.prompt).toHaveBeenCalledTimes(1)
    close()
    const next = mount(agent)
    const newer = next.queue.enqueueText('newer')
    await vi.advanceTimersByTimeAsync(500)
    expect(agent.prompt).toHaveBeenCalledTimes(1)
    agent.state.isStreaming = true
    accept(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(next.queue.getState().items).toEqual([newer])
    expect(loadStoredMessageQueueState(sessionId).items).toEqual([newer])
  })

  it('cancels pending auto-send on stop and distinguishes execution errors from delivery failures', async () => {
    saveStoredMessageQueueState(sessionId, { items: [first, second], paused: false })
    const { agent, panel, wiring, queue, resume, close } = mount()
    wiring.onAgentEnd('aborted')
    await vi.advanceTimersByTimeAsync(500)
    expect(agent.prompt).not.toHaveBeenCalled()
    expect(panel.textContent).toContain('messageQueuePaused:2')
    agent.prompt.mockResolvedValueOnce(true)
    resume().click()
    await vi.advanceTimersByTimeAsync(0)
    wiring.onAgentEnd('error')
    expect(panel.textContent).toContain('messageQueueRunFailed:1')
    expect(resume().textContent).toBe('composerSend')
    agent.prompt.mockImplementationOnce(async () => {
      wiring.onAgentEnd('error')
      return false
    })
    resume().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(queue.getState().items).toEqual([second])
    expect(panel.textContent).toContain('messageQueueSendFailed:1')
    close()
    const next = mount()
    expect(next.resume().textContent).toBe('retry')
    next.agent.prompt.mockResolvedValueOnce(true)
    next.resume().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(next.agent.prompt).toHaveBeenCalledWith('second')
    expect(next.queue.getState()).toEqual({ items: [], paused: false })
  })

  it('waits for the next turn end before sending the second item, including after a late acknowledgement', async () => {
    saveStoredMessageQueueState(sessionId, { items: [first, second], paused: true })
    const { agent, resume, wiring, queue } = mount()
    let accept!: (value: boolean) => void
    agent.prompt.mockImplementationOnce(() => {
      agent.state.isStreaming = true
      return new Promise<boolean>((resolve) => { accept = resolve })
    }).mockResolvedValueOnce(true)
    resume().click()
    await vi.advanceTimersByTimeAsync(500)
    expect(agent.prompt).toHaveBeenCalledTimes(1)
    agent.state.isStreaming = false
    wiring.onAgentEnd('idle')
    await vi.advanceTimersByTimeAsync(500)
    expect(queue.getState().items).toEqual([first, second])
    accept(true)
    await vi.advanceTimersByTimeAsync(250)
    expect(agent.prompt.mock.calls).toEqual([['first'], ['second']])
    expect(queue.getState().items).toEqual([])
  })

  it('offers retry for the actual failed jump and clears the error when that message is removed', async () => {
    saveStoredMessageQueueState(sessionId, { items: [first, second], paused: false })
    const agent = { state: { isStreaming: true }, prompt: vi.fn(), steer: vi.fn().mockRejectedValue(new Error('failed')) }
    const { panel, queue, resume, wiring } = mount(agent)
    panel.querySelectorAll<HTMLButtonElement>('.quickforge-msg-queue-jump-btn')[1].click()
    await vi.advanceTimersByTimeAsync(0)
    expect(resume().disabled).toBe(true)
    expect(resume().textContent).toBe('retry')
    expect(queue.getState().items).toEqual([second, first])
    agent.state.isStreaming = false
    wiring.onAgentEnd('idle')
    queue.removeItem(second.id)
    expect(resume().textContent).toBe('composerSend')
    expect(queue.getState()).toEqual({ items: [first], paused: true })
  })

  it('hands off a pending send without duplicating it or reviving a removed item on failure', async () => {
    const { agent, resume, close } = mount()
    let reject!: (reason: Error) => void
    agent.prompt.mockReturnValue(new Promise<boolean>((_, fail) => { reject = fail }))
    resume().click()
    await vi.advanceTimersByTimeAsync(0)
    close()
    const drain = drainStoredMessageQueue(sessionId, agent)
    saveStoredMessageQueueState(sessionId, { items: [second], paused: true })
    reject(new Error('late failure'))
    await drain
    await vi.advanceTimersByTimeAsync(0)
    expect(agent.prompt).toHaveBeenCalledTimes(1)
    expect(loadStoredMessageQueueState(sessionId)).toEqual({ items: [second], paused: true })
  })
})
