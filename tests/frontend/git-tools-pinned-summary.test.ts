import { describe, expect, it } from 'vitest'

import {
  allSummarySources,
  capsuleSource,
  cssSource,
  desktopWidgetBlock,
  dragSource,
  i18nSource,
  layoutSource,
  sectionsSource,
  summarySource,
  widgetSource,
} from './helpers/git-tools-pinned-summary-test-helpers'

describe('GitToolsPinnedSummary source contract', () => {
  it('always keeps the toolbar List trigger and exposes floating visibility state', () => {
    const trigger = summarySource.slice(summarySource.indexOf('ref={topTriggerRef}'), summarySource.indexOf('{desktopFloatingWidget}'))
    expect(trigger).toContain('<List className="size-[18px]" />')
    expect(trigger).toContain('onClick={toggleSummaryFromToolbar}')
    expect(trigger).toContain('aria-pressed={floatingSummaryVisible}')
    expect(trigger).toContain('aria-expanded={floatingSummaryVisible}')
    expect(layoutSource).toContain("const desktopMode: DesktopMode = expanded ? 'panel' : capsuleVisible ? 'capsule' : 'closed'")
    expect(layoutSource).toContain('if (floatingSummaryVisible) closeSummary()')
    expect(layoutSource).toContain('else if (desktopDraggable) openDesktopPanel()')
  })

  it('implements desktop closed, capsule, and panel transitions with compatible expanded semantics', () => {
    const open = layoutSource.slice(layoutSource.indexOf('const openDesktopPanel'), layoutSource.indexOf('const minimizeDesktopPanel'))
    const minimize = layoutSource.slice(layoutSource.indexOf('const minimizeDesktopPanel'), layoutSource.indexOf('const closeSummary'))
    const close = layoutSource.slice(layoutSource.indexOf('const closeSummary'), layoutSource.indexOf('const toggleSummaryFromToolbar'))
    expect(open).toContain('setCapsuleVisible(false)')
    expect(open).toContain('onExpandedChange(true)')
    expect(minimize).toContain('setCapsuleVisible(true)')
    expect(minimize).toContain('onExpandedChange(false)')
    expect(close).toContain('setCapsuleVisible(false)')
    expect(close).toContain('onExpandedChange(false)')
    expect(close).toContain('setDesktopWidgetClosing(true)')
    expect(close).toContain('}, 160)')
    expect(layoutSource).toContain('const previousExpandedRef = useRef(expanded)')
    expect(layoutSource).toContain('if (previousExpanded && !capsuleVisible && desktopWidgetMounted && !desktopWidgetClosing)')
  })

  it('keeps one mounted desktop widget and crossfades panel/capsule with measured dimensions', () => {
    const widget = desktopWidgetBlock()
    const applyResolvedLayoutBlock = layoutSource.slice(
      layoutSource.indexOf('const applyResolvedLayout'),
      layoutSource.indexOf('const getPanelNaturalHeight'),
    )
    expect(widget).toContain('data-mode={desktopMode === \'closed\' ? \'capsule\' : desktopMode}')
    expect(widget).toContain('data-closing={desktopWidgetClosing ? \'true\' : \'false\'}')
    expect(widget).toContain('quickforge-pinned-summary-capsule')
    expect(widget).toContain('quickforge-pinned-summary-panel')
    expect(layoutSource).toContain('new ResizeObserver(measure)')
    expect(layoutSource).toContain('resolvePinnedSummaryLayout(')
    expect(layoutSource).toContain("if (mode === 'panel') setPanelMaxHeight(layout.panelMaxHeight)")
    expect(applyResolvedLayoutBlock).not.toContain('updatePosition(layout.position)\n    setPanelMaxHeight')
    expect(layoutSource).toContain("'--quickforge-pinned-summary-panel-height'")
    expect(layoutSource).toContain('const borderBoxDelta = Math.max(0, panel.offsetHeight - panel.clientHeight)')
    expect(layoutSource).toContain('const headerHeight = desktopPanelHeaderRef.current?.offsetHeight ?? 0')
    expect(layoutSource).toContain('return headerHeight + content.scrollHeight + borderBoxDelta')
    expect(widget).toContain('ref={desktopPanelContentRef}')
    expect(layoutSource).toContain("'--quickforge-pinned-summary-capsule-width'")
    expect(layoutSource).toContain("'--quickforge-pinned-summary-panel-max-height': desktopMode !== 'panel' || panelMaxHeight === undefined")
    expect(widget).toContain('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4')
    expect(allSummarySources).not.toContain("branchMenuOpen ? 'overflow-visible'")
    expect(allSummarySources).not.toContain("branchMenuSide === 'left'")
    expect(cssSource).toContain('width 220ms cubic-bezier(.22,.8,.24,1)')
    expect(cssSource).toContain('height 220ms cubic-bezier(.22,.8,.24,1)')
    expect(cssSource).toContain('max-height: var(--quickforge-pinned-summary-panel-max-height')
    expect(cssSource).not.toContain('height: min(max-content')
    expect(cssSource).toContain('transform-origin: top right')
    expect(cssSource).toContain('.quickforge-pinned-summary-widget[data-mode="panel"] .quickforge-pinned-summary-capsule')
    expect(cssSource).toContain('.quickforge-pinned-summary-widget[data-mode="panel"] .quickforge-pinned-summary-panel')
    expect(cssSource).not.toMatch(/(?:\.quickforge-pinned-summary[^{}]*\[data-dragging|\[data-dragging[^{}]*\.quickforge-pinned-summary)/)
    expect(cssSource).toContain('@media (prefers-reduced-motion: reduce)')
    expect(cssSource).not.toContain('quickforge-pinned-summary-enter')
  })

  it('renders panel minimize and close as separate accessible actions', () => {
    const widget = desktopWidgetBlock()
    expect(widget).toContain("onClick={() => minimizeDesktopPanel()} aria-label={t('pinnedSummaryMinimize')}")
    expect(widget).toContain('<Minimize2 className="size-4"')
    expect(widget).toContain('<Maximize2 className="size-3.5" />')
    expect(widget).toContain("onClick={() => closeSummary({ focusTrigger: true })} aria-label={t('pinnedSummaryClose')}")
    expect(widget).toContain('<X className="size-4"')
  })

  it('uses a non-button Maximize2 visual slot inside the capsule body while keeping X independent', () => {
    const widget = desktopWidgetBlock()
    const capsuleMain = widget.slice(
      widget.indexOf('<button\n          ref={capsuleMainRef}'),
      widget.indexOf('<button\n          type="button"\n          className="quickforge-pinned-summary-capsule-close'),
    )
    expect(capsuleMain).toContain('className="quickforge-pinned-summary-capsule-main group')
    expect(capsuleMain).toContain('openDesktopPanel()')
    expect(capsuleMain).toContain('inline-flex size-7 shrink-0 items-center justify-center rounded-full')
    expect(capsuleMain).not.toContain('group-hover:bg-muted/40')
    expect(capsuleMain).not.toContain('group-focus-visible:bg-muted/40')
    expect(capsuleMain).toContain('aria-hidden="true"')
    expect(capsuleMain).toContain('<Maximize2 className="size-3.5" />')
    expect(capsuleMain.match(/<button/g)).toHaveLength(1)
    expect(widget).toContain('className="quickforge-pinned-summary-capsule-close')
    expect(widget).toContain('event.stopPropagation()')
    expect(widget).toContain('closeSummary({ focusTrigger: true })')
    expect(widget).toContain('<X className="size-4"')
    expect(widget).toContain('size-8 shrink-0')
    expect(allSummarySources).not.toContain('ChevronUp')
  })

  it('uses three semantic capsule categories with icons and one combined agent segment', () => {
    expect(capsuleSource).toContain("key: 'tasks'")
    expect(capsuleSource).toContain('<ListTodo className="size-3.5"')
    expect(capsuleSource).toContain("key: 'git'")
    expect(capsuleSource).toContain('<FileDiff className="size-3.5"')
    expect(capsuleSource).toContain("key: 'agents'")
    expect(capsuleSource).toContain('<Bot className="size-3.5"')
    expect(capsuleSource).toContain('<span>{agentRunningCount}</span>')
    expect(capsuleSource).toContain('<span>{agentFinishedCount}</span>')
    expect(capsuleSource).not.toContain('{agentRunningCount}/{agentFinishedCount}')
    expect(allSummarySources).not.toContain('pinnedSummaryCapsuleRunningAria')
    expect(allSummarySources).not.toContain('pinnedSummaryCapsuleFinishedAria')
    expect(capsuleSource).toContain("key: 'fallback'")
  })

  it('renders dividers only between actual segments without dead opacity classes', () => {
    expect(widgetSource).toContain('capsuleSegments.map((segment, index) => (')
    expect(widgetSource).toContain('index > 0 ? <span className="h-3.5 w-px shrink-0"')
    expect(allSummarySources).not.toContain('bg-foreground/15')
    expect(allSummarySources).not.toContain('border-border/60')
  })

  it('does not install or handle summary-level outside/Escape dismissal on desktop', () => {
    const dismissEffect = layoutSource.slice(
      layoutSource.indexOf('if (desktopDraggable || !floatingSummaryVisible || suspended) return'),
      layoutSource.indexOf('useEffect(() => () => {'),
    )
    expect(dismissEffect).toContain("getPinnedSummaryOutsideAction(false) === 'close'")
    expect(dismissEffect).toContain("if (event.key === 'Escape') closeSummary({ focusTrigger: true })")
    expect(dismissEffect).toContain("document.addEventListener('pointerdown', handlePointerDown)")
    expect(dismissEffect).toContain("document.addEventListener('keydown', handleKeyDown)")
    expect(dismissEffect).not.toContain('desktopWidgetRef.current?.contains')
    expect(dismissEffect).not.toContain('minimizeDesktopPanel')
    expect(dismissEffect).not.toContain('preventDefault')
    expect(dismissEffect).not.toContain('stopPropagation')
    expect(dragSource).toContain("export type PinnedSummaryOutsideAction = 'stay' | 'close'")
    expect(dragSource).not.toContain("'minimize'")
  })

  it('keeps current groups, task expansion, and agent folding state inside the component', () => {
    expect(summarySource).toContain('todos.slice(0, 3)')
    expect(sectionsSource).toContain("t('pinnedViewAllTasks'")
    expect(summarySource).toContain('setFinishedSubagentRunsCollapsed((value) => !value)')
    expect(sectionsSource).toContain('aria-expanded={!finishedSubagentRunsCollapsed}')
    expect(allSummarySources).not.toContain('finishedSubagentRuns.slice(0, 3)')
  })

  it('defines matching three-state and capsule aria keys in both languages', () => {
    for (const key of [
      'pinnedSummaryExpand',
      'pinnedSummaryMinimize',
      'pinnedSummaryClose',
      'pinnedSummaryTitle',
      'pinnedSummaryCapsuleAria',
      'pinnedSummaryCapsuleTasksAria',
      'pinnedSummaryCapsuleGitAria',
      'pinnedSummaryCapsuleAgentsAria',
      'pinnedSummaryCapsuleFallbackAria',
      'pinnedSummaryCapsuleSeparator',
      'pinnedGoalTitle',
    ]) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))).toHaveLength(2)
    }
    for (const removedKey of ['pinnedSummaryCapsuleRunningAria', 'pinnedSummaryCapsuleFinishedAria', 'pinnedSummaryDrag']) {
      expect(i18nSource).not.toContain(`${removedKey}:`)
    }
    expect(i18nSource).toContain("pinnedSummaryTitle: 'Pinned summary'")
    expect(i18nSource).toContain("pinnedSummaryTitle: '置顶摘要'")
    expect(i18nSource).toContain("pinnedSummaryMinimize: 'Minimize to summary'")
    expect(i18nSource).toContain("pinnedSummaryMinimize: '缩小为摘要'")
    expect(i18nSource).toContain("pinnedSummaryClose: 'Close pinned summary'")
    expect(i18nSource).toContain("pinnedSummaryClose: '关闭置顶摘要'")
  })

  it('keeps the desktop widget anchored and not draggable', () => {
    expect(allSummarySources).not.toContain('beginDrag')
    expect(allSummarySources).not.toContain('setPointerCapture')
    expect(allSummarySources).not.toContain('cursor-grab')
    expect(allSummarySources).not.toContain('GripHorizontal')
    expect(allSummarySources).not.toContain('hasPinnedSummaryDragThreshold')
    expect(allSummarySources).not.toContain('pointermove')
    expect(widgetSource).not.toContain('onPointerDown')
    expect(widgetSource).toContain("{t('pinnedSummaryTitle')}")
    expect(layoutSource).toContain("window.addEventListener('resize', clampCurrentPosition)")
  })
})
