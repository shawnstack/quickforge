import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }), { virtual: true })

import { decorateProcessBlocks, releaseProcessGroups } from '../../src/components/chat/panel-decoration/process-folding'

/**
 * 流式思考行与内层 stage 折叠的可见性护栏（全 decorateProcessBlocks 路径）。
 *
 * 背景：Agent 模式下 thinking 与 tool 交替时，splitProcessStageSections 把同段过程项
 * （thinking + tool）归入一个内层 stage（processSectionNeedsStage：段内含任一
 * tool-message 即建 stage），正在流式的 thinking 块被 populateProcessGroup 搬进
 * stage body。纯 thinking 段（无 tool）不建 stage、直挂顶层组 body。
 *
 * 现行语义（2026-10-22 起）：「工具调用列表默认展开」已从设置项固化为常量
 * `PROCESS_STAGE_DEFAULT_EXPANDED = true`，所以内层 stage 恒默认展开——流式思考行
 * 留在 stage 内也照样可见，不需要再从 stage 里拎出来挂组 body（旧的
 * `detachStreamingThinking` / `splitStreamingThinkingRuns` 分支已删除）。顶层层级不变：
 * 过程组默认展开值仍是 `isAgentStreaming`（流式回合展开、历史回合收起）。
 *
 * 项目 vitest 跑在 node 环境（无 jsdom），按仓库既有约定
 * （process-folding-incremental.test.ts）手写最小 fake DOM 并 import 真实
 * decorateProcessBlocks 跑全流程。与 incremental 版 fake 的两处差异：
 * ① 补 prepend（思考头接管 [icon, label, chevron, hint] 需要）；
 * ② innerHTML 解析「空 <span class="…"></span>」形态——组/阶段摘要头的 label
 * span 来自 innerHTML 字符串，label 查询不到会让 updateProcessGroup /
 * updateProcessStageGroups 在 expanded 解析前提前 return，本轮断言依赖它。
 */

const hasClass = (node: FakeNode, name: string) => node.className.split(/\s+/).filter(Boolean).includes(name)

type SelectorStep = { combinator: ' ' | '>'; compound: string }

function parseSteps(part: string): SelectorStep[] {
  const tokens = part.replace(/>/g, ' > ').split(/\s+/).filter(Boolean)
  const steps: SelectorStep[] = []
  let combinator: ' ' | '>' = ' '
  for (const token of tokens) {
    if (token === '>') {
      combinator = '>'
      continue
    }
    steps.push({ combinator, compound: token })
    combinator = ' '
  }
  return steps
}

function matchesCompound(node: FakeNode, compound: string, scope: FakeNode | null): boolean {
  let rest = compound
  if (rest.startsWith(':scope')) {
    if (node !== scope) return false
    rest = rest.slice(':scope'.length)
  }
  const tokens = rest.match(/\.[\w-]+|^[\w-]+/g) ?? []
  for (const token of tokens) {
    if (token.startsWith('.')) {
      if (!hasClass(node, token.slice(1))) return false
    } else if (node.tagName !== token.toUpperCase()) {
      return false
    }
  }
  return true
}

function matchesSteps(node: FakeNode, steps: SelectorStep[], scope: FakeNode | null): boolean {
  if (steps.length === 0) return false
  if (!matchesCompound(node, steps[steps.length - 1].compound, scope)) return false

  let current: FakeNode | null = node
  for (let index = steps.length - 2; index >= 0; index -= 1) {
    if (steps[index + 1].combinator === '>') {
      current = current.parentNode
      if (!current || !matchesCompound(current, steps[index].compound, scope)) return false
      continue
    }
    let ancestor = current.parentNode
    while (ancestor && !matchesCompound(ancestor, steps[index].compound, scope)) ancestor = ancestor.parentNode
    if (!ancestor) return false
    current = ancestor
  }
  return true
}

function matchesSelector(node: FakeNode, selector: string, scope: FakeNode | null): boolean {
  return selector.split(',').some((part) => matchesSteps(node, parseSteps(part.trim()), scope))
}

class FakeNode {
  readonly tagName: string
  readonly attributes: Record<string, string> = {}
  readonly dataset: Record<string, string> = {}
  parentNode: FakeNode | null = null
  children: FakeNode[] = []
  connectedRoot = false
  private text = ''

  constructor(tagName: string, className = '') {
    this.tagName = tagName.toUpperCase()
    if (className) this.attributes.class = className
  }

  get className(): string {
    return this.attributes.class ?? ''
  }

  set className(value: string) {
    this.attributes.class = value
  }

  set innerHTML(value: string) {
    this.attributes['data-inner-html'] = value
    for (const match of value.matchAll(/<span ([^>]*)><\/span>/g)) {
      const classMatch = match[1]?.match(/class="([^"]*)"/)
      this.append(new FakeNode('span', classMatch?.[1] ?? ''))
    }
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('')
  }

  set textContent(value: string) {
    this.text = value
  }

  get parentElement(): FakeNode | null {
    return this.parentNode
  }

  /** 真实 DOM 语义：restoreGroupedProcessNode 依赖 nextSibling 定位还原位置。 */
  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    return index >= 0 && index + 1 < siblings.length ? siblings[index + 1] : null
  }

  get isConnected(): boolean {
    if (this.connectedRoot) return true
    let current = this.parentNode
    while (current) {
      if (current.connectedRoot) return true
      current = current.parentNode
    }
    return false
  }

  get classList() {
    return {
      add: (...names: string[]) => {
        const current = new Set(this.className.split(/\s+/).filter(Boolean))
        names.forEach((name) => current.add(name))
        this.attributes.class = [...current].join(' ')
      },
      remove: (...names: string[]) => {
        const removed = new Set(names)
        this.attributes.class = this.className.split(/\s+/).filter((name) => name && !removed.has(name)).join(' ')
      },
      toggle: (name: string, force?: boolean) => {
        const enable = force ?? !hasClass(this, name)
        if (enable) this.classList.add(name)
        else this.classList.remove(name)
        return enable
      },
      contains: (name: string) => hasClass(this, name),
    }
  }

  append(...nodes: FakeNode[]): FakeNode {
    nodes.forEach((node) => {
      node.parentNode?.detach(node)
      node.parentNode = this
      this.children.push(node)
    })
    return nodes[0] as FakeNode
  }

  prepend(...nodes: FakeNode[]): FakeNode {
    nodes.slice().reverse().forEach((node) => {
      node.parentNode?.detach(node)
      node.parentNode = this
      this.children.unshift(node)
    })
    return nodes[0] as FakeNode
  }

  insertBefore(node: FakeNode, reference: FakeNode | null) {
    if (reference && reference.parentNode !== this) {
      throw new Error('NotFoundError: The node before which the new node is to be inserted is not a child of this node.')
    }
    node.parentNode?.detach(node)
    node.parentNode = this
    const index = reference ? this.children.indexOf(reference) : this.children.length
    this.children.splice(index < 0 ? this.children.length : index, 0, node)
    return node
  }

  detach(node: FakeNode) {
    const index = this.children.indexOf(node)
    if (index >= 0) this.children.splice(index, 1)
    if (node.parentNode === this) node.parentNode = null
  }

  remove() {
    this.parentNode?.detach(this)
    this.parentNode = null
  }

  contains(node: FakeNode | null): boolean {
    let current = node?.parentNode ?? null
    while (current) {
      if (current === this) return true
      current = current.parentNode
    }
    return false
  }

  closest(selector: string): FakeNode | null {
    if (matchesSelector(this, selector, null)) return this
    return this.parentNode?.closest(selector) ?? null
  }

  querySelectorAll(selector: string): FakeNode[] {
    const found: FakeNode[] = []
    const walk = (parent: FakeNode) => {
      parent.children.forEach((child) => {
        if (matchesSelector(child, selector, this)) found.push(child)
        walk(child)
      })
    }
    walk(this)
    return found
  }

  querySelector(selector: string): FakeNode | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  setAttribute(name: string, value: string) {
    this.attributes[name] = value
  }

  getAttribute(name: string) {
    return this.attributes[name] ?? null
  }

  hasAttribute(name: string) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
  }

  removeAttribute(name: string) {
    delete this.attributes[name]
  }
}

const globals = globalThis as unknown as { document?: unknown }

beforeAll(() => {
  globals.document = { createElement: (tagName: string) => new FakeNode(tagName) }
})

afterAll(() => {
  delete globals.document
})

const el = (tagName: string, className = '') => new FakeNode(tagName, className)

/** 一条已渲染的工具行（React `ToolMessage` 形态：div.qf-tool-message + toolCall 属性）。 */
function toolRow(id: string) {
  const node = el('div', 'qf-tool-message')
  Object.assign(node, { toolCall: { id, name: 'run_command', arguments: {} } })
  return node
}

/** React `ThinkingBlock` 形态：.qf-thinking-block.thinking-block > button.thinking-header > [svg, span]。 */
function thinkingRow() {
  const block = el('div', 'qf-thinking-block thinking-block')
  const header = block.append(el(
    'button',
    'thinking-header flex cursor-pointer select-none items-center gap-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground',
  ))
  const chevron = header.append(el('svg', 'inline-block size-4 transition-transform'))
  const label = header.append(el('span', ''))
  return { block, header, chevron, label }
}

type StreamingTurn = {
  panel: FakeNode
  list: FakeNode
  assistant: FakeNode
  content: FakeNode
  thinking: ReturnType<typeof thinkingRow>
}

/**
 * 一个正在流式的回合：assistant bridge `isStreaming=true`、message.content 含
 * thinking 文本（hint 取段链路的数据源），content 下先挂 thinking 行，可选再挂
 * 工具行（thinking 在前，Agent 模式交替的典型序）。
 */
function streamingThinkingTurn(thinkingText: string, { withTool = false } = {}): StreamingTurn {
  const panel = el('div', 'qf-chat-panel')
  panel.connectedRoot = true
  const list = panel.append(el('div', 'qf-message-list'))
  const assistant = list.append(el('div', 'qf-assistant-message'))
  Object.assign(assistant, {
    isStreaming: true,
    message: { timestamp: 1, content: [{ type: 'thinking', thinking: thinkingText }] },
  })
  const content = assistant.append(el('div', 'px-4 flex flex-col'))
  const thinking = thinkingRow()
  content.append(thinking.block)
  if (withTool) content.append(toolRow('cmd-1'))
  return { panel, list, assistant, content, thinking }
}

function groupOf(turn: StreamingTurn) {
  return turn.content.querySelector('.quickforge-process-group')
}

function stageOf(group: FakeNode | null | undefined) {
  return group?.querySelector('.quickforge-process-stage')
}

function stageBodyOf(stage: FakeNode | null | undefined) {
  return stage?.querySelector('.quickforge-process-stage-body')
}

function hintOf(header: FakeNode) {
  return header.children.find((child) => child.dataset.quickforgeThinkingRole === 'hint')
}

function crossAssistantStreamingTurn() {
  const panel = el('div', 'qf-chat-panel')
  panel.connectedRoot = true
  const list = panel.append(el('div', 'qf-message-list'))

  const historical = list.append(el('div', 'qf-assistant-message'))
  Object.assign(historical, {
    isStreaming: false,
    message: { timestamp: 1, content: [{ type: 'thinking', thinking: '历史思考' }] },
  })
  const historicalContent = historical.append(el('div', 'px-4 flex flex-col'))
  const historicalThinking = thinkingRow()
  historicalContent.append(historicalThinking.block)

  const streaming = list.append(el('div', 'qf-assistant-message'))
  Object.assign(streaming, {
    isStreaming: true,
    message: {
      timestamp: 2,
      content: [
        { type: 'thinking', thinking: '   ' },
        { type: 'thinking', thinking: '第一段\n' },
        { type: 'thinking', thinking: '第二段' },
      ],
    },
  })
  const streamingContent = streaming.append(el('div', 'px-4 flex flex-col'))
  const firstStreamingThinking = thinkingRow()
  const secondStreamingThinking = thinkingRow()
  streamingContent.append(firstStreamingThinking.block, secondStreamingThinking.block, toolRow('cmd-cross'))

  return {
    panel,
    historical,
    historicalContent,
    historicalThinking,
    streaming,
    streamingContent,
    firstStreamingThinking,
    secondStreamingThinking,
  }
}

describe('thinking streaming stage visibility (full decorateProcessBlocks path)', () => {
  it('S1: streaming thinking-only turn keeps the thinking row on the group body with a running hint', () => {
    const turn = streamingThinkingTurn('正在分析问题…')

    decorateProcessBlocks(turn.panel, [turn.assistant], true)

    const group = groupOf(turn)
    expect(group).toBeTruthy()
    expect(group?.querySelector('.quickforge-process-stage')).toBeNull()
    expect(turn.thinking.block.closest('.quickforge-process-group')).toBe(group)
    expect(group?.dataset.expanded).toBe('true')

    const hint = hintOf(turn.thinking.header)
    expect(hint).toBeTruthy()
    expect(hint?.getAttribute('running')).toBe('true')
    expect(hint?.getAttribute('text')).toBe('正在分析问题…')
    expect(hint?.classList.contains('quickforge-process-thinking-hint-visible')).toBe(true)
  })

  it('S2: a mixed section always expands the stage and keeps the streaming thinking row inside it', () => {
    const turn = streamingThinkingTurn('先思考一下…', { withTool: true })

    decorateProcessBlocks(turn.panel, [turn.assistant], true)

    const group = groupOf(turn)
    const stage = stageOf(group)
    expect(stage).toBeTruthy()
    expect(stage?.dataset.expanded).toBe('true')
    expect(turn.thinking.block.closest('.quickforge-process-stage-body')).toBe(stageBodyOf(stage))
    expect(hintOf(turn.thinking.header)?.getAttribute('running')).toBe('true')
    expect(hintOf(turn.thinking.header)?.getAttribute('text')).toBe('先思考一下…')
  })

  it('keeps the streaming thinking row inside the stage once streaming ends', () => {
    const turn = streamingThinkingTurn('先思考一下…', { withTool: true })
    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    const streamingGroup = groupOf(turn)
    expect(streamingGroup).toBeTruthy()
    expect(stageOf(streamingGroup)?.dataset.expanded).toBe('true')
    expect(turn.thinking.block.closest('.quickforge-process-stage-body')).toBe(stageBodyOf(stageOf(streamingGroup)))

    turn.assistant.isStreaming = false
    releaseProcessGroups(turn.panel)
    decorateProcessBlocks(turn.panel, [turn.assistant], false)

    const rebuiltGroup = groupOf(turn)
    expect(rebuiltGroup).toBeTruthy()
    expect(rebuiltGroup).not.toBe(streamingGroup)
    const stage = stageOf(rebuiltGroup)
    expect(stage).toBeTruthy()
    expect(turn.thinking.block.closest('.quickforge-process-stage-body')).toBe(stageBodyOf(stage))
    expect(stage?.dataset.expanded).toBe('true')
    expect(hintOf(turn.thinking.header)?.getAttribute('running')).toBe('false')
  })

  it('keeps the stage expanded across tool rounds (no expand/collapse loop)', () => {
    const turn = streamingThinkingTurn('第一轮思考…', { withTool: true })
    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    const firstGroup = groupOf(turn)
    const firstStage = stageOf(firstGroup)
    expect(firstStage?.dataset.expanded).toBe('true')

    turn.assistant.isStreaming = false
    const secondAssistant = turn.list.append(el('div', 'qf-assistant-message'))
    Object.assign(secondAssistant, {
      isStreaming: true,
      message: { timestamp: 2, content: [{ type: 'thinking', thinking: '第二轮思考…' }] },
    })
    const secondContent = secondAssistant.append(el('div', 'px-4 flex flex-col'))
    const secondThinking = thinkingRow()
    secondContent.append(secondThinking.block)

    releaseProcessGroups(turn.panel)
    decorateProcessBlocks(turn.panel, [turn.assistant, secondAssistant], true)

    const rebuiltGroup = groupOf(turn)
    expect(rebuiltGroup).toBeTruthy()
    expect(rebuiltGroup).not.toBe(firstGroup)
    const streamingStage = stageOf(rebuiltGroup)
    expect(streamingStage?.dataset.expanded).toBe('true')
    expect(secondThinking.block.closest('.quickforge-process-group')).toBe(rebuiltGroup)
    expect(hintOf(secondThinking.header)?.getAttribute('running')).toBe('true')
    expect(hintOf(secondThinking.header)?.getAttribute('text')).toBe('第二轮思考…')
    expect(turn.thinking.block.closest('.quickforge-process-stage-body')).toBe(stageBodyOf(streamingStage))

    secondAssistant.isStreaming = false
    secondContent.append(toolRow('cmd-2'))
    releaseProcessGroups(turn.panel)
    decorateProcessBlocks(turn.panel, [turn.assistant, secondAssistant], true)
    const finalStage = stageOf(groupOf(turn))
    expect(finalStage?.dataset.expanded).toBe('true')
    expect(secondThinking.block.closest('.quickforge-process-stage-body')).toBe(stageBodyOf(finalStage))
  })

  it('keeps historical thinking owned by its source assistant while a sibling streams', () => {
    const turn = crossAssistantStreamingTurn()

    decorateProcessBlocks(turn.panel, [turn.historical, turn.streaming], true)

    const group = turn.historicalContent.querySelector('.quickforge-process-group')
    expect(group).toBeTruthy()
    expect(turn.historicalThinking.block.closest('.qf-assistant-message')).toBe(turn.historical)
    expect(turn.historicalThinking.block.closest('.quickforge-process-group')).toBe(group)
    expect(hintOf(turn.historicalThinking.header)?.getAttribute('text') ?? '').toBe('')
    expect(hintOf(turn.historicalThinking.header)?.getAttribute('running')).toBe('false')
    expect(hintOf(turn.firstStreamingThinking.header)?.getAttribute('text') ?? '').toBe('')
    expect(hintOf(turn.firstStreamingThinking.header)?.getAttribute('running')).toBe('false')
    expect(hintOf(turn.secondStreamingThinking.header)?.getAttribute('text')).toBe('第二段')
    expect(stageOf(group)?.dataset.expanded).toBe('true')

    const stage = stageOf(group)
    const stageSummary = stage?.querySelector(':scope > .quickforge-process-stage-summary') as
      (FakeNode & { onclick?: (event: { preventDefault(): void; stopPropagation(): void }) => void }) | null
    stageSummary?.onclick?.({ preventDefault() {}, stopPropagation() {} })
    expect(stage?.dataset.expanded).toBe('false')

    const nextNow = Date.now() + 1000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(nextNow)
    turn.streaming.message = {
      timestamp: 2,
      content: [
        { type: 'thinking', thinking: '   ' },
        { type: 'thinking', thinking: '第一段\n' },
        { type: 'thinking', thinking: '第二段更新' },
      ],
    }
    decorateProcessBlocks(turn.panel, [turn.historical, turn.streaming], true)
    expect(hintOf(turn.secondStreamingThinking.header)?.getAttribute('text')).toBe('第二段更新')
    expect(stage?.dataset.expanded).toBe('false')
    nowSpy.mockRestore()

    releaseProcessGroups(turn.panel)
    const thirdStreamingThinking = thinkingRow()
    turn.streamingContent.append(thirdStreamingThinking.block)
    turn.streaming.message.content.push({ type: 'thinking', thinking: '第三段' })
    decorateProcessBlocks(turn.panel, [turn.historical, turn.streaming], true)
    const rebuiltDuringStreaming = turn.historicalContent.querySelector('.quickforge-process-group')
    expect(rebuiltDuringStreaming).toBeTruthy()
    expect(rebuiltDuringStreaming).not.toBe(group)
    expect(hintOf(thirdStreamingThinking.header)?.getAttribute('text')).toBe('第三段')
    expect(stageOf(rebuiltDuringStreaming)?.dataset.expanded).toBe('false')

    turn.streaming.isStreaming = false
    releaseProcessGroups(turn.panel)
    expect(turn.historicalThinking.block.parentNode).toBe(turn.historicalContent)
    expect(turn.firstStreamingThinking.block.parentNode).toBe(turn.streamingContent)
    expect(turn.secondStreamingThinking.block.parentNode).toBe(turn.streamingContent)
    expect(thirdStreamingThinking.block.parentNode).toBe(turn.streamingContent)
    decorateProcessBlocks(turn.panel, [turn.historical, turn.streaming], false)
    expect(turn.historicalContent.querySelector('.quickforge-process-group')).toBeTruthy()
    expect(hintOf(turn.historicalThinking.header)?.getAttribute('running')).toBe('false')
    expect(hintOf(turn.firstStreamingThinking.header)?.getAttribute('running')).toBe('false')
    expect(hintOf(turn.secondStreamingThinking.header)?.getAttribute('running')).toBe('false')
  })

  it('keeps a stage the user manually collapsed collapsed while streaming continues', () => {
    const turn = streamingThinkingTurn('先思考一下…', { withTool: true })
    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    const stage = stageOf(groupOf(turn))
    expect(stage?.dataset.expanded).toBe('true')

    const stageSummary = stage?.querySelector(':scope > .quickforge-process-stage-summary') as
      (FakeNode & { onclick?: (event: { preventDefault(): void; stopPropagation(): void }) => void }) | null
    stageSummary?.onclick?.({ preventDefault() {}, stopPropagation() {} })
    expect(stage?.dataset.expanded).toBe('false')

    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    expect(stage?.dataset.expanded).toBe('false')
    expect(hintOf(turn.thinking.header)?.getAttribute('running')).toBe('true')
  })

  it('signals reading intent when the user toggles a stage (detaches tail-following)', () => {
    const turn = streamingThinkingTurn('先思考一下…', { withTool: true })
    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    const stage = stageOf(groupOf(turn))

    const captured: Event[] = []
    const stageSummary = stage?.querySelector(':scope > .quickforge-process-stage-summary') as
      (FakeNode & {
        onclick?: (event: { preventDefault(): void; stopPropagation(): void }) => void
        dispatchEvent?: (event: Event) => boolean
      }) | null
    if (stageSummary) stageSummary.dispatchEvent = (event: Event) => { captured.push(event); return true }

    stageSummary?.onclick?.({ preventDefault() {}, stopPropagation() {} })

    expect(captured.map((event) => (event as CustomEvent).type)).toEqual(['quickforge:reading-intent'])
    expect((captured[0] as CustomEvent).bubbles).toBe(true)
    expect(stage?.dataset.expanded).toBe('false')
  })

  it('signals reading intent when the user toggles the process group summary', () => {
    const turn = streamingThinkingTurn('先思考一下…', { withTool: true })
    decorateProcessBlocks(turn.panel, [turn.assistant], true)
    const group = groupOf(turn)

    const captured: Event[] = []
    const summary = group?.querySelector('.quickforge-process-summary') as
      (FakeNode & {
        onpointerdown?: (event: { button?: number; isPrimary?: boolean }) => void
        onclick?: (event: { detail?: number; preventDefault(): void; stopPropagation(): void }) => void
        dispatchEvent?: (event: Event) => boolean
      }) | null
    if (summary) summary.dispatchEvent = (event: Event) => { captured.push(event); return true }

    summary?.onpointerdown?.({ button: 0, isPrimary: true, stopPropagation() {} })

    expect(captured.map((event) => (event as CustomEvent).type)).toEqual(['quickforge:reading-intent'])
    expect((captured[0] as CustomEvent).bubbles).toBe(true)
  })
})
