import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildConversationTurns,
  createConversationTurnResolver,
  shouldShowTurnNavigation,
  TURN_NAVIGATION_MIN_TURNS,
} from '../../src/components/chat/turn-navigation-data'
import { createTurnNavigation } from '../../src/components/chat/turn-navigation'
import { appCss } from '../helpers/app-css'

function user(content: unknown, role = 'user') {
  return { role, content, timestamp: 0 }
}

function assistant(text: string) {
  return { role: 'assistant', content: [{ type: 'text', text }], timestamp: 0 }
}

function goalPrompt(kind: 'planning' | 'execution', content: string) {
  return { role: 'user', content, timestamp: 0, metadata: { quickforgeGoalRun: kind } }
}

describe('conversation turn navigation', () => {
  it('hides the rail and its tooltip while another session is loading', () => {
    const css = appCss

    expect(css).toContain('.quickforge-conversation-loading ~ * .quickforge-turn-navigation')
    expect(css).toContain('body:has(.quickforge-conversation-loading) .quickforge-turn-navigation-tooltip')
  })

  it('only shows the rail from the fifth turn', () => {
    expect(TURN_NAVIGATION_MIN_TURNS).toBe(5)
    expect(shouldShowTurnNavigation(4)).toBe(false)
    expect(shouldShowTurnNavigation(5)).toBe(true)
  })

  it('pairs each user message with the final assistant message before the next turn', () => {
    const turns = buildConversationTurns([
      user('first question'),
      assistant('tool preface'),
      { role: 'toolResult', toolCallId: 'call-1', content: 'result', timestamp: 0 },
      assistant('first final answer'),
      user('second question'),
      assistant('second final answer'),
    ] as never[], false)

    expect(turns).toEqual([
      { messageIndex: 0, userText: 'first question', finalAnswerText: 'first final answer', isGenerating: false },
      { messageIndex: 4, userText: 'second question', finalAnswerText: 'second final answer', isGenerating: false },
    ])
  })

  it('supports attachment user messages and keeps an empty preview for attachment-only turns', () => {
    const turns = buildConversationTurns([
      user([{ type: 'image', data: 'example' }], 'user-with-attachments'),
      assistant('answer'),
    ] as never[], false)

    expect(turns[0]).toMatchObject({ userText: '', finalAnswerText: 'answer' })
  })

  it('marks only the latest turn as generating while streaming', () => {
    const turns = buildConversationTurns([
      user('done'),
      assistant('done answer'),
      user('active'),
      assistant('intermediate tool text'),
    ] as never[], true)

    expect(turns[0].isGenerating).toBe(false)
    expect(turns[1]).toMatchObject({ finalAnswerText: 'intermediate tool text', isGenerating: true })
  })

  it('keeps turns without an assistant answer', () => {
    expect(buildConversationTurns([user('unanswered')] as never[], false)).toEqual([
      { messageIndex: 0, userText: 'unanswered', finalAnswerText: '', isGenerating: false },
    ])
  })

  it('does not spend a navigation tick on a background command notification', () => {
    const turns = buildConversationTurns([
      user('first question'),
      assistant('first final answer'),
      {
        role: 'user',
        content: '<task-notification>\nbuild finished',
        timestamp: 0,
        details: { quickforgeBackgroundCommand: { taskId: 'task-1' } },
      },
      assistant('reacted to the notification'),
      user('second question'),
      assistant('second final answer'),
    ] as never[], false)

    expect(turns).toEqual([
      { messageIndex: 0, userText: 'first question', finalAnswerText: 'first final answer', isGenerating: false },
      { messageIndex: 4, userText: 'second question', finalAnswerText: 'second final answer', isGenerating: false },
    ])
  })

  it('counts only real turns towards the rail threshold', () => {
    const notification = {
      role: 'user',
      content: '<task-notification>\ntask finished',
      timestamp: 0,
      details: { quickforgeBackgroundCommand: { taskId: 'task-2' } },
    }
    const messages = [
      user('q1'), assistant('a1'),
      user('q2'), assistant('a2'),
      notification,
      user('q3'), assistant('a3'),
      user('q4'), assistant('a4'),
    ]

    expect(buildConversationTurns(messages as never[], false)).toHaveLength(4)
    expect(shouldShowTurnNavigation(buildConversationTurns(messages as never[], false).length)).toBe(false)
  })

  it('skips goal internal planning and execution prompts and keeps the real turn boundary', () => {
    const turns = buildConversationTurns([
      user('start goal task'), assistant('goal created'),
      goalPrompt('planning', 'plan the goal steps'), assistant('goal plan ready'),
      goalPrompt('execution', 'continue goal execution round 1'), assistant('round 1 finished'),
      user('follow-up question'), assistant('follow-up answer'),
    ] as never[], false)
    expect(turns).toEqual([
      { messageIndex: 0, userText: 'start goal task', finalAnswerText: 'goal created', isGenerating: false },
      { messageIndex: 6, userText: 'follow-up question', finalAnswerText: 'follow-up answer', isGenerating: false },
    ])
  })

  it('does not leak goal continuation replies into an unanswered real turn', () => {
    const turns = buildConversationTurns([
      user('kick off goal'),
      goalPrompt('planning', 'planning round'), assistant('internal planning output'),
      goalPrompt('execution', 'execution round'), assistant('internal execution output'),
    ] as never[], false)
    expect(turns).toEqual([{ messageIndex: 0, userText: 'kick off goal', finalAnswerText: '', isGenerating: false }])
  })

  it('excludes goal internal prompts from the rail visibility threshold', () => {
    const messages = [
      user('q1'), assistant('a1'),
      goalPrompt('planning', 'planning round'), assistant('plan'),
      goalPrompt('execution', 'execution round'), assistant('step 1'),
      user('q2'), assistant('a2'), user('q3'), assistant('a3'), user('q4'), assistant('a4'),
    ]
    const turns = buildConversationTurns(messages as never[], false)
    expect(turns.map((turn) => turn.messageIndex)).toEqual([0, 6, 8, 10])
    expect(shouldShowTurnNavigation(turns.length)).toBe(false)
  })

  it('reuses the turn model while the message array and streaming flag are unchanged', () => {
    const resolveTurns = createConversationTurnResolver()
    let contentReads = 0
    const messages = [
      { role: 'user', get content() { contentReads += 1; return 'first question' }, timestamp: 0 },
      assistant('first answer'),
    ] as never[]

    const first = resolveTurns(messages, false)
    expect(contentReads).toBe(1)

    expect(resolveTurns(messages, false)).toBe(first)
    expect(contentReads).toBe(1)

    expect(resolveTurns(messages.slice(), false)).not.toBe(first)
    expect(contentReads).toBe(2)
    expect(resolveTurns(messages.slice(), true)[0].isGenerating).toBe(true)
  })
})

type FakeElement = {
  tagName: string
  className: string
  dataset: Record<string, string>
  attributes: Record<string, string>
  title: string
  type: string
  hidden: boolean
  clientHeight: number
  clientRects: unknown[]
  scrollTop: number
  scrollTo?: (options: { top: number }) => void
  children: FakeElement[]
  parentElement: FakeElement | null
  isConnected?: boolean
  listeners: Record<string, Array<(event?: unknown) => void>>
  getBoundingClientRect: () => { top: number }
  getClientRects: () => unknown[]
  append: (...items: FakeElement[]) => void
  remove: () => void
  replaceChildren: (...items: FakeElement[]) => void
  addEventListener: (type: string, listener: (event?: unknown) => void, options?: unknown) => void
  removeEventListener: (type: string, listener: (event?: unknown) => void) => void
  querySelector: (selector: string) => FakeElement | null
  querySelectorAll: (selector: string) => FakeElement[]
  closest: (selector: string) => FakeElement | null
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  removeAttribute: (name: string) => void
  classList: {
    add: (...names: string[]) => void
    toggle: (name: string, force?: boolean) => boolean
  }
}

function hasClass(node: FakeElement, name: string) {
  return node.className.split(/\s+/).includes(name)
}

function matchesSelector(node: FakeElement, selector: string) {
  const trimmed = selector.trim()
  if (trimmed.startsWith('.')) return hasClass(node, trimmed.slice(1))
  return node.tagName === trimmed.toUpperCase()
}

function descendants(node: FakeElement, selector: string) {
  const result: FakeElement[] = []
  for (const child of node.children) {
    if (matchesSelector(child, selector)) result.push(child)
    result.push(...descendants(child, selector))
  }
  return result
}

function createFakeElement(tagName = 'div'): FakeElement {
  const children: FakeElement[] = []
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    dataset: {},
    attributes: {},
    title: '',
    type: '',
    hidden: false,
    clientHeight: 0,
    clientRects: [{}] as unknown[],
    scrollTop: 0,
    children,
    parentElement: null as FakeElement | null,
    listeners: {},
    getBoundingClientRect: () => ({ top: 0 }),
    getClientRects() {
      return node.clientRects
    },
    append(...items: FakeElement[]) {
      for (const item of items) {
        item.remove()
        item.parentElement = node
        children.push(item)
      }
    },
    remove() {
      const parent = node.parentElement
      if (parent) {
        const index = parent.children.indexOf(node)
        if (index >= 0) parent.children.splice(index, 1)
      }
      node.parentElement = null
    },
    replaceChildren(...items: FakeElement[]) {
      for (const child of [...children]) child.remove()
      node.append(...items)
    },
    addEventListener(type: string, listener: (event?: unknown) => void) {
      const registered = node.listeners[type] ?? (node.listeners[type] = [])
      registered.push(listener)
    },
    removeEventListener(type: string, listener: (event?: unknown) => void) {
      node.listeners[type] = (node.listeners[type] ?? []).filter((candidate) => candidate !== listener)
    },
    querySelector(selector: string) {
      return descendants(node, selector)[0] ?? null
    },
    querySelectorAll(selector: string) {
      return descendants(node, selector)
    },
    closest(selector: string) {
      let current: FakeElement | null = node
      while (current) {
        if (matchesSelector(current, selector)) return current
        current = current.parentElement
      }
      return null
    },
    setAttribute(name: string, value: string) {
      node.attributes[name] = value
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
        node.dataset[key] = value
      }
    },
    getAttribute(name: string) {
      return node.attributes[name] ?? null
    },
    removeAttribute(name: string) {
      delete node.attributes[name]
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
        delete node.dataset[key]
      }
    },
    classList: {
      add(...names: string[]) {
        const classes = new Set(node.className.split(/\s+/).filter(Boolean))
        names.forEach((name) => classes.add(name))
        node.className = [...classes].join(' ')
      },
      toggle(name: string, force?: boolean) {
        const classes = new Set(node.className.split(/\s+/).filter(Boolean))
        const enabled = force ?? !classes.has(name)
        if (enabled) classes.add(name)
        else classes.delete(name)
        node.className = [...classes].join(' ')
        return enabled
      },
    },
  }
  return node
}

/**
 * 5 个完整回合（达到 TURN_NAVIGATION_MIN_TURNS，渲染 5 个节点）。
 *
 * 每行都带 `data-message-index`（`MessageList` 的 `useLayoutEffect` 在提交后写入），
 * 锚点解析走这个绝对下标，不再按 `.qf-user-message` 的序号算术。
 * `hiddenUserTurns` 里的轮次模拟 `display: none` 的 user 行（goal 续跑提示 /
 * 后台命令通知）：没有布局盒，rect 读出来是全 0。
 */
function createScrollEnv(hiddenUserTurns: number[] = []) {
  const messages: Array<Record<string, unknown>> = []
  const userRows: FakeElement[] = []
  const answerRows: FakeElement[] = []
  let layoutProbes = 0
  const list = createFakeElement('div')
  list.className = 'qf-message-list'
  list.dataset.windowStart = '0'

  for (let turn = 0; turn < 5; turn++) {
    const userIndex = turn * 2
    messages.push({ role: 'user', content: `question ${turn}`, timestamp: turn + 1 })
    messages.push({ role: 'assistant', content: [{ type: 'text', text: `answer ${turn}` }], timestamp: turn + 1.5 })
    const row = createFakeElement('div')
    row.className = 'qf-user-message'
    row.dataset.messageIndex = String(userIndex)
    if (hiddenUserTurns.includes(turn)) {
      row.clientRects = []
      row.getBoundingClientRect = () => ({ top: 0 })
    } else {
      row.getBoundingClientRect = () => ({ top: turn * 10 })
    }
    row.getClientRects = () => {
      layoutProbes += 1
      return row.clientRects
    }
    userRows.push(row)
    list.append(row)
    const answerRow = createFakeElement('div')
    answerRow.className = 'qf-assistant-message'
    answerRow.dataset.messageIndex = String(userIndex + 1)
    answerRow.getBoundingClientRect = () => ({ top: turn * 10 + 5 })
    answerRow.getClientRects = () => {
      layoutProbes += 1
      return answerRow.clientRects
    }
    answerRows.push(answerRow)
    list.append(answerRow)
  }
  const container = createFakeElement('div')
  container.className = 'qf-scroll-container'
  container.clientHeight = 100
  container.getBoundingClientRect = () => ({ top: 0 })
  container.append(list)
  const panel = createFakeElement('div')
  panel.append(container)
  const host = createFakeElement('div')

  const rafQueue = new Map<number, () => void>()
  let rafId = 0
  const requestAnimationFrame = vi.fn((callback: () => void) => {
    rafId += 1
    rafQueue.set(rafId, callback)
    return rafId
  })
  const cancelAnimationFrame = vi.fn((handle: number) => {
    rafQueue.delete(handle)
  })
  const flushRaf = () => {
    const callbacks = [...rafQueue.values()]
    rafQueue.clear()
    callbacks.forEach((callback) => callback())
  }

  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    requestAnimationFrame,
    cancelAnimationFrame,
  })

  let currentMessages: unknown[] = messages
  const navigation = createTurnNavigation({
    host: host as unknown as HTMLElement,
    panel: panel as unknown as HTMLElement,
    getMessages: () => currentMessages as never,
    isStreaming: () => false,
    beginProgrammaticScroll: () => () => {},
    onWindowChanged: () => {},
  })
  const dispatchScroll = () => {
    for (const listener of container.listeners.scroll ?? []) listener()
  }
  const trackNodes = () => descendants(descendants(host, '.quickforge-turn-navigation')[0], '.quickforge-turn-navigation-node')
  const activeOrdinals = () => {
    const nodes = trackNodes()
    return nodes.map((node, index) => (hasClass(node, 'is-active') ? index : -1)).filter((index) => index >= 0)
  }

  return {
    navigation,
    host,
    panel,
    container,
    messages,
    userRows,
    answerRows,
    dispatchScroll,
    flushRaf,
    rafQueue,
    requestAnimationFrame,
    cancelAnimationFrame,
    getLayoutProbes: () => layoutProbes,
    replaceMessages: (next: unknown[]) => {
      currentMessages = next
    },
    trackNodes,
    activeOrdinals,
  }
}

describe('turn navigation scroll measurement', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: createFakeElement,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('coalesces scroll bursts into a single rAF measurement and marks the visible turn active', () => {
    const env = createScrollEnv()
    env.navigation.update()
    const baseline = env.getLayoutProbes()
    const rafCallsBefore = env.requestAnimationFrame.mock.calls.length
    expect(env.activeOrdinals()).toEqual([2])

    env.userRows[2].getBoundingClientRect = () => ({ top: 100 })
    env.dispatchScroll()
    env.dispatchScroll()
    env.dispatchScroll()
    expect(env.requestAnimationFrame.mock.calls.length).toBe(rafCallsBefore + 1)
    expect(env.rafQueue.size).toBe(1)
    env.flushRaf()

    expect(env.activeOrdinals()).toEqual([1])
    expect(env.getLayoutProbes()).toBe(baseline)
    env.navigation.cleanup()
  })

  it('reuses the anchor resolution while the rendered messages reference is unchanged', () => {
    const env = createScrollEnv()
    env.navigation.update()
    const baseline = env.getLayoutProbes()

    env.dispatchScroll()
    env.flushRaf()
    expect(env.getLayoutProbes()).toBe(baseline)

    env.replaceMessages(Array.from({ length: 10 }, (_, index) => ({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: index })))
    env.dispatchScroll()
    env.flushRaf()
    expect(env.getLayoutProbes()).toBeGreaterThan(baseline)
    env.navigation.cleanup()
  })

  it('re-resolves anchors when a cached row has been unmounted', () => {
    const env = createScrollEnv()
    env.navigation.update()
    const baseline = env.getLayoutProbes()

    env.dispatchScroll()
    env.flushRaf()
    expect(env.getLayoutProbes()).toBe(baseline)

    env.userRows[1].isConnected = false
    env.dispatchScroll()
    env.flushRaf()
    expect(env.getLayoutProbes()).toBeGreaterThan(baseline)
    env.navigation.cleanup()
  })

  it('never marks a display:none user row as the active turn', () => {
    const env = createScrollEnv([2])
    env.navigation.update()

    env.userRows[0].getBoundingClientRect = () => ({ top: -100 })
    env.userRows[1].getBoundingClientRect = () => ({ top: -50 })
    env.userRows[3].getBoundingClientRect = () => ({ top: 40 })
    env.userRows[4].getBoundingClientRect = () => ({ top: 80 })
    env.dispatchScroll()
    env.flushRaf()

    expect(env.activeOrdinals()).toEqual([1])
    env.navigation.cleanup()
  })

  it('jumps a hidden turn to the next visible row instead of scrolling to 0', () => {
    const env = createScrollEnv([2])
    env.navigation.update()

    const scrollTargets: number[] = []
    env.container.scrollTo = (options) => { scrollTargets.push(options.top) }
    env.container.scrollTop = 100

    env.answerRows[2].getBoundingClientRect = () => ({ top: 60 })
    env.trackNodes()[2].listeners.click[0]()
    env.flushRaf()

    expect(scrollTargets).toHaveLength(1)
    expect(scrollTargets[0]).toBe(136)
    env.navigation.cleanup()
  })

  it('cancels the pending rAF measurement on cleanup', () => {
    const env = createScrollEnv()
    env.navigation.update()
    const baseline = env.getLayoutProbes()

    env.dispatchScroll()
    expect(env.rafQueue.size).toBe(1)
    env.navigation.cleanup()
    expect(env.cancelAnimationFrame).toHaveBeenCalled()
    env.flushRaf()
    expect(env.getLayoutProbes()).toBe(baseline)
  })
})
