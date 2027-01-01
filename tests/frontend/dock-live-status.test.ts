import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appCss } from '../helpers/app-css'

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) => {
    if (!params) return key
    return `${key}:${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(',')}`
  },
}))

import { resolveDockLiveStatus, type DockLiveStatus } from '../../src/components/chat/panel-decoration/dock-live-status'
import { createScrollToBottomButton } from '../../src/components/chat/panel-decoration/scroll-to-bottom-button'

describe('resolveDockLiveStatus', () => {
  const baseInput = {
    sessionId: 'sess-1',
    sideChatMode: false,
    isStreaming: false,
    pendingToolApproval: null,
    pendingAsk: null,
    messages: [],
    streamingMessage: undefined,
    pendingToolCalls: new Set<string>(),
  }

  it('prioritizes tool approval over ask and streaming activity', () => {
    const status = resolveDockLiveStatus({
      ...baseInput,
      isStreaming: true,
      pendingToolApproval: { sessionId: 'sess-1', toolCallId: 'tc-1', toolName: 'run_command' },
      pendingAsk: { sessionId: 'sess-1', askId: 'ask-1', questions: [{ question: 'q' }] },
      messages: [
        {
          role: 'toolResult',
          toolName: 'todo_write',
          toolCallId: 'todo-1',
          isError: false,
          details: { todos: [{ content: 'Step 1', status: 'completed' }, { content: 'Step 2', status: 'in_progress' }] },
        },
      ],
    })

    expect(status).toEqual({
      kind: 'approval',
      label: 'dockLiveApproval:tool=runCommand',
      actionLabel: 'dockLiveApprovalAction',
      todoCount: '1/2',
    })
  })

  it('ignores approvals or asks from another session or in side chat mode', () => {
    expect(resolveDockLiveStatus({
      ...baseInput,
      pendingToolApproval: { sessionId: 'other-session', toolCallId: 'tc-1', toolName: 'run_command' },
    })).toEqual({ kind: 'idle', label: '' })

    expect(resolveDockLiveStatus({
      ...baseInput,
      sideChatMode: true,
      pendingToolApproval: { sessionId: 'sess-1', toolCallId: 'tc-1', toolName: 'run_command' },
    })).toEqual({ kind: 'idle', label: '' })
  })

  it('reports pending ask when no tool approval is active', () => {
    const status = resolveDockLiveStatus({
      ...baseInput,
      pendingAsk: { sessionId: 'sess-1', askId: 'ask-1', questions: [{ question: 'Choose' }] },
    })

    expect(status).toEqual({
      kind: 'ask',
      label: 'dockLiveAsk',
      actionLabel: 'dockLiveAskAction',
      todoCount: undefined,
    })
  })

  it('surfaces active running tool with summary and incomplete todo count while streaming', () => {
    const status = resolveDockLiveStatus({
      ...baseInput,
      isStreaming: true,
      pendingToolCalls: new Set(['call-cmd']),
      messages: [
        {
          role: 'toolResult',
          toolName: 'todo_write',
          toolCallId: 'todo-1',
          isError: false,
          details: { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress' }, { content: 'C', status: 'pending' }] },
        },
        {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 'call-cmd', name: 'run_command', arguments: { command: 'npm run test -- tests/frontend' } },
          ],
        },
      ],
    })

    expect(status).toEqual({
      kind: 'running',
      label: 'runCommand · npm run test -- tests/frontend',
      actionLabel: 'dockLiveJumpToBottom',
      todoCount: '1/3',
      shimmer: true,
    })
  })

  it('falls back to thinking or replying phase when no tool call is pending', () => {
    expect(resolveDockLiveStatus({
      ...baseInput,
      isStreaming: true,
      streamingMessage: {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'analyzing...' }],
      },
    })).toEqual({
      kind: 'running',
      label: 'dockLiveThinking',
      actionLabel: 'dockLiveJumpToBottom',
      todoCount: undefined,
      shimmer: true,
    })

    expect(resolveDockLiveStatus({
      ...baseInput,
      isStreaming: true,
      streamingMessage: {
        role: 'assistant',
        content: [{ type: 'text', text: 'Here is the result' }],
      },
    })).toEqual({
      kind: 'running',
      label: 'dockLiveReplying',
      actionLabel: 'dockLiveJumpToBottom',
      todoCount: undefined,
      shimmer: true,
    })
  })
})

class FakeElement {
  tagName: string
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  type = ''
  innerHTML = ''
  title = ''
  textContent = ''
  private classSet = new Set<string>()
  private attributes = new Map<string, string>()
  private listeners = new Map<string, Array<(event: Partial<Event>) => void>>()

  constructor(tag: string) {
    this.tagName = tag
  }

  get className() {
    return [...this.classSet].join(' ')
  }

  set className(value: string) {
    this.classSet = new Set(value.split(/\s+/).filter(Boolean))
  }

  get classList() {
    return {
      add: (...names: string[]) => names.forEach((name) => this.classSet.add(name)),
      remove: (...names: string[]) => names.forEach((name) => this.classSet.delete(name)),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !this.classSet.has(name)
        if (next) this.classSet.add(name)
        else this.classSet.delete(name)
        return next
      },
      contains: (name: string) => this.classSet.has(name),
    }
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }

  addEventListener(type: string, listener: (event: Partial<Event>) => void) {
    const arr = this.listeners.get(type) ?? []
    arr.push(listener)
    this.listeners.set(type, arr)
  }

  removeEventListener(type: string, listener: (event: Partial<Event>) => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item !== listener))
  }

  dispatch(type: string, event: Partial<Event> = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
  }

  append(child: FakeElement) {
    child.parentElement?.removeChild(child)
    this.children.push(child)
    child.parentElement = this
  }

  removeChild(child: FakeElement) {
    this.children = this.children.filter((item) => item !== child)
    child.parentElement = null
  }

  remove() {
    this.parentElement?.removeChild(this)
  }
}

describe('scroll-to-bottom adaptive dock capsule', () => {
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document

  beforeEach(() => {
    vi.stubGlobal('window', {
      performance: { now: () => 1000 },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      matchMedia: vi.fn(() => ({ matches: false })),
    })
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) })
  })

  afterEach(() => {
    vi.stubGlobal('window', originalWindow)
    vi.stubGlobal('document', originalDocument)
  })

  it('morphs between idle, running, and approval modes while keeping badge at children[0]', () => {
    const scrollContainer = Object.assign(new FakeElement('div'), {
      scrollTop: 100,
      scrollHeight: 1400,
      clientHeight: 500,
      scrollTo: vi.fn(),
    })
    const shell = new FakeElement('div')
    const panel = {
      querySelector: (selector: string) => {
        if (selector === '.qf-chat-panel .qf-scroll-container') return scrollContainer
        if (selector === '.quickforge-composer-shell') return shell
        return null
      },
    } as unknown as HTMLElement

    let liveStatus: DockLiveStatus = { kind: 'idle', label: '' }
    const controller = createScrollToBottomButton({
      panel,
      returnToTail: vi.fn(),
      onJumpSettled: vi.fn(),
      getLiveStatus: () => liveStatus,
    })

    controller.setup()
    const button = shell.children[0]
    expect(button.getAttribute('data-dock-mode')).toBe('idle')
    expect(button.children[0].classList.contains('quickforge-scroll-bottom-badge')).toBe(true)

    liveStatus = {
      kind: 'running',
      label: 'runCommand · npm test',
      actionLabel: 'dockLiveJumpToBottom',
      todoCount: '2/4',
      shimmer: true,
    }
    controller.syncLiveStatus()
    expect(button.getAttribute('data-dock-mode')).toBe('running')
    expect(button.getAttribute('aria-label')).toBe('runCommand · npm test · dockLiveJumpToBottom')

    const liveWrap = button.children[1]
    expect(liveWrap.children[1].textContent).toBe('runCommand · npm test')
    expect(liveWrap.children[1].getAttribute('data-shimmer')).toBe('true')
    expect(liveWrap.children[2].textContent).toBe('2/4')
    expect(liveWrap.children[2].classList.contains('is-empty')).toBe(false)
    expect(liveWrap.children[4].textContent).toBe('dockLiveJumpToBottom')

    liveStatus = {
      kind: 'approval',
      label: 'dockLiveApproval:tool=runCommand',
      actionLabel: 'dockLiveApprovalAction',
    }
    controller.syncLiveStatus()
    expect(button.getAttribute('data-dock-mode')).toBe('approval')
    expect(liveWrap.children[1].getAttribute('data-shimmer')).toBe('false')
    expect(liveWrap.children[2].classList.contains('is-empty')).toBe(true)

    liveStatus = { kind: 'idle', label: '' }
    controller.syncLiveStatus()
    expect(button.getAttribute('data-dock-mode')).toBe('idle')
    expect(button.getAttribute('aria-label')).toBe('scrollToBottomLabel')
  })

  it('ships adaptive capsule and TodoWrite mutual-exclusion CSS contracts', () => {
    expect(appCss).toContain('.quickforge-scroll-bottom-button[data-dock-mode]:not([data-dock-mode="idle"])')
    expect(appCss).toContain('.quickforge-scroll-bottom-button[data-dock-mode="approval"]')
    expect(appCss).toContain('.quickforge-composer-stack:has(.quickforge-scroll-bottom-button.is-visible[data-dock-mode]:not([data-dock-mode="idle"])) > .quickforge-todo-summary')
    expect(appCss).toContain('@keyframes quickforge-dock-live-pulse')
  })
})
