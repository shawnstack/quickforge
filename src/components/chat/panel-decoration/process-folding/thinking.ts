import { t } from '@/lib/i18n'
import { assistantMessageList, assistantThinkingChunks } from './dom-queries'
import {
  type AssistantMessageElement,
  MESSAGE_LIST_SCOPE_SELECTOR,
  PROCESS_GROUP_SELECTOR,
  type ProcessGroupElement,
  type ProcessThinkingChild,
  processThinkingSources,
} from './state'

const PROCESS_THINKING_HINT_MAX_CHARS = 500
const PROCESS_THINKING_HINT_THROTTLE_MS = 300
const PROCESS_THINKING_HINT_CLASS = 'quickforge-process-thinking-hint'
const PROCESS_THINKING_HINT_VISIBLE_CLASS = 'quickforge-process-thinking-hint-visible'
const PROCESS_THINKING_HINT_IN_CLASS = 'quickforge-process-thinking-hint-in'
const PROCESS_THINKING_HINT_ROLL_ATTRIBUTE = 'roll'

type ProcessThinkingHintState = {
  lineIndex: number
  lastWriteAt: number
}

const processThinkingHintStates = new WeakMap<HTMLElement, ProcessThinkingHintState>()

function thinkingIconMarkup() {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5"/><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77"/><path d="M18 18a4 4 0 0 0 2-7.464"/><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.464"/><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77"/></svg>'
}

export function processThinkingChildIndexes(children: ProcessThinkingChild[]) {
  const candidates = children
    .map((child, index) => ({ child, index }))
    .filter(({ child }) => !child.quickforgeIcon)
  const chevron = candidates.find(({ child }) => child.markedChevron)
    ?? candidates.find(({ child }) => child.selfSvg || child.hasSvg)
  const label = candidates.find(({ child, index }) => child.markedLabel && index !== chevron?.index)
    ?? candidates.find(({ index }) => index !== chevron?.index)
  return {
    chevronIndex: chevron?.index,
    labelIndex: label?.index,
    chevronExpanded: chevron?.child.rotated === true,
  }
}

/** 最后一个非空段（含进行中未换行的行）与其行号（行身份）；无任何非空段返回 null。 */
function latestThinkingSegment(content: string): { lineIndex: number; text: string } | null {
  let end = content.length
  while (end >= 0) {
    const breakPos = end > 0 ? content.lastIndexOf('\n', end - 1) : -1
    const raw = content.slice(breakPos + 1, end)
    const trimmed = raw.trim()
    if (trimmed) {
      let lineIndex = 0
      for (let i = 0; i <= breakPos; i += 1) {
        if (content.charCodeAt(i) === 10) lineIndex += 1
      }
      const text = trimmed.length <= PROCESS_THINKING_HINT_MAX_CHARS
        ? trimmed
        : Array.from(trimmed).slice(0, PROCESS_THINKING_HINT_MAX_CHARS).join('')
      return { lineIndex, text }
    }
    if (breakPos < 0) break
    end = breakPos
  }
  return null
}

/**
 * 该思考块是否仍是正在流式写入的末尾段；出现 thinkingSignature 或不再是 content 末块时视为已结束，
 * 以便右侧提示立即淡出而不必等待整条消息结束。
 */
function isThinkingChunkLive(assistant: AssistantMessageElement, chunk: Record<string, unknown> | undefined): boolean {
  if (!chunk || assistant.isStreaming !== true) return false
  if (typeof chunk.thinkingSignature === 'string' && chunk.thinkingSignature !== '') return false
  const content = assistant.message?.content
  if (!Array.isArray(content) || content.length === 0) return false
  return content[content.length - 1] === chunk
}

/** 仅在该思考段仍在流式增长且思考块收起时返回其最新非空段，否则返回 null。 */
function processThinkingHintSegment(thinkingBlock: HTMLElement): { lineIndex: number; text: string } | null {
  const source = processThinkingSources.get(thinkingBlock)
  const assistant = source?.assistant
    ?? thinkingBlock.closest<AssistantMessageElement>('assistant-message, .qf-assistant-message')
  if (!assistant) return null
  const chunks = assistantThinkingChunks(assistant)
  const index = source?.index ?? Array.from(assistant.querySelectorAll<HTMLElement>('thinking-block, .qf-thinking-block'))
    .filter((node) => node.closest(MESSAGE_LIST_SCOPE_SELECTOR) === assistantMessageList(assistant))
    .indexOf(thinkingBlock)
  if (index < 0) return null
  const chunk = chunks[index]
  if (!isThinkingChunkLive(assistant, chunk)) return null
  const thinking = typeof chunk?.thinking === 'string' ? chunk.thinking : ''
  return latestThinkingSegment(thinking)
}

/**
 * 尾行提示（header 第四槽位 quickforge-tool-marquee）的逐帧幂等同步：
 * 同一行内增长按 300ms 节流且写 roll="false" 就地更新；行切换、思考结束或可见性变化立即写入。
 */
function syncProcessThinkingHint(header: HTMLElement, thinkingBlock: HTMLElement, chevron: Element) {
  const hint = Array.from(header.children).find(
    (child) => (child as HTMLElement).dataset.quickforgeThinkingRole === 'hint',
  ) as HTMLElement | undefined
  if (!hint) return
  const expanded = chevron.classList.contains('quickforge-process-thinking-chevron-expanded')
    || chevron.classList.contains('rotate-90')
  const segment = expanded ? null : processThinkingHintSegment(thinkingBlock)
  const text = segment?.text ?? ''
  const lineIndex = segment?.lineIndex ?? -1
  const visible = text !== ''
  const wasVisible = hint.classList.contains(PROCESS_THINKING_HINT_VISIBLE_CLASS)
  const previousText = hint.getAttribute('text') ?? ''
  const previousState = processThinkingHintStates.get(hint)
  const previousLineIndex = previousState?.lineIndex ?? -1
  const lastWriteAt = previousState?.lastWriteAt ?? 0
  const now = Date.now()

  const runningChanged = hint.getAttribute('running') !== String(visible)
  const textChanged = previousText !== text
  const visibleChanged = visible !== wasVisible
  const lineSwitched = visible && wasVisible && previousText !== '' && previousLineIndex !== lineIndex
  if (visible && wasVisible && !lineSwitched && textChanged
    && now - lastWriteAt < PROCESS_THINKING_HINT_THROTTLE_MS) return

  if (runningChanged) hint.setAttribute('running', String(visible))
  if (textChanged) {
    hint.setAttribute(PROCESS_THINKING_HINT_ROLL_ATTRIBUTE, lineSwitched ? 'true' : 'false')
    hint.setAttribute('text', text)
  }
  if (visibleChanged) hint.classList.toggle(PROCESS_THINKING_HINT_VISIBLE_CLASS, visible)
  if (lineSwitched) {
    hint.classList.remove(PROCESS_THINKING_HINT_IN_CLASS)
    void (hint as HTMLElement & { offsetWidth?: number }).offsetWidth
    hint.classList.add(PROCESS_THINKING_HINT_IN_CLASS)
  }
  if (runningChanged || textChanged || visibleChanged || lineSwitched) {
    processThinkingHintStates.set(hint, { lineIndex, lastWriteAt: now })
  }
}

/**
 * 接管过程组内被搬移的 React ThinkingBlock 原生头：补上 quickforge-process-thinking-header
 * 并重排为 [icon, label, chevron, hint] 以维持可见性与尾行提示契约。
 */
export function decorateProcessThinkingBlocks(group: ProcessGroupElement) {
  group.querySelectorAll<HTMLElement>('thinking-block, .qf-thinking-block').forEach((thinkingBlock) => {
    if (thinkingBlock.closest(PROCESS_GROUP_SELECTOR) !== group) return
    const header = thinkingBlock.querySelector<HTMLElement>(':scope > .thinking-block > .thinking-header, :scope.qf-thinking-block > .thinking-header')
    if (!header) return

    const children = Array.from(header.children) as Array<HTMLElement | SVGElement>
    const { chevronIndex, labelIndex, chevronExpanded } = processThinkingChildIndexes(children.map((child) => ({
      quickforgeIcon: child.dataset.quickforgeThinkingRole === 'icon' || child.classList.contains('quickforge-process-thinking-icon'),
      markedChevron: child.dataset.quickforgeThinkingRole === 'chevron',
      markedLabel: child.dataset.quickforgeThinkingRole === 'label',
      selfSvg: child.tagName.toLowerCase() === 'svg',
      hasSvg: Boolean(child.querySelector('svg')),
      rotated: child.classList.contains('rotate-90') || child.classList.contains('quickforge-process-thinking-chevron-expanded'),
    })))
    const chevron = chevronIndex === undefined ? undefined : children[chevronIndex]
    const label = labelIndex === undefined ? undefined : children[labelIndex]
    if (!chevron || !label) return

    let icon = children.find((child) => (
      child.dataset.quickforgeThinkingRole === 'icon'
      || child.classList.contains('quickforge-process-thinking-icon')
    ))
    let hint = children.find((child) => child.dataset.quickforgeThinkingRole === 'hint')

    if (chevron.dataset.quickforgeThinkingRole !== 'chevron') chevron.dataset.quickforgeThinkingRole = 'chevron'
    if (label.dataset.quickforgeThinkingRole !== 'label') label.dataset.quickforgeThinkingRole = 'label'
    const chevronClass = `quickforge-process-thinking-chevron${chevronExpanded ? ' quickforge-process-thinking-chevron-expanded' : ''}`
    if (chevron.getAttribute('class') !== chevronClass) chevron.setAttribute('class', chevronClass)
    if (label.getAttribute('class') !== 'quickforge-process-thinking-label') {
      label.setAttribute('class', 'quickforge-process-thinking-label')
    }
    const labelText = t('processThinking')
    if (label.textContent !== labelText) label.textContent = labelText

    if (!icon) {
      icon = document.createElement('span')
      icon.setAttribute('aria-hidden', 'true')
      icon.innerHTML = thinkingIconMarkup()
    }
    if (icon.dataset.quickforgeThinkingRole !== 'icon') icon.dataset.quickforgeThinkingRole = 'icon'
    if (!icon.classList.contains('quickforge-process-thinking-icon')) {
      icon.classList.add('quickforge-process-thinking-icon')
    }

    if (!hint) {
      hint = document.createElement('quickforge-tool-marquee')
      hint.dataset.quickforgeThinkingRole = 'hint'
      hint.setAttribute('aria-hidden', 'true')
      hint.setAttribute('class', PROCESS_THINKING_HINT_CLASS)
    }

    const ordered = header.children.length === 4
      && header.children[0] === icon
      && header.children[1] === label
      && header.children[2] === chevron
      && header.children[3] === hint
    if (!ordered) {
      header.prepend(icon)
      header.append(label, chevron, hint)
    }
    if (!header.classList.contains('quickforge-process-thinking-header')) {
      header.className = 'thinking-header quickforge-process-thinking-header'
    }
    syncProcessThinkingHint(header, thinkingBlock, chevron)
  })
}
