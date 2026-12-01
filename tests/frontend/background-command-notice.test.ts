// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 断言对着键名，文案改动不影响契约。
vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) =>
    params ? `${key}(${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(',')})` : key,
}))

import { MessageList } from '../../src/components/chat/surface/MessageList'
import { BackgroundCommandNotice } from '../../src/components/chat/surface/BackgroundCommandNotice'
import {
  backgroundCommandNoticeDetailsOf,
  backgroundCommandNoticeViewOf,
} from '../../src/components/chat/surface/background-command-notice'
import type { AgentMessage, AssistantMessage as AssistantMessageType, Usage } from '../../src/components/chat/surface/ChatTypes'

const NOTICE_TEXT = [
  '<task-notification>',
  'Task task-1 exited.',
  'Command: npm test',
  'Status: completed',
  'Exit code: 0',
  'Output file: C:\\logs\\commands\\cmd-1.log',
  '</task-notification>',
].join('\n')

function usage(): Usage {
  return {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
}

function userMessage(content: string, timestamp: number): AgentMessage {
  return { role: 'user', content, timestamp }
}

function assistantMessage(timestamp: number): AssistantMessageType {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'ok' }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: usage(),
    stopReason: 'stop',
    timestamp,
  }
}

function noticeMessage(overrides: { status?: string; content?: string; timestamp?: number } = {}): AgentMessage {
  return {
    role: 'user',
    content: overrides.content ?? NOTICE_TEXT,
    timestamp: overrides.timestamp ?? 3,
    details: {
      quickforgeBackgroundCommand: {
        taskId: 'task-1',
        toolCallId: 'call-1',
        outputFile: 'C:\\logs\\commands\\cmd-1.log',
        status: overrides.status ?? 'completed',
      },
    },
  } as unknown as AgentMessage
}

function settledToolResult(details: Record<string, unknown>): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId: 'call-1',
    toolName: 'run_command',
    content: [{ type: 'text', text: 'done' }],
    isError: false,
    timestamp: 2,
    details,
  } as unknown as AgentMessage
}

describe('background command notice projection', () => {
  it('only recognises the marked internal user message', () => {
    expect(backgroundCommandNoticeDetailsOf(noticeMessage())).toMatchObject({ taskId: 'task-1', toolCallId: 'call-1' })
    expect(backgroundCommandNoticeDetailsOf(userMessage('<task-notification> typo', 1))).toBeNull()
    expect(backgroundCommandNoticeDetailsOf({ role: 'toolResult', details: {} })).toBeNull()
  })

  it('reads command, exit code and duration from the settled toolResult', () => {
    const view = backgroundCommandNoticeViewOf(
      noticeMessage(),
      settledToolResult({ command: 'npm test', code: 0, durationMs: 42_000 }),
    )
    expect(view).toMatchObject({
      status: 'completed',
      command: 'npm test',
      exitCode: 0,
      durationMs: 42_000,
      outputFile: 'C:\\logs\\commands\\cmd-1.log',
    })
    expect(view?.text).toContain('<task-notification>')
  })

  it('falls back to the toolResult when the notice carries no status', () => {
    const failed = backgroundCommandNoticeViewOf(
      noticeMessage({ status: '' }),
      settledToolResult({ command: 'x', code: 2 }),
    )
    expect(failed?.status).toBe('failed')

    const timedOut = backgroundCommandNoticeViewOf(
      noticeMessage({ status: '' }),
      settledToolResult({ command: 'x', timedOut: true }),
    )
    expect(timedOut?.status).toBe('timed_out')

    // toolResult 被压缩/裁剪掉了：仍要说清「结束了」，不能没有这一行。
    const orphan = backgroundCommandNoticeViewOf(noticeMessage({ status: 'aborted' }))
    expect(orphan?.status).toBe('aborted')
    expect(orphan?.command).toBeUndefined()
  })

  it('reads the raw text from array content too', () => {
    const message = {
      role: 'user',
      content: [{ type: 'text', text: '<task-notification>part A</task-notification>' }],
      timestamp: 4,
      details: { quickforgeBackgroundCommand: { taskId: 'task-2', status: 'failed' } },
    }
    expect(backgroundCommandNoticeViewOf(message)?.text).toContain('part A')
  })
})

describe('BackgroundCommandNotice row', () => {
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

  function render(message: AgentMessage, toolResult?: AgentMessage) {
    act(() => {
      root.render(createElement(BackgroundCommandNotice, { message, toolResult }))
    })
    return container.querySelector<HTMLElement>('[data-quickforge-background-command="true"]')
  }

  it('renders one collapsed summary line', () => {
    const row = render(noticeMessage(), settledToolResult({ command: 'npm test', code: 0, durationMs: 42_000 }))
    expect(row).not.toBeNull()
    expect(row?.getAttribute('role')).toBe('note')
    expect(row?.querySelector('.quickforge-background-command-notice-status')?.textContent)
      .toBe('backgroundCommandNoticeCompleted')
    expect(row?.textContent).toContain('npm test')
    expect(row?.textContent).toContain('backgroundTaskExitCode(code=0)')
    expect(row?.textContent).toContain('42s')
    // 默认收起：正文不占高度。
    expect(row?.querySelector('.quickforge-background-command-notice-body')).toBeNull()
  })

  it('expands to the raw task-notification text', () => {
    const row = render(noticeMessage())
    const toggle = row?.querySelector('button')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')

    act(() => {
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(row?.querySelector('button')?.getAttribute('aria-expanded')).toBe('true')
    expect(row?.querySelector('.quickforge-background-command-notice-body')?.textContent).toContain('task-1 exited')
  })

  it('is a real message row so the decoration pass and process folding keep the turn boundary', () => {
    // 过程折叠按 `.qf-user-message` 切轮：这一行漏掉该 class，回调之后的 assistant
    // 输出就会被并进上一轮、折进上一轮的过程组。动作由装饰层按标记提前返回。
    const row = render(noticeMessage())
    expect(row?.className).toContain('qf-user-message')
    expect(row?.getAttribute('data-quickforge-background-command')).toBe('true')
  })
})

describe('MessageList renders the background command callback in the stream', () => {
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

  function renderList(messages: AgentMessage[]) {
    act(() => {
      root.render(createElement(MessageList, { messages, tools: [] }))
    })
    return Array.from(container.querySelectorAll<HTMLElement>('.qf-message-list > *'))
  }

  it('inserts its own row at the message position without shifting later rows', () => {
    const rows = renderList([
      userMessage('run the build', 1),
      assistantMessage(2),
      noticeMessage({ timestamp: 3 }),
      assistantMessage(4),
    ])

    expect(rows).toHaveLength(4)
    const noticeRow = rows[2]
    expect(noticeRow.getAttribute('data-quickforge-background-command')).toBe('true')

    // 它和普通消息行一样拿绝对下标（装饰层与滚动锚点都按这个下标配对它）；
    // 它之后的 assistant 行不会被挤掉，也不会拿到别人的下标。
    expect(noticeRow.className).toContain('qf-user-message')
    expect(noticeRow.dataset.messageIndex).toBe('2')
    expect(rows[0].dataset.messageIndex).toBe('0')
    expect(rows[1].dataset.messageIndex).toBe('1')
    expect(rows[3].dataset.messageIndex).toBe('3')
  })

  it('renders the settled terminal state from the paired toolResult', () => {
    const rows = renderList([
      userMessage('run the build', 1),
      assistantMessage(2),
      settledToolResult({ command: 'npm run build', code: 0, durationMs: 90_000 }),
      noticeMessage({ timestamp: 3 }),
    ])

    const noticeRow = rows[2]
    expect(noticeRow.getAttribute('data-quickforge-background-command')).toBe('true')
    expect(noticeRow.textContent).toContain('npm run build')
    expect(noticeRow.textContent).toContain('backgroundCommandNoticeCompleted')
    expect(noticeRow.textContent).toContain('1m30s')
    // toolResult 本身仍然不渲染 standalone 行。
    expect(rows).toHaveLength(3)
  })
})
