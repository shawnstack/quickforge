import { t } from '@/lib/i18n'
import { emitReadingIntent } from '../../scroll-sync'
import {
  assistantContentContainer,
  isProcessNodeKind,
  processBodyHasContent,
  processSectionNeedsStage,
  splitProcessStageSections,
} from './dom-queries'
import { groupedProcessNodeHasCurrentReplacement } from './ownership'
import {
  type AssistantMessageElement,
  type GroupedProcessNode,
  PROCESS_BODY_INNER_CLASS,
  PROCESS_BODY_SELECTOR,
  PROCESS_FOLDED_ATTR,
  PROCESS_GROUP_SELECTOR,
  PROCESS_STAGE_BODY_SELECTOR,
  PROCESS_STAGE_DEFAULT_EXPANDED,
  PROCESS_STAGE_SELECTOR,
  PROCESS_STEP_CLASS,
  type ProcessGroupAnchorSource,
  type ProcessGroupElement,
  type ToolMessageElement,
  getProcessExpandedStates,
  groupedProcessNodeSequences,
  processGroupDefaultExpanded,
  processStageStateKey,
  rememberProcessExpandedState,
  resolveProcessExpandedState,
  setProcessFlag,
  shouldToggleProcessSummary,
  syncProcessGroupExpandedState,
} from './state'
import {
  isGroupableProcessTool,
  processGroupLabel,
  processStageLabel,
  summarizeProcessStageTools,
} from './summary'
import { decorateProcessThinkingBlocks } from './thinking'

export function processGroupAnchorIndex(sources: ProcessGroupAnchorSource[]) {
  return sources.findIndex((source) => source.connected)
}

function createProcessStep() {
  const step = document.createElement('div')
  step.className = PROCESS_STEP_CLASS
  return step
}

/**
 * 折叠组 body 的动画壳层：grid-template-rows 0fr↔1fr 过渡要求全部内容挂在 min-height:0 的 inner 下。
 * 幂等返回已有 inner，避免重复创建。
 */
function ensureProcessBodyInner(body: HTMLElement) {
  for (const child of Array.from(body.children)) {
    if (child.classList.contains(PROCESS_BODY_INNER_CLASS)) return child as HTMLElement
  }
  const inner = document.createElement('div')
  inner.className = PROCESS_BODY_INNER_CLASS
  body.append(inner)
  return inner
}

function createProcessStage() {
  const stage = document.createElement('div')
  stage.className = 'quickforge-process-stage'
  stage.dataset.expanded = 'false'

  const summary = document.createElement('button')
  summary.type = 'button'
  summary.className = 'quickforge-process-stage-summary'
  summary.innerHTML = `
    <span class="quickforge-process-stage-label"></span>
    <span class="quickforge-process-stage-chevron" aria-hidden="true">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
    </span>
  `

  const body = document.createElement('div')
  body.className = 'quickforge-process-stage-body'
  ensureProcessBodyInner(body)
  stage.append(summary, body)
  return stage
}

function createProcessGroup() {
  const group = document.createElement('div') as ProcessGroupElement
  group.className = 'quickforge-process-group'
  group.dataset.expanded = 'false'

  const summary = document.createElement('button')
  summary.type = 'button'
  summary.className = 'quickforge-process-summary'
  summary.innerHTML = `
    <span class="quickforge-process-label"></span>
    <span class="quickforge-process-chevron" aria-hidden="true">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
    </span>
  `

  const body = document.createElement('div')
  body.className = 'quickforge-process-body'
  ensureProcessBodyInner(body)

  group.append(summary, body)
  return group
}

function updateProcessStageGroups(
  panel: HTMLElement,
  processKey: string,
  group: ProcessGroupElement,
  isAgentStreaming: boolean,
) {
  const stages = Array.from(group.querySelectorAll<HTMLElement>(PROCESS_STAGE_SELECTOR))
    .filter((stage) => stage.closest(PROCESS_GROUP_SELECTOR) === group)
  stages.forEach((stage, index) => {
    const stageBody = stage.querySelector<HTMLElement>(`:scope > ${PROCESS_STAGE_BODY_SELECTOR}`)
    const stageSummary = stage.querySelector<HTMLButtonElement>(':scope > .quickforge-process-stage-summary')
    const stageLabel = stage.querySelector<HTMLElement>(':scope > .quickforge-process-stage-summary > .quickforge-process-stage-label')
    if (!stageBody || !stageSummary || !stageLabel) return

    const stageKey = processStageStateKey(processKey, index)
    const stageBodyId = `quickforge-${stageKey.replace(/[^a-z0-9_-]+/gi, '-')}`
    const previousStageKey = stage.dataset.quickforgeProcessKey
    stage.dataset.quickforgeProcessKey = stageKey
    const expanded = resolveProcessExpandedState(
      getProcessExpandedStates(panel).get(stageKey),
      previousStageKey === stageKey,
      stage.dataset.expanded === 'true',
      PROCESS_STAGE_DEFAULT_EXPANDED,
    )
    stage.dataset.expanded = String(expanded)
    const stageStreaming = isAgentStreaming && index === stages.length - 1
    const label = processStageLabel(summarizeProcessStageTools(
      stageBody.querySelectorAll<ToolMessageElement>('tool-message, .qf-tool-message'),
    ), stageStreaming)
    if (stageLabel.textContent !== label) stageLabel.textContent = label
    stageBody.id = stageBodyId
    stageSummary.setAttribute('aria-controls', stageBodyId)
    stageSummary.setAttribute('aria-expanded', String(expanded))
    stageSummary.setAttribute('aria-label', `${stageLabel.textContent} · ${expanded ? t('collapseProcess') : t('expandProcess')}`)
    stageSummary.onclick = (event) => {
      event.preventDefault()
      event.stopPropagation()
      const nextExpanded = stage.dataset.expanded !== 'true'
      stage.dataset.expanded = String(nextExpanded)
      rememberProcessExpandedState(panel, stageKey, nextExpanded)
      stageSummary.setAttribute('aria-expanded', String(nextExpanded))
      stageSummary.setAttribute('aria-label', `${stageLabel.textContent} · ${nextExpanded ? t('collapseProcess') : t('expandProcess')}`)
      emitReadingIntent(stageSummary)
    }
  })
}

export function updateProcessGroup(
  panel: HTMLElement,
  processKey: string,
  assistants: AssistantMessageElement[],
  group: ProcessGroupElement,
  isAgentStreaming: boolean,
) {
  syncProcessGroupExpandedState(panel, group, processKey, processGroupDefaultExpanded(isAgentStreaming))
  group.dataset.streaming = String(isAgentStreaming)
  const body = group.querySelector<HTMLElement>(`:scope > ${PROCESS_BODY_SELECTOR}`)
  const summary = group.querySelector<HTMLButtonElement>('.quickforge-process-summary')
  const label = group.querySelector<HTMLElement>('.quickforge-process-label')
  if (!body || !summary || !label) return

  const nextLabel = processGroupLabel(assistants, group, isAgentStreaming)
  if (label.textContent !== nextLabel) label.textContent = nextLabel

  const expanded = group.dataset.expanded === 'true'
  const bodyId = `quickforge-${processKey.replace(/[^a-z0-9_-]+/gi, '-')}`
  body.id = bodyId
  summary.setAttribute('aria-controls', bodyId)
  summary.setAttribute('aria-expanded', String(expanded))
  summary.setAttribute('aria-label', `${nextLabel} · ${expanded ? t('collapseProcess') : t('expandProcess')}`)

  const toggleExpanded = () => {
    const nextExpanded = group.dataset.expanded !== 'true'
    group.dataset.expanded = String(nextExpanded)
    rememberProcessExpandedState(panel, processKey, nextExpanded)
    summary.setAttribute('aria-expanded', String(nextExpanded))
    summary.setAttribute('aria-label', `${nextLabel} · ${nextExpanded ? t('collapseProcess') : t('expandProcess')}`)
    emitReadingIntent(summary)
  }
  summary.onpointerdown = (event) => {
    if (!shouldToggleProcessSummary(isAgentStreaming, 'pointerdown', event)) return
    event.stopPropagation()
    toggleExpanded()
  }
  summary.onclick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!shouldToggleProcessSummary(isAgentStreaming, 'click', event)) return
    toggleExpanded()
  }

  updateProcessStageGroups(panel, processKey, group, isAgentStreaming)
  decorateProcessThinkingBlocks(group)
}

export function processNodeSequenceIsCurrent(
  previous: Array<{ node: { isConnected: boolean }; sourceAssistant: unknown }> | undefined,
  current: Array<{ node: unknown; sourceAssistant: unknown }>,
) {
  return Boolean(previous && previous.length === current.length && previous.every((item, index) => (
    item.node.isConnected
    && item.node === current[index]?.node
    && item.sourceAssistant === current[index]?.sourceAssistant
  )))
}

export function processToolSuffixAppendStart(
  previous: Array<{ node: { isConnected: boolean; tagName: string }; sourceAssistant: unknown }> | undefined,
  current: Array<{ node: { tagName: string }; sourceAssistant: unknown }>,
) {
  if (!previous || previous.length === 0 || current.length <= previous.length) return undefined
  const prefixMatches = previous.every((item, index) => (
    item.node.isConnected
    && item.node === current[index]?.node
    && item.sourceAssistant === current[index]?.sourceAssistant
  ))
  if (!prefixMatches) return undefined

  const previousTail = previous[previous.length - 1]
  if (!isGroupableProcessTool(previousTail.node as HTMLElement)) return undefined
  const appended = current.slice(previous.length)
  return appended.every((item) => isGroupableProcessTool(item.node as HTMLElement))
    ? previous.length
    : undefined
}

/** 过程项按时间线原序直接挂进容器 inner 里的单个 step。 */
function populateProcessContainer(container: HTMLElement, items: GroupedProcessNode[]) {
  const step = createProcessStep()
  for (const { node } of items) {
    setProcessFlag(node, PROCESS_FOLDED_ATTR, true)
    step.append(node)
  }
  ensureProcessBodyInner(container).append(step)
}

function populateProcessGroup(group: ProcessGroupElement, items: GroupedProcessNode[]) {
  const body = group.querySelector<HTMLElement>(`:scope > ${PROCESS_BODY_SELECTOR}`)
  if (!body) return false

  const sections = splitProcessStageSections(
    items,
    (item) => isProcessNodeKind(item.node, 'markdown-block'),
  )
  for (const section of sections) {
    if (section.kind === 'detail' || !processSectionNeedsStage(section.items)) {
      populateProcessContainer(body, section.items)
      continue
    }

    const stage = createProcessStage()
    const stageBody = stage.querySelector<HTMLElement>(PROCESS_STAGE_BODY_SELECTOR)
    if (!stageBody) continue
    populateProcessContainer(stageBody, section.items)
    ensureProcessBodyInner(body).append(stage)
  }
  groupedProcessNodeSequences.set(group, items)
  return processBodyHasContent(group)
}

export function createTurnProcessGroup(
  items: GroupedProcessNode[],
  assistants: AssistantMessageElement[],
) {
  const anchorIndex = processGroupAnchorIndex(items.map((item) => ({
    connected: item.sourceParent?.isConnected === true && item.node.isConnected,
  })))
  const anchor = anchorIndex >= 0 ? items[anchorIndex] : undefined
  const stableAssistant = [...assistants].reverse().find((assistant) => assistant.isStreaming !== true)
  const stableContainer = stableAssistant ? assistantContentContainer(stableAssistant) : null
  if (!anchor?.sourceParent?.isConnected && !stableContainer) return null

  const group = createProcessGroup()
  if (anchor?.sourceParent?.isConnected) {
    anchor.sourceParent.insertBefore(group, anchor.node)
  } else if (stableContainer) {
    stableContainer.append(group)
  }
  return populateProcessGroup(group, items) ? group : null
}

/**
 * 组仍存活时的增量收尾：只在末尾多出连续可分组工具行时，把新行搬进既有 stage 的 step，
 * 避免全量重建搬动已有节点导致 CSS 动画闪烁；条件不满足时返回 false 交由全量重建兜底。
 */
export function appendProcessToolSuffix(group: ProcessGroupElement, currentNodes: GroupedProcessNode[]) {
  const previous = groupedProcessNodeSequences.get(group)
  const appendStart = previous ? processToolSuffixAppendStart(previous, currentNodes) : undefined
  if (!previous || appendStart === undefined) return false

  const nodesStillOwned = previous.every((item) => (
    group.contains(item.node) && !groupedProcessNodeHasCurrentReplacement(item)
  ))
  if (!nodesStillOwned) return false

  const tail = previous[previous.length - 1].node
  const step = tail.parentElement
  const stageInner = step?.parentElement
  if (
    !step
    || !step.classList.contains(PROCESS_STEP_CLASS)
    || !stageInner
    || !stageInner.classList.contains(PROCESS_BODY_INNER_CLASS)
    || stageInner.closest(PROCESS_GROUP_SELECTOR) !== group
    || step.children[step.children.length - 1] !== tail
  ) return false

  currentNodes.slice(appendStart).forEach(({ node }) => {
    setProcessFlag(node, PROCESS_FOLDED_ATTR, true)
    step.append(node)
  })
  groupedProcessNodeSequences.set(group, currentNodes)
  return true
}
