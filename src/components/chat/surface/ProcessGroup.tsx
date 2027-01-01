/* eslint-disable react-refresh/only-export-components -- exports ProcessGroup views plus the shared expanded-state hook and body-id helper. */
import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { emitReadingIntent } from '../scroll-sync'
import {
  PROCESS_STAGE_DEFAULT_EXPANDED,
  processStageStateKey,
  shouldToggleProcessSummary,
} from '../panel-decoration/process-folding/state'
import { processStageLabel } from '../panel-decoration/process-folding/summary'
import { MarkdownBlock } from './Markdown'
import { ToolMessage } from './ToolMessage'
import { readProcessExpandedState, writeProcessExpandedState } from './process-expanded-store'
import {
  computeProcessFilterSummary,
  groupSectionTimelineEntries,
  isKeyProcessTimelineItem,
  markHealedToolErrors,
  type ProcessFilterMode,
} from './process-timeline-grouping'
import { ProcessFilterBar, ProcessReadBatchView } from './ProcessReadBatch'
import {
  extractLatestThinkingSegment,
  type ProcessStagePlan,
  type ProcessTimelineItem,
  type TurnProcessGroupPlan,
} from './process-turn-model'

const PROCESS_THINKING_HINT_THROTTLE_MS = 300
const PROCESS_THINKING_HINT_CLASS = 'quickforge-process-thinking-hint'
const PROCESS_THINKING_HINT_VISIBLE_CLASS = 'quickforge-process-thinking-hint-visible'
const PROCESS_THINKING_HINT_IN_CLASS = 'quickforge-process-thinking-hint-in'

function ProcessChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function ProcessThinkingBrainIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 18V5" />
      <path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4" />
      <path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5" />
      <path d="M17.997 5.125a4 4 0 0 1 2.526 5.77" />
      <path d="M18 18a4 4 0 0 0 2-7.464" />
      <path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517" />
      <path d="M6 18a4 4 0 0 1-2-7.464" />
      <path d="M6.003 5.125a4 4 0 0 0-2.526 5.77" />
    </svg>
  )
}

type ProcessThinkingBlockProps = {
  content: string
  isStreaming: boolean
  isLiveThinking: boolean
}

const ProcessThinkingBlock = memo(function ProcessThinkingBlock({
  content,
  isStreaming,
  isLiveThinking,
}: ProcessThinkingBlockProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const hintRef = useRef<HTMLElement | null>(null)
  const hintStateRef = useRef<{ lineIndex: number; lastWriteAt: number }>({ lineIndex: -1, lastWriteAt: 0 })

  useEffect(() => {
    const hint = hintRef.current
    if (!hint) return
    const segment = !isExpanded && isLiveThinking ? extractLatestThinkingSegment(content) : null
    const visible = Boolean(segment)
    const text = segment?.text ?? ''
    const lineIndex = segment?.lineIndex ?? -1
    const previous = hintStateRef.current
    const now = Date.now()
    const lineSwitched = visible && previous.lineIndex >= 0 && previous.lineIndex !== lineIndex
    const runningChanged = hint.getAttribute('running') !== String(visible)
    const textChanged = visible && hint.getAttribute('text') !== text
    const visibleChanged = hint.classList.contains(PROCESS_THINKING_HINT_VISIBLE_CLASS) !== visible

    if (!runningChanged && !visibleChanged && !lineSwitched && textChanged
      && now - previous.lastWriteAt < PROCESS_THINKING_HINT_THROTTLE_MS) {
      return
    }

    if (runningChanged) hint.setAttribute('running', String(visible))
    if (textChanged) {
      hint.setAttribute('roll', lineSwitched ? 'true' : 'false')
      hint.setAttribute('text', text)
    }
    if (visibleChanged) hint.classList.toggle(PROCESS_THINKING_HINT_VISIBLE_CLASS, visible)
    if (lineSwitched) {
      hint.classList.remove(PROCESS_THINKING_HINT_IN_CLASS)
      void (hint as HTMLElement & { offsetWidth?: number }).offsetWidth
      hint.classList.add(PROCESS_THINKING_HINT_IN_CLASS)
    }
    if (runningChanged || textChanged || visibleChanged || lineSwitched) {
      hintStateRef.current = { lineIndex, lastWriteAt: now }
    }
  }, [content, isExpanded, isLiveThinking])

  return (
    <div className="qf-thinking-block thinking-block" data-quickforge-process-folded="true">
      <button
        type="button"
        className="thinking-header quickforge-process-thinking-header"
        aria-expanded={isExpanded}
        onPointerDown={(event) => {
          setIsExpanded((expanded) => !expanded)
          emitReadingIntent(event.currentTarget)
        }}
        onClick={(event) => {
          if (event.detail > 0) return
          setIsExpanded((expanded) => !expanded)
          emitReadingIntent(event.currentTarget)
        }}
      >
        <span
          className="quickforge-process-thinking-icon"
          data-quickforge-thinking-role="icon"
          aria-hidden="true"
        >
          <ProcessThinkingBrainIcon />
        </span>
        <span
          className="quickforge-process-thinking-label"
          data-quickforge-thinking-role="label"
          data-quickforge-thinking-streaming={isStreaming ? 'true' : undefined}
        >
          {t('processThinking')}
        </span>
        <span
          className={cn(
            'quickforge-process-thinking-chevron',
            isExpanded && 'quickforge-process-thinking-chevron-expanded',
          )}
          data-quickforge-thinking-role="chevron"
        >
          <ChevronRight className="inline-block size-3.5" />
        </span>
        {createElement('quickforge-tool-marquee', {
          ref: hintRef,
          class: PROCESS_THINKING_HINT_CLASS,
          'data-quickforge-thinking-role': 'hint',
          'aria-hidden': 'true',
        })}
      </button>
      {isExpanded ? <MarkdownBlock content={content} isThinking finalized={!isStreaming} /> : null}
    </div>
  )
})

function renderProcessTimelineItem(item: ProcessTimelineItem, healedError = false) {
  if (item.part.kind === 'thinking') {
    return (
      <ProcessThinkingBlock
        key={item.itemKey}
        content={item.part.thinking}
        isStreaming={item.isStreaming}
        isLiveThinking={item.isLiveThinking}
      />
    )
  }
  if (item.part.kind === 'text') {
    return (
      <MarkdownBlock
        key={item.itemKey}
        content={item.part.text}
        finalized={!item.isStreaming}
        processFolded
      />
    )
  }
  return (
    <ToolMessage
      key={item.itemKey}
      tool={item.tool}
      toolCall={item.part.call}
      result={item.toolResult}
      pending={item.toolPending}
      aborted={item.toolAborted}
      isStreaming={item.isStreaming}
      processFolded
      healedError={healedError}
    />
  )
}

function renderSectionEntries(params: {
  scopeKey: string
  turnKey: string
  items: readonly ProcessTimelineItem[]
  healedKeys: ReadonlySet<string>
  filterMode: ProcessFilterMode
  isGroupStreaming: boolean
}) {
  const { scopeKey, turnKey, items, healedKeys, filterMode, isGroupStreaming } = params
  if (filterMode === 'key') {
    return items
      .filter((item) => isKeyProcessTimelineItem(item, healedKeys))
      .map((item) => renderProcessTimelineItem(item, healedKeys.has(item.itemKey)))
  }
  const entries = groupSectionTimelineEntries(items, healedKeys)
  return entries.map((entry) => {
    if (entry.kind === 'read-batch') {
      return (
        <ProcessReadBatchView
          key={entry.batchKey}
          scopeKey={scopeKey}
          turnKey={turnKey}
          batch={entry}
          isGroupStreaming={isGroupStreaming}
          renderItem={renderProcessTimelineItem}
        />
      )
    }
    return renderProcessTimelineItem(entry.item, entry.healedError)
  })
}

type ProcessStageViewProps = {
  scopeKey: string
  turnKey: string
  section: ProcessStagePlan
  isGroupStreaming: boolean
  healedKeys: ReadonlySet<string>
  filterMode: ProcessFilterMode
}

const ProcessStageView = memo(function ProcessStageView({
  scopeKey,
  turnKey,
  section,
  isGroupStreaming,
  healedKeys,
  filterMode,
}: ProcessStageViewProps) {
  const stageKey = processStageStateKey(turnKey, section.stageIndex)
  const stateToken = `${scopeKey}|${stageKey}`
  const [expandedState, setExpandedState] = useState(() => ({
    token: stateToken,
    expanded: readProcessExpandedState(scopeKey, stageKey, PROCESS_STAGE_DEFAULT_EXPANDED),
  }))
  const expanded = expandedState.token === stateToken
    ? expandedState.expanded
    : readProcessExpandedState(scopeKey, stageKey, PROCESS_STAGE_DEFAULT_EXPANDED)
  const label = processStageLabel(section.stageSummary, section.isStreaming)
  const bodyId = `quickforge-${stageKey.replace(/[^a-z0-9_-]+/gi, '-')}`

  const toggle = useCallback((target: HTMLElement) => {
    const next = !expanded
    writeProcessExpandedState(scopeKey, stageKey, next)
    setExpandedState({ token: stateToken, expanded: next })
    emitReadingIntent(target)
  }, [expanded, scopeKey, stageKey, stateToken])

  const handlePointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (!shouldToggleProcessSummary(isGroupStreaming, 'pointerdown', event)) return
    event.stopPropagation()
    toggle(event.currentTarget)
  }, [isGroupStreaming, toggle])

  const handleClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!shouldToggleProcessSummary(isGroupStreaming, 'click', event)) return
    toggle(event.currentTarget)
  }, [isGroupStreaming, toggle])

  const renderedChildren = renderSectionEntries({
    scopeKey,
    turnKey,
    items: section.items,
    healedKeys,
    filterMode,
    isGroupStreaming,
  })
  if (filterMode === 'key' && renderedChildren.length === 0) return null

  return (
    <div
      className="quickforge-process-stage"
      data-expanded={String(expanded)}
      data-quickforge-process-key={stageKey}
    >
      <button
        type="button"
        className="quickforge-process-stage-summary"
        aria-controls={bodyId}
        aria-expanded={expanded}
        aria-label={`${label} · ${expanded ? t('collapseProcess') : t('expandProcess')}`}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
      >
        <span className="quickforge-process-stage-label">{label}</span>
        <span className="quickforge-process-stage-chevron" aria-hidden="true">
          <ProcessChevronIcon />
        </span>
      </button>
      <div id={bodyId} className="quickforge-process-stage-body">
        <div className="quickforge-process-body-inner">
          <div className="quickforge-process-step">
            {renderedChildren}
          </div>
        </div>
      </div>
    </div>
  )
})

/** 生成与回合键对应的稳定 DOM id，供顶部折叠栏和底部操作栏共用 aria-controls。 */
export function processGroupBodyId(turnKey: string) {
  return `quickforge-${turnKey.replace(/[^a-z0-9_-]+/gi, '-')}`
}

/** 管理过程组的展开态并与会话级记忆同步；plan 为空或切换回合时重置 token，切入时再读取最新记忆。 */
export function useProcessGroupExpanded(scopeKey: string, plan: TurnProcessGroupPlan | null) {
  const turnKey = plan?.turnKey ?? ''
  const defaultExpanded = plan?.defaultExpanded ?? false
  const stateToken = plan ? `${scopeKey}|${turnKey}` : null
  const [expandedState, setExpandedState] = useState<{ token: string | null; expanded: boolean }>(() => ({
    token: stateToken,
    expanded: plan ? readProcessExpandedState(scopeKey, turnKey, defaultExpanded) : false,
  }))
  if (expandedState.token !== stateToken) {
    setExpandedState({
      token: stateToken,
      expanded: plan ? readProcessExpandedState(scopeKey, turnKey, defaultExpanded) : false,
    })
  }
  const expanded = !plan
    ? false
    : expandedState.token === stateToken
      ? expandedState.expanded
      : readProcessExpandedState(scopeKey, turnKey, defaultExpanded)

  const toggle = useCallback((target: HTMLElement) => {
    if (!plan || !stateToken) return
    const next = !expanded
    writeProcessExpandedState(scopeKey, plan.turnKey, next)
    setExpandedState({ token: stateToken, expanded: next })
    emitReadingIntent(target)
  }, [expanded, plan, scopeKey, stateToken])

  return { expanded, toggle }
}

const ProcessGroupBodyContent = memo(function ProcessGroupBodyContent({
  scopeKey,
  plan,
}: {
  scopeKey: string
  plan: TurnProcessGroupPlan
}) {
  const [filterMode, setFilterMode] = useState<ProcessFilterMode>('all')
  const healedKeys = useMemo(() => {
    const allItems: ProcessTimelineItem[] = []
    for (let i = 0; i < plan.sections.length; i += 1) {
      allItems.push(...plan.sections[i].items)
    }
    return markHealedToolErrors(allItems)
  }, [plan.sections])

  const filterSummary = useMemo(
    () => computeProcessFilterSummary(plan.sections, healedKeys),
    [healedKeys, plan.sections],
  )
  const effectiveFilterMode: ProcessFilterMode = filterSummary.showFilter ? filterMode : 'all'

  return (
    <>
      <ProcessFilterBar
        filterMode={effectiveFilterMode}
        summary={filterSummary}
        onChange={setFilterMode}
      />
      {plan.sections.map((section, sectionIdx) => {
        if (section.needsStageWrapper) {
          return (
            <ProcessStageView
              key={`stage:${section.stageIndex}`}
              scopeKey={scopeKey}
              turnKey={plan.turnKey}
              section={section}
              isGroupStreaming={plan.isStreaming}
              healedKeys={healedKeys}
              filterMode={effectiveFilterMode}
            />
          )
        }
        const children = renderSectionEntries({
          scopeKey,
          turnKey: plan.turnKey,
          items: section.items,
          healedKeys,
          filterMode: effectiveFilterMode,
          isGroupStreaming: plan.isStreaming,
        })
        if (effectiveFilterMode === 'key' && children.length === 0) return null
        return (
          <div key={`step:${sectionIdx}`} className="quickforge-process-step">
            {children}
          </div>
        )
      })}
    </>
  )
})

type ProcessGroupViewProps = {
  scopeKey: string
  plan: TurnProcessGroupPlan
}

/**
 * React 原生过程折叠组：直接按回合数据渲染折叠壳、内层阶段与时间线项，
 * 消除命令式 DOM 搬运与 `ProcessGroupReleaseBoundary` 拆装闪烁。
 */
export const ProcessGroupView = memo(function ProcessGroupView({
  scopeKey,
  plan,
}: ProcessGroupViewProps) {
  const { expanded, toggle } = useProcessGroupExpanded(scopeKey, plan)
  const bodyId = processGroupBodyId(plan.turnKey)

  const handlePointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (!shouldToggleProcessSummary(plan.isStreaming, 'pointerdown', event)) return
    event.stopPropagation()
    toggle(event.currentTarget)
  }, [plan.isStreaming, toggle])

  const handleClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!shouldToggleProcessSummary(plan.isStreaming, 'click', event)) return
    toggle(event.currentTarget)
  }, [plan.isStreaming, toggle])

  return (
    <div
      className="quickforge-process-group"
      data-expanded={String(expanded)}
      data-streaming={String(plan.isStreaming)}
      data-quickforge-process-key={plan.turnKey}
      data-quickforge-process-placement="top"
      data-quickforge-process-react="true"
    >
      <button
        type="button"
        className="quickforge-process-summary"
        aria-controls={bodyId}
        aria-expanded={expanded}
        aria-label={`${plan.label} · ${expanded ? t('collapseProcess') : t('expandProcess')}`}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
      >
        <span className="quickforge-process-label">{plan.label}</span>
        <span className="quickforge-process-chevron" aria-hidden="true">
          <ProcessChevronIcon />
        </span>
      </button>
      <div id={bodyId} className="quickforge-process-body">
        <div className="quickforge-process-body-inner">
          <ProcessGroupBodyContent scopeKey={scopeKey} plan={plan} />
        </div>
      </div>
    </div>
  )
})

type ProcessGroupInlineViewProps = {
  scopeKey: string
  plan: TurnProcessGroupPlan
  expanded: boolean
}

/** 挂在底部操作栏正下方的无顶栏过程体，用于结果优先模式下按需原地展开。 */
export const ProcessGroupInlineView = memo(function ProcessGroupInlineView({
  scopeKey,
  plan,
  expanded,
}: ProcessGroupInlineViewProps) {
  const bodyId = processGroupBodyId(plan.turnKey)
  return (
    <div
      className="quickforge-process-group quickforge-process-group-inline"
      data-expanded={String(expanded)}
      data-streaming={String(plan.isStreaming)}
      data-quickforge-process-key={plan.turnKey}
      data-quickforge-process-placement="action-bar"
      data-quickforge-process-react="true"
    >
      <div id={bodyId} className="quickforge-process-body">
        <div className="quickforge-process-body-inner">
          <ProcessGroupBodyContent scopeKey={scopeKey} plan={plan} />
        </div>
      </div>
    </div>
  )
})
