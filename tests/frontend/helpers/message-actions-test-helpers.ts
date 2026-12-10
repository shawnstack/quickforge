import { vi } from 'vitest'

export type FakeNode = {
  tagName: string
  className: string
  dataset: Record<string, string>
  attributes: Record<string, string>
  title: string
  textContent: string
  innerHTML: string
  type: string
  disabled: boolean
  style: Record<string, string>
  children: FakeNode[]
  readonly lastElementChild: FakeNode | null
  parentElement: FakeNode | null
  onclick?: ((event: { stopPropagation(): void }) => void) | null
  append: (...items: FakeNode[]) => void
  appendChild: (item: FakeNode) => FakeNode
  prepend: (item: FakeNode) => void
  replaceChildren: (...items: FakeNode[]) => void
  remove: () => void
  listeners: Record<string, Array<(event: unknown) => void>>
  addEventListener: (type: string, listener: (event: unknown) => void) => void
  removeEventListener: (type: string, listener: (event: unknown) => void) => void
  querySelector: (selector: string) => FakeNode | null
  querySelectorAll: (selector: string) => FakeNode[]
  closest: (selector: string) => FakeNode | null
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  focus: () => void
  classList: {
    add: (...names: string[]) => void
    remove: (...names: string[]) => void
    toggle: (name: string, force?: boolean) => boolean
  }
}

function hasClass(node: FakeNode, name: string) {
  return node.className.split(/\s+/).includes(name)
}

function matchesSelector(node: FakeNode, selector: string) {
  const trimmed = selector.trim()
  if (trimmed.startsWith('.')) return hasClass(node, trimmed.slice(1).replace(/\\/g, ''))
  const attribute = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(trimmed)
  if (attribute) {
    const value = node.getAttribute(attribute[1])
    return attribute[2] === undefined ? value !== null : value === attribute[2]
  }
  const tagAndAttribute = /^([\w-]+)(?:\[([^=\]]+)="([^"]*)"\])?$/.exec(trimmed)
  if (!tagAndAttribute || node.tagName !== tagAndAttribute[1].toUpperCase()) return false
  return !tagAndAttribute[2] || node.getAttribute(tagAndAttribute[2]) === tagAndAttribute[3]
}

function descendants(node: FakeNode, selector: string) {
  const result: FakeNode[] = []
  for (const child of node.children) {
    if (matchesSelector(child, selector)) result.push(child)
    result.push(...descendants(child, selector))
  }
  return result
}

export function createFakeElement(tagName = 'div'): FakeNode {
  const children: FakeNode[] = []
  const node: FakeNode = {
    tagName: tagName.toUpperCase(),
    className: '',
    dataset: {} as Record<string, string>,
    attributes: {} as Record<string, string>,
    title: '',
    textContent: '',
    innerHTML: '',
    type: '',
    disabled: false,
    style: {} as Record<string, string>,
    children,
    get lastElementChild() { return children.at(-1) ?? null },
    parentElement: null as FakeNode | null,
    onclick: null as ((event: { stopPropagation(): void }) => void) | null,
    append(...items: FakeNode[]) {
      for (const item of items) {
        item.remove()
        item.parentElement = node
        children.push(item)
      }
    },
    appendChild(item: FakeNode) {
      node.append(item)
      return item
    },
    prepend(item: FakeNode) {
      item.remove()
      item.parentElement = node
      children.unshift(item)
    },
    replaceChildren(...items: FakeNode[]) {
      for (const child of [...children]) child.remove()
      node.append(...items)
    },
    remove() {
      const parent = node.parentElement
      if (parent) {
        const index = parent.children.indexOf(node)
        if (index >= 0) parent.children.splice(index, 1)
      }
      node.parentElement = null
    },
    listeners: {} as Record<string, Array<(event: unknown) => void>>,
    addEventListener(type: string, listener: (event: unknown) => void) {
      const registered = node.listeners[type] ?? (node.listeners[type] = [])
      registered.push(listener)
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      node.listeners[type] = (node.listeners[type] ?? []).filter((candidate) => candidate !== listener)
    },
    querySelector(selector: string) {
      if (selector.startsWith(':scope > ')) {
        return children.find((child) => matchesSelector(child, selector.slice(':scope > '.length))) ?? null
      }
      const alternatives = selector.split(',').map((part) => part.trim())
      for (const alternative of alternatives) {
        const found = descendants(node, alternative)[0]
        if (found) return found
      }
      return null
    },
    querySelectorAll(selector: string) {
      const alternatives = selector.split(',').map((part) => part.trim())
      const result: FakeNode[] = []
      const walk = (current: FakeNode) => {
        for (const child of current.children) {
          if (alternatives.some((alternative) => matchesSelector(child, alternative))) result.push(child)
          walk(child)
        }
      }
      walk(node)
      return result
    },
    closest(selector: string) {
      let current: FakeNode | null = node
      while (current) {
        if (selector.split(',').map((part) => part.trim()).some((alternative) => matchesSelector(current, alternative))) return current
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
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
        if (key in node.dataset) return node.dataset[key]
      }
      return node.attributes[name] ?? null
    },
    focus() {},
    classList: {
      add(...names: string[]) {
        const classes = new Set(node.className.split(/\s+/).filter(Boolean))
        names.forEach((name) => classes.add(name))
        node.className = [...classes].join(' ')
      },
      remove(...names: string[]) {
        const classes = new Set(node.className.split(/\s+/).filter(Boolean))
        names.forEach((name) => classes.delete(name))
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

// 镜像 React surface 的消息宿主（标准 HTML 标签 + qf-* class）。
export function createMessageListElement() {
  const messageList = createFakeElement('div')
  messageList.className = 'qf-message-list'
  return messageList
}

export function createUserMessageHost() {
  const element = createFakeElement('div')
  element.className = 'qf-user-message'
  return element
}

export function createAssistantMessageHost() {
  const element = createFakeElement('div')
  element.className = 'qf-assistant-message'
  return element
}

export function createUserMessageElement() {
  const element = createUserMessageHost()
  const container = createFakeElement('div')
  container.className = 'user-message-container qf-user-message-bubble'
  element.append(container)
  return { element, container }
}

export function buildMessagePanel(elements: FakeNode[]) {
  const messageList = createMessageListElement()
  messageList.append(...elements)
  const panel = createFakeElement('div')
  panel.append(messageList)
  return { panel, messageList }
}

export function stubMessageActionsDomGlobals() {
  vi.stubGlobal('document', {
    createElement: createFakeElement,
    createElementNS: (_namespace: string, tagName: string) => createFakeElement(tagName),
    createTextNode: (text: string) => {
      const node = createFakeElement('#text')
      node.textContent = text
      return node
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (callback: () => void) => { callback(); return 1 },
  })
}
