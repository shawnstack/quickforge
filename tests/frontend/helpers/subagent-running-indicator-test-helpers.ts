import type { SubagentRunPayload, SubagentRunStatus } from '../../../src/lib/subagent-run-detail'

/** Translates indicator and background command i18n keys for unit tests. */
export function translateSubagentIndicator(key: string, params?: Record<string, string | number>): string {
  const values: Record<string, string> = {
    subagentRunningIndicatorTriggerAria: `${params?.count} subagents running`,
    subagentRunningIndicatorMenuTitle: `Running subagents · ${params?.count}`,
    subagentRunningIndicatorMenuAria: 'Running subagents',
    subagentRunningIndicatorItemAria: `Open ${params?.name}: ${params?.task}`,
    subagentRunningIndicatorElapsed: `${params?.seconds}s`,
    backgroundCommandLabel: 'Background command',
    backgroundCommandIndicatorAria: `${params?.count} background commands running`,
    backgroundCommandStop: 'Stop',
    backgroundCommandStopAria: `Stop ${params?.command}`,
  }
  return values[key] ?? key
}

export class FakeElement {
  tagName: string
  className = ''
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent: string | null = null
  innerHTML = ''
  type = ''
  disabled = false
  offsetHeight = 160
  onclick: ((event: FakeEvent) => void) | null = null
  onpointerdown: ((event: FakeEvent) => void) | null = null
  onkeydown: ((event: FakeKeyboardEvent) => void) | null = null
  private listeners = new Map<string, Set<(event: FakeEvent) => void>>()

  constructor(tag = 'div') {
    this.tagName = tag
  }

  get nextSibling(): FakeElement | null {
    if (!this.parentElement) return null
    const index = this.parentElement.children.indexOf(this)
    return this.parentElement.children[index + 1] ?? null
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string) {
    this.attributes.delete(name)
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.remove()
      node.parentElement = this
      this.children.push(node)
    }
  }

  insertBefore(node: FakeElement, reference: FakeElement | null) {
    if (node === reference) return node
    node.remove()
    const index = reference ? this.children.indexOf(reference) : -1
    node.parentElement = this
    if (index < 0) this.children.push(node)
    else this.children.splice(index, 0, node)
    return node
  }

  replaceChildren(...nodes: FakeElement[]) {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...nodes)
  }

  remove() {
    if (!this.parentElement) return
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this)
    this.parentElement = null
  }

  contains(target: unknown): boolean {
    if (target === this) return true
    return this.children.some((child) => child.contains(target))
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void) {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  matches(selector: string): boolean {
    if (!selector.startsWith('.')) return this.tagName === selector
    return this.className.split(/\s+/).includes(selector.slice(1))
  }

  querySelector(selector: string): FakeElement | null {
    if (this.matches(selector)) return this
    for (const child of this.children) {
      const found = child.querySelector(selector)
      if (found) return found
    }
    return null
  }

  querySelectorAll(selector: string): FakeElement[] {
    const matches: FakeElement[] = []
    if (this.matches(selector)) matches.push(this)
    for (const child of this.children) matches.push(...child.querySelectorAll(selector))
    return matches
  }

  getBoundingClientRect() {
    return { left: 100, top: 500, width: 100, height: 32, right: 200, bottom: 532 }
  }
}

export class FakeEvent {
  target: unknown
  defaultPrevented = false

  constructor(target?: unknown) {
    this.target = target
  }

  preventDefault() {
    this.defaultPrevented = true
  }

  stopPropagation() {}
}

export class FakeKeyboardEvent extends FakeEvent {
  key: string

  constructor(key: string, target?: unknown) {
    super(target)
    this.key = key
  }
}

export class FakeCustomEvent<T = unknown> {
  type: string
  detail: T

  constructor(type: string, init: { detail: T }) {
    this.type = type
    this.detail = init.detail
  }
}

/** Creates a subagent run payload fixture with sensible defaults. */
export function payload(
  runId: string,
  status: SubagentRunStatus,
  overrides: Partial<SubagentRunPayload> = {},
): SubagentRunPayload {
  return {
    runId,
    canonicalToolCallId: runId,
    name: 'explore',
    label: 'Explore',
    task: `Task ${runId}`,
    context: '',
    expectedOutput: '',
    status,
    statusLabel: status,
    timing: { startedAt: Date.now() - 5000 },
    allowedTools: [],
    traceMessages: [],
    tools: [],
    pendingToolCalls: [],
    input: '',
    details: '',
    output: '',
    errorMessage: '',
    detailed: false,
    fingerprint: `${runId}:${status}`,
    ...overrides,
  }
}

/** Builds a minimal fake DOM and window/document pair for Composer indicator tests. */
export function buildDom() {
  const body = new FakeElement('body')
  const panel = new FakeElement('pi-chat-panel')
  const leftControls = new FakeElement()
  const access = new FakeElement('button')
  access.className = 'quickforge-agent-access-inline'
  const plan = new FakeElement('button')
  plan.className = 'quickforge-plan-inline'
  leftControls.append(access, plan)
  panel.append(leftControls)
  body.append(panel)

  const documentListeners = new Map<string, Set<(event: FakeEvent) => void>>()
  const windowListeners = new Map<string, Set<(event: FakeCustomEvent) => void>>()
  const document = {
    body,
    createElement: (tag: string) => new FakeElement(tag),
    querySelector: (selector: string) => body.querySelector(selector),
    addEventListener: (type: string, listener: (event: FakeEvent) => void) => {
      const listeners = documentListeners.get(type) ?? new Set()
      listeners.add(listener)
      documentListeners.set(type, listeners)
    },
    removeEventListener: (type: string, listener: (event: FakeEvent) => void) => {
      documentListeners.get(type)?.delete(listener)
    },
  }
  const windowObject = {
    innerWidth: 1200,
    innerHeight: 800,
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    addEventListener: (type: string, listener: (event: FakeCustomEvent) => void) => {
      const listeners = windowListeners.get(type) ?? new Set()
      listeners.add(listener)
      windowListeners.set(type, listeners)
    },
    removeEventListener: (type: string, listener: (event: FakeCustomEvent) => void) => {
      windowListeners.get(type)?.delete(listener)
    },
    dispatchEvent: (event: FakeCustomEvent) => {
      for (const listener of windowListeners.get(event.type) ?? []) listener(event)
      return true
    },
  }
  return { body, panel, leftControls, access, plan, document, windowObject, windowListeners }
}

/** Dynamically imports the subagent running indicator module after mocks are applied. */
export async function loadSubagentIndicatorModule() {
  return import('../../../src/components/chat/panel-decoration/subagent-running-indicator')
}
