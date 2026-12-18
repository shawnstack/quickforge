import { describe, expect, it } from 'vitest'

import {
  allSummarySources,
  appSource,
  layoutSource,
  summarySource,
  toolbarSource,
  widgetSource,
} from './helpers/git-tools-pinned-summary-test-helpers'

describe('GitToolsPinnedSummary suspension contract', () => {
  it('keeps the summary mounted only while the real desktop Inspector sidebar suspends it', () => {
    expect(appSource).toContain("window.matchMedia('(min-width: 1024px)')")
    expect(appSource).toContain('const canSuspendPinnedSummaryOnInspectorOpen = useMemo(')
    expect(appSource).toContain('() => shouldSuspendPinnedSummary({')
    expect(appSource).toContain('inspectorOpen: true')
    expect(appSource).toContain('desktopInspectorViewport')
    expect(appSource).toContain('mobileShell')
    expect(appSource).toContain('const pinnedSummarySuspended = workspaceInspectorOpen && canSuspendPinnedSummaryOnInspectorOpen')
    expect(toolbarSource).toContain('!workspaceInspectorOpen\n        || pinnedSummarySuspended')
    expect(toolbarSource).toContain('suspended={pinnedSummarySuspended}')
    expect(toolbarSource).toContain('pinnedSummaryTodos.length > 0')
    expect(toolbarSource).toContain('pinnedSummarySubagentRuns.length > 0')
    expect(toolbarSource).toContain('pinnedSummaryRunningSubagentRuns.length > 0')
    expect(toolbarSource).toContain('titleGitStatus?.isGitRepository')
    expect(summarySource).toContain('suspended?: boolean')
    expect(summarySource).toContain('suspended = false')
    expect(summarySource).toContain('!hasGoalSection')
    expect(summarySource).toContain('&& !hasGitSection\n  ) return null')
  })

  it('hides both toolbar and fixed widget from layout, input, Tab order, and accessibility while suspended', () => {
    expect(summarySource).toContain("className={cn('relative', suspended && 'hidden')}")
    expect(widgetSource).toContain("className={cn('quickforge-pinned-summary-widget fixed z-40', suspended && 'hidden')}")
    expect(allSummarySources.match(/hidden=\{suspended\}/g)).toHaveLength(2)
    expect(allSummarySources.match(/aria-hidden=\{suspended \|\| undefined\}/g)).toHaveLength(2)
    expect(allSummarySources.match(/inert=\{suspended \? true : undefined\}/g)).toHaveLength(2)
    expect(allSummarySources).not.toContain("suspended && 'opacity-0'")
  })

  it('pauses temporary interactions without cancelling an explicit close timer or normalizing mounted state', () => {
    const suspensionEffect = layoutSource.slice(
      layoutSource.indexOf('if (!suspended) return'),
      layoutSource.indexOf("if (typeof window.matchMedia !== 'function')", layoutSource.indexOf('if (!suspended) return')),
    )
    expect(suspensionEffect).toContain('clearFocusFrame()')
    expect(suspensionEffect).toContain('window.cancelAnimationFrame(responsiveCleanupFrameRef.current)')
    expect(suspensionEffect).not.toContain('finishDrag')
    expect(suspensionEffect).toContain('queueMicrotask(() => setBranchMenuOpen(false))')
    expect(suspensionEffect).not.toContain('clearCloseAnimationTimer()')
    expect(suspensionEffect).not.toContain('setDesktopWidgetClosing(')
    expect(suspensionEffect).not.toContain('setDesktopWidgetMounted(')
    expect(suspensionEffect).not.toContain('requestAnimationFrame(')
    expect(suspensionEffect).toContain('queueMicrotask(')
    expect(suspensionEffect).not.toContain('setPosition(')
    expect(suspensionEffect).not.toContain('setCapsuleVisible(')
    expect(suspensionEffect).not.toContain('setExpandedTasksSignature(')
    expect(suspensionEffect).not.toContain('setFinishedSubagentRunsCollapsed(')
    expect(suspensionEffect).not.toContain('onExpandedChange(')
    expect(allSummarySources).not.toContain('normalizePinnedSummaryMountedForSuspension')
    expect(allSummarySources).not.toContain('suspensionCleanupFrameRef')
    const unmountCleanup = layoutSource.slice(
      layoutSource.indexOf('useEffect(() => () => {'),
      layoutSource.indexOf('\n  return {\n    rootRef', layoutSource.indexOf('useEffect(() => () => {')),
    )
    expect(unmountCleanup).toContain('clearCloseAnimationTimer()')
    expect(layoutSource).toContain('if (desktopDraggable || !floatingSummaryVisible || suspended) return')
    expect(layoutSource).toContain("if (!desktopDraggable || suspended) return\n    window.addEventListener('resize', clampCurrentPosition)")
    expect(layoutSource).toContain('if (!desktopDraggable || !desktopWidgetMounted || suspended) return undefined')
    expect(layoutSource).toContain('if (!desktopDraggable || !desktopWidgetMounted || suspended) return')
  })

  it('cancels pending focus work while suspended and never focuses a hidden summary node', () => {
    expect(layoutSource).toContain('const focusFrameRef = useRef<number | null>(null)')
    expect(layoutSource).toContain('window.cancelAnimationFrame(focusFrameRef.current)')
    expect(layoutSource).toContain('if (suspended) return\n      target()?.focus()')
    expect(layoutSource).toContain('scheduleSummaryFocus(() => desktopPanelMinimizeRef.current)')
    expect(layoutSource).toContain('scheduleSummaryFocus(() => capsuleMainRef.current)')
    expect(layoutSource).toContain('scheduleSummaryFocus(() => topTriggerRef.current)')
    expect(allSummarySources).not.toContain('window.requestAnimationFrame(() => desktopPanelMinimizeRef.current?.focus())')
    expect(allSummarySources).not.toContain('window.requestAnimationFrame(() => capsuleMainRef.current?.focus())')
    expect(allSummarySources).not.toContain('window.requestAnimationFrame(() => topTriggerRef.current?.focus())')
  })

  it('marks the PanelRight toggle for compatibility without requiring desktop outside-dismiss exceptions', () => {
    expect(toolbarSource).toContain('data-pinned-summary-inspector-toggle="true"')
    expect(allSummarySources).not.toContain("target?.closest('[data-pinned-summary-inspector-toggle=\"true\"]')")
  })

  it('uses the same future suspension capability for the direct PanelRight open branch and leaves close untouched', () => {
    const panelRightClick = toolbarSource.slice(
      toolbarSource.indexOf('onClick={() => {', toolbarSource.indexOf('data-pinned-summary-inspector-toggle="true"') - 600),
      toolbarSource.indexOf('data-pinned-summary-inspector-toggle="true"'),
    )
    const closeBranch = panelRightClick.slice(
      panelRightClick.indexOf('if (workspaceInspectorOpen) {'),
      panelRightClick.indexOf('} else {'),
    )
    const openBranch = panelRightClick.slice(panelRightClick.indexOf('} else {'))
    expect(closeBranch).toContain('onSetWorkspaceInspectorOpenScopeId(null)')
    expect(closeBranch).not.toContain('setGitToolsExpanded(false)')
    expect(openBranch).toContain('if (shouldClosePinnedSummaryBeforeInspectorOpen(canSuspendPinnedSummaryOnInspectorOpen)) {')
    expect(openBranch).toContain('onSetGitToolsExpanded(false)')
    expect(openBranch.indexOf('onSetGitToolsExpanded(false)')).toBeLessThan(openBranch.indexOf('onSetWorkspaceInspectorOpenScopeId(workspaceInspectorRuntimeScopeId)'))
  })

  it('closes mobile and overlay summaries before Inspector actions but preserves the desktop suspended panel; Commit/Push always closes', () => {
    const subagentCallback = toolbarSource.slice(
      toolbarSource.indexOf('onOpenSubagentRun={(payload) => {'),
      toolbarSource.indexOf('onOpenChanges={() => {'),
    )
    const changesCallback = toolbarSource.slice(
      toolbarSource.indexOf('onOpenChanges={() => {'),
      toolbarSource.indexOf('onOpenCommitPush={() => {'),
    )
    const commitCallback = toolbarSource.slice(
      toolbarSource.indexOf('onOpenCommitPush={() => {'),
      toolbarSource.indexOf('mobileShell={mobileShell}'),
    )
    for (const callback of [subagentCallback, changesCallback]) {
      expect(callback).toContain('if (shouldClosePinnedSummaryBeforeInspectorOpen(canSuspendPinnedSummaryOnInspectorOpen)) {')
      expect(callback).toContain('onSetGitToolsExpanded(false)')
    }
    expect(subagentCallback).toContain('onOpenSubagentRun(payload)')
    expect(changesCallback).toContain('onOpenWorkspaceGitChanges()')
    expect(commitCallback).toContain('onSetGitToolsExpanded(false)')
    expect(commitCallback).toContain('onSetGitCommitDialogOpen(true)')
  })

  it('reuses directional layout safety on suspension exit without opening, minimizing, or focusing', () => {
    const resumeEffect = layoutSource.slice(
      layoutSource.indexOf('const wasSuspended = wasSuspendedRef.current'),
      layoutSource.indexOf('useEffect(() => {', layoutSource.indexOf('const wasSuspended = wasSuspendedRef.current')),
    )
    expect(resumeEffect).toContain('if (!wasSuspended || suspended || !desktopDraggable || !desktopWidgetMounted) return')
    expect(resumeEffect).toContain("const target = desktopMode === 'panel' ? desktopPanelRef.current : capsuleRef.current")
    expect(resumeEffect).toContain("applyResolvedLayout(current, targetSize, desktopMode === 'panel' ? 'panel' : 'capsule')")
    expect(resumeEffect).not.toContain('openDesktopPanel')
    expect(resumeEffect).not.toContain('minimizeDesktopPanel')
    expect(resumeEffect).not.toContain('.focus()')
  })

  it('stops reserving conversation space as soon as the summary is suspended', () => {
    const reserveCondition = layoutSource.slice(
      layoutSource.indexOf('const reservesConversationContent = desktopDraggable'),
      layoutSource.indexOf('useEffect(() => {', layoutSource.indexOf('const reservesConversationContent = desktopDraggable')),
    )
    expect(reserveCondition).toContain("desktopMode === 'panel'")
    expect(reserveCondition).toContain('!suspended')
    expect(reserveCondition).toContain('!desktopWidgetClosing')
    expect(reserveCondition).not.toContain('capsuleVisible')
    const publishEffect = layoutSource.slice(
      layoutSource.indexOf('publishPinnedSummaryLeft(reservesConversationContent'),
      layoutSource.indexOf('useEffect(() => () => {', layoutSource.indexOf('publishPinnedSummaryLeft(reservesConversationContent')),
    )
    expect(publishEffect).toContain('[position, reservesConversationContent]')
  })
})
