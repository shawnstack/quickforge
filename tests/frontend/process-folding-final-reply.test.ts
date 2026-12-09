// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }), { virtual: true })

import { decorateProcessBlocks, releaseProcessGroups } from '../../src/components/chat/panel-decoration/process-folding'

/**
 * 「工具调用 → 思考 → 最终回复」后最终回复被折进过程组的复现防线。
 * 用户 DOM 取证确认：回复已渲染但被折叠层隐藏（刷新后恢复）。
 * 本测试用 jsdom 构建真实 DOM 结构，按服务端日志实证的时序驱动装饰层，
 * 断言最终回复的 markdown 始终不被搬进 .quickforge-process-group。
 */

function el(tag: string, className: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  return node
}

function buildAssistant(opts: { thinking?: string; toolCall?: boolean; text?: string }): HTMLElement {
  const assistant = el('div', 'qf-assistant-message')
  const stack = el('div', 'flex flex-col gap-1.5 px-4')
  assistant.appendChild(stack)
  ;(assistant as HTMLElement & { message?: unknown }).message = {
    role: 'assistant',
    content: [
      ...(opts.thinking !== undefined ? [{ type: 'thinking', thinking: opts.thinking }] : []),
      ...(opts.toolCall ? [{ type: 'toolCall', id: 'call-1', name: 'run_command' }] : []),
      ...(opts.text !== undefined ? [{ type: 'text', text: opts.text }] : []),
    ],
  }
  if (opts.thinking !== undefined) {
    const thinking = el('div', 'qf-thinking-block')
    thinking.textContent = opts.thinking
    stack.appendChild(thinking)
  }
  if (opts.toolCall) {
    const tool = el('div', 'qf-tool-message')
    tool.textContent = 'run_command'
    stack.appendChild(tool)
  }
  if (opts.text !== undefined) {
    const markdown = el('div', 'qf-markdown-block')
    markdown.textContent = opts.text
    stack.appendChild(markdown)
  }
  return assistant
}

function buildPanel(): { panel: HTMLElement; list: HTMLElement } {
  const panel = el('div', 'qf-chat-panel')
  const list = el('div', 'qf-message-list')
  panel.appendChild(list)
  document.body.appendChild(panel)
  return { panel, list }
}

function insideProcessGroup(node: HTMLElement): boolean {
  return node.closest('.quickforge-process-group') !== null
}

describe('process folding: final reply after tool + thinking stays visible', () => {
  let panel: HTMLElement
  let list: HTMLElement
  let user: HTMLElement
  let a1: HTMLElement
  let a2: HTMLElement

  beforeEach(() => {
    document.body.innerHTML = ''
    const built = buildPanel()
    panel = built.panel
    list = built.list
    user = el('div', 'qf-user-message')
    user.textContent = 'go'
    a1 = buildAssistant({ thinking: 'need a tool', toolCall: true })
    a2 = buildAssistant({ thinking: 'analyzing' })
    list.append(user, a1, a2)
  })

  it('user scenario: a2 text must never be folded into the process group', () => {
    list.removeChild(a2)
    decorateProcessBlocks(panel, [user, a1], true)

    list.appendChild(a2)
    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(a1.querySelector('.qf-thinking-block') as HTMLElement)).toBe(true)

    const stack = a2.querySelector('.flex') as HTMLElement
    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.appendChild(text)
    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(text)).toBe(false)

    decorateProcessBlocks(panel, [user, a1, a2], false)
    expect(insideProcessGroup(text)).toBe(false)
    expect(text.isConnected).toBe(true)
  })

  it('late decoration without streaming phase: text present from the start still stays visible', () => {
    const stack = a2.querySelector('.flex') as HTMLElement
    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.appendChild(text)
    decorateProcessBlocks(panel, [user, a1, a2], false)
    expect(insideProcessGroup(text)).toBe(false)
    document.querySelectorAll('.qf-thinking-block').forEach((node) => {
      expect(insideProcessGroup(node as HTMLElement)).toBe(true)
    })
  })

  it('final summary survives a DOM node rebuild between streaming and turn end (React remount drops marks)', () => {
    const stack = a2.querySelector('.flex') as HTMLElement
    const streamingText = el('div', 'qf-markdown-block')
    streamingText.textContent = 'the final answer'
    stack.appendChild(streamingText)
    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(streamingText)).toBe(false)

    const rebuiltText = el('div', 'qf-markdown-block')
    rebuiltText.textContent = 'the final answer'
    stack.replaceChild(rebuiltText, streamingText)

    decorateProcessBlocks(panel, [user, a1, a2], false)
    expect(insideProcessGroup(rebuiltText)).toBe(false)
    expect(rebuiltText.isConnected).toBe(true)
  })

  it('user bug: empty mark from thinking-only phase must be cleared when final text lands before turn end', () => {
    const stack = a2.querySelector('.flex') as HTMLElement

    const a2Thinking = a2.querySelector('.qf-thinking-block') as HTMLElement
    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(a2Thinking)).toBe(true)
    expect(a2.classList.contains('quickforge-process-source-empty')).toBe(true)

    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.appendChild(text)

    decorateProcessBlocks(panel, [user, a1, a2], false)

    expect(a2.classList.contains('quickforge-process-source-empty')).toBe(false)
    expect(insideProcessGroup(text)).toBe(false)
    expect(text.isConnected).toBe(true)
  })

  it('user bug: thinking rebuilt by React at turn end must be folded again without a refresh', () => {
    const a2Thinking = a2.querySelector('.qf-thinking-block') as HTMLElement
    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(a2Thinking)).toBe(true)

    releaseProcessGroups(panel)
    const stack = a2.querySelector('.flex') as HTMLElement
    const committedThinking = el('div', 'qf-thinking-block')
    committedThinking.textContent = 'analyzing'
    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.replaceChildren(committedThinking, text)

    decorateProcessBlocks(panel, [user, a1, a2], false)
    expect(insideProcessGroup(committedThinking)).toBe(true)
    expect(insideProcessGroup(text)).toBe(false)
    expect(document.querySelectorAll('.qf-thinking-block')).toHaveLength(2)
  })

  it('user bug: a folded thinking block left in its message row is folded back into the process group', () => {
    const a2Thinking = a2.querySelector('.qf-thinking-block') as HTMLElement
    const stack = a2.querySelector('.flex') as HTMLElement
    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.appendChild(text)

    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(a2Thinking)).toBe(true)

    const group = panel.querySelector('.quickforge-process-group') as HTMLElement
    stack.insertBefore(a2Thinking, text)
    a2Thinking.setAttribute('data-quickforge-process-folded', 'true')

    decorateProcessBlocks(panel, [user, a1, a2], false)

    expect(insideProcessGroup(a2Thinking)).toBe(true)
    expect(a2Thinking.getAttribute('data-quickforge-process-folded')).toBe('true')
    expect(insideProcessGroup(text)).toBe(false)
    expect(group.isConnected).toBe(false)
  })

  it('user bug: a thinking block marked folded but rendered back in its row must fold again', () => {
    const a1Thinking = a1.querySelector('.qf-thinking-block') as HTMLElement
    const a2Thinking = a2.querySelector('.qf-thinking-block') as HTMLElement
    const stack = a2.querySelector('.flex') as HTMLElement
    const text = el('div', 'qf-markdown-block')
    text.textContent = 'the final answer'
    stack.appendChild(text)
    ;(a2 as HTMLElement & { message?: { content: unknown[] } }).message?.content.push({ type: 'text', text: 'the final answer' })

    decorateProcessBlocks(panel, [user, a1, a2], true)
    expect(insideProcessGroup(a2Thinking)).toBe(true)

    releaseProcessGroups(panel)
    a1Thinking.setAttribute('data-quickforge-process-folded', 'true')
    a2Thinking.setAttribute('data-quickforge-process-folded', 'true')

    decorateProcessBlocks(panel, [user, a1, a2], false)

    expect(insideProcessGroup(a2Thinking)).toBe(true)
    expect(a2Thinking.getAttribute('data-quickforge-process-folded')).toBe('true')
    expect(insideProcessGroup(text)).toBe(false)
  })
})

describe('process folding: a background command callback starts a new turn', () => {
  it('keeps the assistant output after the notice out of the previous turn group', () => {
    document.body.innerHTML = ''
    const { panel, list } = buildPanel()
    const user = el('div', 'qf-user-message')
    user.textContent = 'run the build in the background'
    const before = buildAssistant({ thinking: 'first turn work', toolCall: true })
    const notice = el('div', 'qf-user-message quickforge-background-command-notice')
    notice.setAttribute('data-quickforge-background-command', 'true')
    const after = buildAssistant({ thinking: 'second turn work', toolCall: true, text: 'second answer' })
    list.append(user, before, notice, after)

    decorateProcessBlocks(panel, [user, before, notice, after], false)

    expect(panel.querySelectorAll('.quickforge-process-group')).toHaveLength(2)
    const beforeGroup = before.querySelector('.qf-thinking-block')?.closest('.quickforge-process-group')
    const afterGroup = after.querySelector('.qf-thinking-block')?.closest('.quickforge-process-group')
    expect(beforeGroup).not.toBeNull()
    expect(afterGroup).not.toBeNull()
    expect(beforeGroup).not.toBe(afterGroup)
    expect(insideProcessGroup(after.querySelector('.qf-markdown-block') as HTMLElement)).toBe(false)
  })
})
