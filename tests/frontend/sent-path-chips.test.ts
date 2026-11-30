// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UserMessage } from '../../src/components/chat/surface/UserMessage'
import { createQueuedMessage, normalizeStoredMessageQueueState, queuedMessagePrompt, replaceQueuedMessageText } from '../../src/lib/message-queue'
import { draftTextFromUserMessage } from '../../src/lib/message-utils'

const path = 'C:\\My Folder\\README.md'
const token = `"${path}"`
const content = `请看 ${token}，手动输入：${token}`
const start = content.indexOf(token)
const ranges = [{ start, end: start + token.length }]
function bubble(raw?: unknown) {
  const message = { role: 'user' as const, timestamp: 1, content, details: { pastedFilePaths: raw } }
  const el = document.createElement('div')
  el.innerHTML = renderToStaticMarkup(createElement(UserMessage, { message }))
  return { el, message }
}
describe('sent pasted-file chips', () => {
  it('renders only the pasted occurrence, with no delete action, keeping the copy source intact', () => {
    const { el, message } = bubble(ranges)
    const chip = el.querySelector<HTMLElement>('.quickforge-context-chip')!
    expect(chip.title).toBe(path)
    expect(chip.textContent).toBe('README.md')
    expect(chip.querySelector('button')).toBeNull()
    expect(el.textContent?.split(path)).toHaveLength(2)
    expect(draftTextFromUserMessage(message)).toBe(content)
  })
  it('does not guess paths or hide text based on malformed metadata', () => {
    for (const raw of [undefined, [{start: 0, end: 2}], [...ranges, ...ranges]]) {
      expect(bubble(raw).el.querySelector('.quickforge-context-chip')).toBeNull()
    }
  })
  it('keeps provenance after queue trim and storage but not after rewriting the item', () => {
    const queued = createQueuedMessage('  '+content, ranges.map(r => ({ start: r.start+2, end: r.end+2 })))!
    const [saved] = normalizeStoredMessageQueueState(JSON.parse(JSON.stringify({ items: [queued] }))).items
    expect(queuedMessagePrompt(saved)).toMatchObject({content, details: { pastedFilePaths: ranges }})
    expect(queuedMessagePrompt(replaceQueuedMessageText([saved], saved.id, '/typed')![0])).toBe('/typed')
  })
})
