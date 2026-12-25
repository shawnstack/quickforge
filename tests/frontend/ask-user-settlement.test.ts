// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { submitAskTextToPendingAsk } from '../../src/components/chat/panel-decoration/ask-user-card'
import { syncPendingApprovalCards, type ApprovalCardCallbacks } from '../../src/components/chat/panel-wiring/approval-cards'
import { deferred, flushPromises } from './helpers/hook-lifecycle'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function setup() {
  const panel = document.createElement('div')
  panel.innerHTML = '<div class="qf-message-list"></div>'
  document.body.append(panel)
  const onAnswerAsk = vi.fn<NonNullable<ApprovalCardCallbacks['onAnswerAsk']>>()
  const propsRef = { current: { onAnswerAsk, onApproveToolCall: vi.fn(), onRejectToolCall: vi.fn() } }
  const show = (askId: string) => syncPendingApprovalCards({
    panel,
    agent: { sessionId: 'session', state: { pendingAsk: { askId, questions: [{ question: `问题 ${askId}` }] } } },
    sideChatMode: false,
    props: { approvalReadOnly: false },
    propsRef,
  })
  const card = () => panel.querySelector<HTMLElement>('.quickforge-ask-card')
  const submit = () => panel.querySelector<HTMLButtonElement>('.quickforge-ask-button--primary')!
  const sendA = (action: 'submit' | 'skip') => {
    show('A')
    if (action === 'skip') {
      const skip = panel.querySelector<HTMLButtonElement>('.quickforge-ask-skip')!
      skip.click()
      expect(onAnswerAsk).not.toHaveBeenCalled()
      skip.click()
      expect(onAnswerAsk).toHaveBeenCalledWith('A', [], true)
    } else {
      submitAskTextToPendingAsk(panel, '答案 A')
      submit().click()
      expect(onAnswerAsk).toHaveBeenCalledWith('A', [{ custom: '答案 A' }], false, undefined)
    }
  }
  return { panel, onAnswerAsk, show, card, submit, sendA }
}

describe('approval settlement', () => {
  it.each(['primary', 'reject'])('does not remove a newer retryable approval after a late %s response', async action => {
    if (!globalThis.CSS?.escape) vi.stubGlobal('CSS', { escape: (value: string) => value })
    const previous = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = vi.fn()
    try {
      const panel = document.createElement('div')
      panel.innerHTML = '<div class="qf-message-list"></div>'
      const first = deferred<void>()
      const second = deferred<void>()
      const decide = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      for (const toolCallId of ['A', 'B']) {
        syncPendingApprovalCards({
          panel, sideChatMode: false, props: { approvalReadOnly: false },
          agent: { sessionId: 'session', state: { pendingToolApproval: { toolCallId, toolName: 'run_command', args: { command: 'npm test' } } } },
          propsRef: { current: { onApproveToolCall: decide, onRejectToolCall: decide } },
        })
        panel.querySelector<HTMLButtonElement>(`.quickforge-approval-button--${action}`)!.click()
      }
      expect(decide.mock.calls).toEqual([['A'], ['B']])
      second.reject(new Error('retry'))
      await flushPromises()
      first.resolve()
      await flushPromises()
      expect(panel.querySelector<HTMLButtonElement>('[data-tool-call-id="B"] .quickforge-approval-button--primary')?.disabled).toBe(false)
    } finally {
      vi.unstubAllGlobals()
      if (previous) Element.prototype.scrollIntoView = previous
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
})

describe.each(['submit', 'skip'] as const)('ask_user %s settlement', (action) => {
  beforeEach(() => {
    if (!globalThis.CSS?.escape) vi.stubGlobal('CSS', { escape: (value: string) => value })
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn()
      return () => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') }
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('removes the matching card only after success', async () => {
    const { onAnswerAsk, sendA, card } = setup()
    const a = deferred<void>()
    onAnswerAsk.mockReturnValueOnce(a.promise)
    sendA(action)
    expect(card()?.dataset.askId).toBe('A')
    a.resolve()
    await flushPromises()
    expect(card()).toBeNull()
  })

  it('keeps B and its answer retryable when B fails before A succeeds', async () => {
    const { panel, onAnswerAsk, sendA, show, card, submit } = setup()
    const a = deferred<void>()
    const b = deferred<void>()
    onAnswerAsk.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockResolvedValueOnce(undefined)
    sendA(action)
    show('B')
    const cardB = card()
    expect(cardB?.dataset.askId).toBe('B')
    submitAskTextToPendingAsk(panel, '答案 B')
    submit().click()
    expect(onAnswerAsk).toHaveBeenNthCalledWith(2, 'B', [{ custom: '答案 B' }], false, undefined)
    b.reject(new Error('提交失败'))
    await flushPromises()
    expect(card()).toBe(cardB)
    expect(submit().disabled).toBe(false)

    a.resolve()
    await flushPromises()
    expect(card()).toBe(cardB)
    submit().click()
    expect(onAnswerAsk).toHaveBeenNthCalledWith(3, 'B', [{ custom: '答案 B' }], false, undefined)
    await flushPromises()
    expect(card()).toBeNull()
  })
})
