// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decorateMessages } from '@/components/chat/panel-decoration/message-actions'
import { INLINE_EDITOR_CLASS } from '@/components/chat/panel-decoration/inline-message-editor'

type Row = { element: HTMLElement; text: string }

function buildList(texts: string[]): Row[] {
  document.body.innerHTML = `
    <div class="qf-message-list">
      ${texts.map((text, index) => (index % 2 === 0
        ? `<div class="qf-user-message"><div class="user-message-container"><span class="bubble-text">${text}</span></div></div>`
        : `<div class="qf-assistant-message"><p>${text}</p></div>`)).join('')}
    </div>`
  return Array.from(document.querySelectorAll<HTMLElement>('.qf-message-list > div'))
    .map((element, index) => ({ element, text: texts[index] }))
}

/** 模拟 `MessageList` 的布局副作用：把当前窗口的全量索引写回每一行。 */
function stampIndexes(rows: Row[], windowStart: number) {
  rows.forEach((row, index) => {
    row.element.dataset.messageIndex = String(windowStart + index)
  })
}

function messagesFrom(texts: string[]) {
  return texts.map((text, index) => (index % 2 === 0
    ? { role: 'user', content: text, timestamp: 1_750_000_000_000 + index }
    : { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_750_000_000_000 + index })) as never
}

const texts = ['第一个问题', '第一个回答', '第二个问题']

function decorate(rows: Row[], options: {
  texts?: string[]
  windowStart: number
  onRollbackFromMessage?: (index: number) => void
  onEditMessageAndResend?: (index: number, text: string) => Promise<boolean>
  onRetryFromMessage?: (index: number) => void
  onCopyAnswer?: (text: string) => void
  getMessageAtFullIndex?: (fullIndex: number) => never | undefined
}) {
  stampIndexes(rows, options.windowStart)
  decorateMessages({
    panel: document.body,
    getMessages: () => messagesFrom(options.texts ?? texts),
    messageIndexOffset: options.windowStart,
    getMessageAtFullIndex: options.getMessageAtFullIndex,
    isStreaming: () => false,
    onCopyAnswer: options.onCopyAnswer ?? vi.fn(),
    onRollbackFromMessage: options.onRollbackFromMessage ?? vi.fn(),
    onEditMessageAndResend: options.onEditMessageAndResend,
    onRetryFromMessage: options.onRetryFromMessage ?? vi.fn(),
    onForkFromMessage: vi.fn(),
    disableFork: false,
  })
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('decorated actions read the live message index', () => {
  it('submits the inline edit with the row index from the current window, not the captured one', async () => {
    const rows = buildList(texts)
    const onEditMessageAndResend = vi.fn(async () => true)

    decorate(rows, { windowStart: 10, onEditMessageAndResend })
    decorate(rows, { windowStart: 4, onEditMessageAndResend })

    const rollback = rows[0].element.querySelector<HTMLButtonElement>('button[data-quickforge-action="rollback"]')
    expect(rollback).not.toBeNull()
    rollback?.click()

    const textarea = rows[0].element.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.value).toBe('第一个问题')
    ;(rows[0].element.querySelector(`.${INLINE_EDITOR_CLASS}-submit`) as HTMLButtonElement).click()

    await vi.waitFor(() => expect(onEditMessageAndResend).toHaveBeenCalledTimes(1))
    expect(onEditMessageAndResend).toHaveBeenCalledWith(4, '第一个问题')
  })

  it('retries the last user turn by its live index', () => {
    const rows = buildList(texts)
    const onRetryFromMessage = vi.fn()

    decorate(rows, { windowStart: 10, onRetryFromMessage })
    decorate(rows, { windowStart: 4, onRetryFromMessage })

    const retry = rows[2].element.querySelector<HTMLButtonElement>('button[data-quickforge-action="retry"]')
    expect(retry).not.toBeNull()
    retry?.click()

    expect(onRetryFromMessage).toHaveBeenCalledWith(6)
  })

  it('copies the message the host currently holds at that index', async () => {
    const rows = buildList(texts)
    const onCopyAnswer = vi.fn()
    let current = messagesFrom(texts) as never[]
    const getMessageAtFullIndex = vi.fn((fullIndex: number) => current[fullIndex] as never)

    decorate(rows, { windowStart: 0, onCopyAnswer, getMessageAtFullIndex })
    current = messagesFrom(['第一个问题', '最终回答', '第二个问题']) as never[]
    decorate(rows, { windowStart: 0, onCopyAnswer, getMessageAtFullIndex })

    const copy = rows[1].element.querySelector<HTMLButtonElement>('button[data-quickforge-action="copy"]')
    expect(copy).not.toBeNull()
    copy?.click()

    await vi.waitFor(() => expect(onCopyAnswer).toHaveBeenCalledWith('最终回答'))
    expect(getMessageAtFullIndex).toHaveBeenCalledWith(1)
  })
})
