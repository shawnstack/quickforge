import { vi } from 'vitest'
import { createCommandSuggestions } from '../../../src/components/chat/command-suggestions'
import type { CommandTextareaElement, CustomCommandSummary, MessageEditorElement } from '../../../src/components/chat/chat-utils'
import type { SlashCatalog } from '../../../src/lib/slash-catalog'

export type FakeEvent = {
  preventDefault: () => void
  stopPropagation: () => void
  stopImmediatePropagation: () => void
}

export type FakeNode = {
  tagName: string
  className: string
  textContent: string
  innerHTML: string
  type?: string
  dataset: Record<string, string>
  attributes: Record<string, string>
  style: Record<string, string>
  children: FakeNode[]
  parentElement: FakeNode | null
  onpointerdown: ((event: FakeEvent) => void) | null
  value?: string
  attachments?: unknown[]
  selectionStart?: number
  selectionEnd?: number
  listeners: Record<string, Array<(event: unknown) => void>>
  focus: () => void
  classList: {
    add: (...classes: string[]) => void
    remove: (...classes: string[]) => void
    contains: (cls: string) => boolean
  }
  append: (...nodes: FakeNode[]) => void
  insertBefore: (child: FakeNode, reference: FakeNode | null) => FakeNode
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  removeAttribute: (name: string) => void
  remove: () => void
  querySelector: (selector: string) => FakeNode | null
  querySelectorAll: (selector: string) => FakeNode[]
  contains: (node: unknown) => boolean
  closest: (selector: string) => FakeNode | null
  addEventListener: (type: string, handler: (event: unknown) => void) => void
  removeEventListener: (type: string, handler: (event: unknown) => void) => void
  dispatchEvent: (event: { type: string }) => void
}

export const hasClass = (node: FakeNode, cls: string) => node.className.split(/\s+/).includes(cls)

function collectByClass(node: FakeNode, cls: string, acc: FakeNode[] = []): FakeNode[] {
  for (const child of node.children) {
    if (hasClass(child, cls)) acc.push(child)
    collectByClass(child, cls, acc)
  }
  return acc
}

/** 创建轻量级伪 DOM 节点，供无浏览器环境下测试 command-suggestions DOM 交互。 */
export function createFakeElement(tagName: string): FakeNode {
  let html = ''
  const node: FakeNode = {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    get innerHTML() {
      return html
    },
    set innerHTML(value: string) {
      html = value
      if (value === '') {
        for (const child of node.children.splice(0)) child.parentElement = null
      }
    },
    dataset: {},
    attributes: {},
    style: {},
    children: [],
    parentElement: null,
    onpointerdown: null,
    listeners: {},
    focus() {},
    classList: {
      add: (...classes) => {
        const present = node.className.split(/\s+/).filter(Boolean)
        for (const cls of classes) if (!present.includes(cls)) present.push(cls)
        node.className = present.join(' ')
      },
      remove: (...classes) => {
        node.className = node.className
          .split(/\s+/)
          .filter((cls) => cls && !classes.includes(cls))
          .join(' ')
      },
      contains: (cls) => hasClass(node, cls),
    },
    append(...nodes) {
      for (const child of nodes) {
        child.parentElement = node
        node.children.push(child)
      }
    },
    insertBefore(child, reference) {
      child.parentElement = node
      const index = reference ? node.children.indexOf(reference) : -1
      if (index >= 0) node.children.splice(index, 0, child)
      else node.children.push(child)
      return child
    },
    setAttribute(name, value) {
      node.attributes[name] = String(value)
    },
    getAttribute(name) {
      return node.attributes[name] ?? null
    },
    removeAttribute(name) {
      delete node.attributes[name]
    },
    remove() {
      const parent = node.parentElement
      if (!parent) return
      const index = parent.children.indexOf(node)
      if (index >= 0) parent.children.splice(index, 1)
      node.parentElement = null
    },
    querySelector(selector) {
      if (selector === '.quickforge-command-suggestion-name' || selector === '.quickforge-command-suggestion-description') {
        const cls = selector.slice(1)
        const child = node.children.find((c) => hasClass(c, cls))
        if (child) return child
        const created = createFakeElement('span')
        created.className = cls
        node.children.push(created)
        created.parentElement = node
        return created
      }
      if (selector.startsWith('.')) {
        return collectByClass(node, selector.slice(1))[0] ?? null
      }
      const byTag = (current: FakeNode): FakeNode | null => {
        for (const child of current.children) {
          if (child.tagName === selector.toUpperCase()) return child
          const nested = byTag(child)
          if (nested) return nested
        }
        return null
      }
      return byTag(node)
    },
    querySelectorAll(selector) {
      if (!selector.startsWith('.')) return []
      return collectByClass(node, selector.slice(1))
    },
    contains(target) {
      let current = (target && typeof target === 'object' ? target : null) as FakeNode | null
      while (current) {
        if (current === node) return true
        current = current.parentElement
      }
      return false
    },
    closest(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1)
        let current: FakeNode | null = node
        while (current) {
          if (hasClass(current, cls)) return current
          current = current.parentElement
        }
        return null
      }
      let current: FakeNode | null = node
      while (current) {
        if (current.tagName === selector.toUpperCase()) return current
        current = current.parentElement
      }
      return null
    },
    addEventListener(type, handler) {
      node.listeners[type] = [...(node.listeners[type] ?? []), handler]
    },
    removeEventListener(type, handler) {
      node.listeners[type] = (node.listeners[type] ?? []).filter((h) => h !== handler)
    },
    dispatchEvent(event) {
      for (const handler of [...(node.listeners[event.type] ?? [])]) handler(event)
    },
  }
  return node
}

export const customCommands: CustomCommandSummary[] = [
  { name: 'deploy', description: 'Ship the project', argumentHint: '' },
]

export const catalog: SlashCatalog = {
  skills: [{ name: 'skill-creator', description: 'Create and evaluate skills' }],
  agents: [{ name: 'explore', label: '只读调研', description: 'Locate files and call chains' }],
}

export type TestEnv = {
  panel: FakeNode
  shell: FakeNode
  editor: FakeNode
  textarea: FakeNode
  instance: ReturnType<typeof createCommandSuggestions>
  restoreDraftIntoComposer: ReturnType<typeof vi.fn>
  setText: (text: string) => void
  menu: () => FakeNode | null
  overlay: () => FakeNode | null
  optionRows: () => FakeNode[]
  skeletonRows: () => FakeNode[]
  heads: () => FakeNode[]
  keydown: (key: string, extra?: Record<string, unknown>) => FakeEvent
  clickRow: (row: FakeNode) => void
}

/** 构造包含伪 composer 与 commandSuggestions 控制器的测试环境。 */
export function createEnv(loadSlashCatalog?: () => Promise<SlashCatalog | null>): TestEnv {
  const textarea = createFakeElement('textarea')
  textarea.value = ''
  textarea.selectionStart = 0
  textarea.selectionEnd = 0

  const editor = createFakeElement('div')
  editor.className = 'qf-message-editor'
  editor.value = ''
  editor.attachments = []
  editor.append(textarea)

  const shell = createFakeElement('div')
  shell.className = 'quickforge-composer-shell'
  shell.append(editor)

  const panel = createFakeElement('div')
  panel.append(shell)
  const baseQuerySelector = panel.querySelector
  panel.querySelector = (selector: string) => {
    if (selector === '.qf-message-editor') return editor
    if (selector === '.qf-message-editor textarea') return textarea
    return baseQuerySelector(selector)
  }

  const restoreDraftIntoComposer = vi.fn()
  const instance = createCommandSuggestions({
    panel: panel as unknown as HTMLElement,
    getCustomCommands: () => customCommands,
    getComposerDrafts: () => new Map(),
    sessionId: 's1',
    setComposerDrafts: () => {},
    restoreDraftIntoComposer,
    loadSlashCatalog,
  })
  instance.setupTextareaHandler(editor as unknown as MessageEditorElement)

  const commandTextarea = textarea as unknown as CommandTextareaElement
  const keydown = (key: string, extra: Record<string, unknown> = {}) => {
    const event = {
      key,
      shiftKey: false,
      isComposing: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn(),
      ...extra,
    }
    commandTextarea.__quickforgeCommandCompleteHandler?.(event as unknown as KeyboardEvent)
    return event
  }

  return {
    panel,
    shell,
    editor,
    textarea,
    instance,
    restoreDraftIntoComposer,
    setText(text: string) {
      editor.value = text
      textarea.value = text
      textarea.selectionStart = text.length
      textarea.selectionEnd = text.length
    },
    menu: () => panel.querySelector('.quickforge-command-suggestions'),
    overlay: () => shell.querySelector('.quickforge-slash-overlay'),
    optionRows: () => (panel.querySelector('.quickforge-command-suggestions')?.children ?? [])
      .filter((child) => hasClass(child, 'quickforge-command-suggestion-item') && child.tagName === 'BUTTON'),
    skeletonRows: () => (panel.querySelector('.quickforge-command-suggestions')?.children ?? [])
      .filter((child) => hasClass(child, 'quickforge-command-suggestion-item-skeleton')),
    heads: () => (panel.querySelector('.quickforge-command-suggestions')?.children ?? [])
      .filter((child) => hasClass(child, 'quickforge-command-suggestion-group-head')),
    keydown,
    clickRow(row: FakeNode) {
      row.onpointerdown?.({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        stopImmediatePropagation: vi.fn(),
      })
    },
  }
}

export const deferred = () => {
  let resolve!: (value: SlashCatalog | null) => void
  const promise = new Promise<SlashCatalog | null>((r) => { resolve = r })
  return { promise, resolve }
}

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

export const rowDescription = (row: FakeNode) =>
  row.querySelector('.quickforge-command-suggestion-description')!.textContent

export const rowName = (row: FakeNode) =>
  row.querySelector('.quickforge-command-suggestion-name')!

export const visibleText = (node: FakeNode): string =>
  `${node.textContent}${node.children.map(visibleText).join('')}`

/** 模拟真实 restoreComposerDraft：写回文本并同步触发一次 input → update。 */
export function wireDraftRestore(h: TestEnv): void {
  h.restoreDraftIntoComposer.mockImplementation((draft: { text: string }) => {
    h.setText(draft.text)
    h.instance.update(draft.text)
  })
}

let documentListeners: Record<string, Array<(event: unknown) => void>> = {}

/** 注入伪全局 document 并重置事件监听器表，供各测试文件 beforeEach 调用。 */
export function stubCommandSuggestionsDocument(): void {
  documentListeners = {}
  vi.stubGlobal('document', {
    createElement: createFakeElement,
    createTextNode: (text: string) => {
      const node = createFakeElement('#text')
      node.textContent = text
      return node
    },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      documentListeners[type] = [...(documentListeners[type] ?? []), handler]
    },
    removeEventListener: (type: string, handler: (event: unknown) => void) => {
      documentListeners[type] = (documentListeners[type] ?? []).filter((h) => h !== handler)
    },
  })
  vi.clearAllMocks()
}

export function documentPointerdown(target: FakeNode): void {
  for (const handler of [...(documentListeners.pointerdown ?? [])]) handler({ target })
}

export function getDocumentPointerdownListeners(): Array<(event: unknown) => void> {
  return documentListeners.pointerdown ?? []
}
