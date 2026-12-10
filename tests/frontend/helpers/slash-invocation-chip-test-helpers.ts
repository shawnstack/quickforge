import { vi } from 'vitest'
import {
  createSlashInvocationChip,
  type SlashChipEnv,
  type SlashInvocation,
} from '../../../src/components/chat/slash-invocation-chip'

export type FakeEvent = { type?: string; preventDefault?: () => void }

export type FakeClassList = {
  add: (...classes: string[]) => void
  remove: (...classes: string[]) => void
  contains: (cls: string) => boolean
}

export type FakeNode = {
  tagName: string
  className: string
  textContent: string
  innerHTML: string
  dataset: Record<string, string>
  attributes: Record<string, string>
  style: Record<string, string>
  children: FakeNode[]
  parentElement: FakeNode | null
  isConnected?: boolean
  value?: string
  selectionStart?: number
  selectionEnd?: number
  offsetWidth?: number
  clientWidth?: number
  clientHeight?: number
  scrollTop?: number
  getBoundingClientRect?: () => { left: number; top: number }
  listeners: Record<string, Array<(event: unknown) => void>>
  focus: ReturnType<typeof vi.fn>
  classList: FakeClassList
  append: (...nodes: FakeNode[]) => void
  insertBefore: (child: FakeNode, reference: FakeNode | null) => FakeNode
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  remove: () => void
  closest: (selector: string) => FakeNode | null
  querySelector: (selector: string) => FakeNode | null
  addEventListener: (type: string, handler: (event: unknown) => void) => void
  removeEventListener: (type: string, handler: (event: unknown) => void) => void
  dispatchEvent: (event: FakeEvent | string) => void
}

export type DocumentStub = {
  createElement: typeof createFakeElement
  createTextNode: (text: string) => FakeNode
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  documentListeners: Record<string, Array<(event: unknown) => void>>
}

export type TestEnv = {
  panel: FakeNode
  shell: FakeNode
  editor: FakeNode
  textarea: FakeNode
  documentStub: DocumentStub
  env: SlashChipEnv
  chip: ReturnType<typeof createSlashInvocationChip>
  overlay: () => FakeNode | null
  ghostText: () => string
  slashChip: () => FakeNode | null
  slashChipIcon: () => FakeNode | null
  setText: (text: string) => void
  setGeometry: (geometry: { shellLeft?: number; shellTop?: number; textareaLeft?: number; textareaTop?: number }) => void
}

export const agentInvocation: SlashInvocation = { kind: 'agent', name: 'explore', cmd: '/agent explore' }

export const hasClass = (node: FakeNode, cls: string) => node.className.split(/\s+/).includes(cls)

/** Collects descendant fake nodes matching a class name. */
export function collectByClass(node: FakeNode, cls: string, acc: FakeNode[] = []): FakeNode[] {
  for (const child of node.children) {
    if (hasClass(child, cls)) acc.push(child)
    collectByClass(child, cls, acc)
  }
  return acc
}

/** Creates a minimal in-memory DOM element for node-environment chip tests. */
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
    listeners: {},
    focus: vi.fn(),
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
    append(...children) {
      for (const child of children) {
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
    remove() {
      const parent = node.parentElement
      if (!parent) return
      const index = parent.children.indexOf(node)
      if (index >= 0) parent.children.splice(index, 1)
      node.parentElement = null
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
    querySelector(selector) {
      if (selector.startsWith('.')) return collectByClass(node, selector.slice(1))[0] ?? null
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
    addEventListener(type, handler) {
      node.listeners[type] = [...(node.listeners[type] ?? []), handler]
    },
    removeEventListener(type, handler) {
      node.listeners[type] = (node.listeners[type] ?? []).filter((h) => h !== handler)
    },
    dispatchEvent(event) {
      const type = typeof event === 'string' ? event : (event?.type ?? '')
      for (const handler of [...(node.listeners[type] ?? [])]) handler(event)
    },
  }
  return node
}

/** Dispatches a synthetic event payload to listeners registered on a fake node. */
export const fire = (node: FakeNode, type: string, payload: Record<string, unknown> = {}) => {
  for (const handler of [...(node.listeners[type] ?? [])]) handler({ type, ...payload })
}

/** Builds a minimal document stub with tracked global listeners. */
export function createDocumentStub(): DocumentStub {
  const documentListeners: DocumentStub['documentListeners'] = {}
  return {
    createElement: createFakeElement,
    createTextNode: (text: string) => {
      const node = createFakeElement('#text')
      node.textContent = text
      return node
    },
    addEventListener: vi.fn((type: string, handler: (event: unknown) => void) => {
      documentListeners[type] = [...(documentListeners[type] ?? []), handler]
    }),
    removeEventListener: vi.fn((type: string, handler: (event: unknown) => void) => {
      documentListeners[type] = (documentListeners[type] ?? []).filter((h) => h !== handler)
    }),
    documentListeners,
  }
}

/** Creates a wired composer DOM tree and slash invocation chip controller for tests. */
export function createEnv(envOverrides: Partial<SlashChipEnv> = {}): TestEnv {
  const textarea = createFakeElement('textarea')
  textarea.value = ''
  textarea.selectionStart = 0
  textarea.selectionEnd = 0

  const editor = createFakeElement('div')
  editor.className = 'qf-message-editor'
  editor.value = ''
  editor.append(textarea)

  const shell = createFakeElement('div')
  shell.className = 'quickforge-composer-shell'
  shell.append(editor)
  let shellLeft = 0
  let shellTop = 0
  let textareaLeft = 0
  let textareaTop = 0
  shell.getBoundingClientRect = () => ({ left: shellLeft, top: shellTop })
  textarea.getBoundingClientRect = () => ({ left: textareaLeft, top: textareaTop })
  textarea.clientWidth = 320
  textarea.clientHeight = 48

  const panel = createFakeElement('div')
  panel.append(shell)

  const documentStub = createDocumentStub()

  const env: SlashChipEnv = {
    getFont: () => ({
      fontFamily: 'mono',
      fontSize: '14px',
      fontWeight: '400',
      letterSpacing: '0px',
      lineHeight: '20px',
      tabSize: '4',
      paddingTop: '4px',
      paddingRight: '8px',
      paddingBottom: '4px',
      paddingLeft: '8px',
    }),
    measure: vi.fn((text: string) => text.length * 10),
    measureElementWidth: vi.fn(() => 40),
    observeResize: vi.fn(() => () => {}),
    ...envOverrides,
  }

  const chip = createSlashInvocationChip({ panel: panel as unknown as HTMLElement, env })

  return {
    panel,
    shell,
    editor,
    textarea,
    documentStub,
    env,
    chip,
    overlay: () => collectByClass(panel, 'quickforge-slash-overlay')[0] ?? null,
    ghostText: () => {
      const overlayNode = collectByClass(panel, 'quickforge-slash-overlay')[0]
      const ghost = overlayNode ? collectByClass(overlayNode, 'quickforge-slash-ghost')[0] : null
      if (!ghost) return ''
      const textNode = ghost.children.find((child) => child.tagName === '#TEXT')
      return textNode?.textContent ?? ''
    },
    slashChip: () => collectByClass(panel, 'quickforge-slash-chip')[0] ?? null,
    slashChipIcon: () => collectByClass(panel, 'quickforge-slash-chip-icon')[0] ?? null,
    setText(text: string) {
      editor.value = text
      textarea.value = text
      textarea.selectionStart = text.length
      textarea.selectionEnd = text.length
    },
    setGeometry(geometry) {
      if (geometry.shellLeft !== undefined) shellLeft = geometry.shellLeft
      if (geometry.shellTop !== undefined) shellTop = geometry.shellTop
      if (geometry.textareaLeft !== undefined) textareaLeft = geometry.textareaLeft
      if (geometry.textareaTop !== undefined) textareaTop = geometry.textareaTop
    },
  }
}

/** Creates a test environment and installs its fake document globally. */
export function installDocument(envOverrides: Partial<SlashChipEnv> = {}): TestEnv {
  const env = createEnv(envOverrides)
  vi.stubGlobal('document', env.documentStub)
  return env
}
