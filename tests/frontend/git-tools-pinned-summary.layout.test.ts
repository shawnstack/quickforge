import { describe, expect, it } from 'vitest'

import {
  allSummarySources,
  appSource,
  conversationHeaderSource,
  desktopWidgetBlock,
  dragSource,
  layoutSource,
  sectionsSource,
  summarySource,
  toolbarSource,
} from './helpers/git-tools-pinned-summary-test-helpers'

describe('GitToolsPinnedSummary layout and drag contract', () => {
  it('keeps mobile and mobileShell as List plus fixed panel with no desktop minimize/capsule branch', () => {
    const mobile = summarySource.slice(summarySource.indexOf('{!desktopDraggable && expanded ? ('), summarySource.indexOf('{desktopFloatingWidget}'))
    expect(mobile).toContain('fixed inset-x-2 top-14')
    expect(mobile).toContain("mobileShell && 'md:fixed md:inset-x-2 md:right-auto md:top-14")
    expect(mobile).toContain("aria-label={t('pinnedSummaryClose')}")
    expect(mobile).not.toContain('pinnedSummaryMinimize')
    expect(mobile).not.toContain('quickforge-pinned-summary-capsule')
    expect(sectionsSource.match(/top-\[9\.25rem\]/g)).toHaveLength(3)
    expect(sectionsSource.match(/max-h-\[calc\(100dvh-9\.75rem\)\]/g)).toHaveLength(2)
    expect(allSummarySources).not.toContain('touch-none')
    expect(allSummarySources).not.toContain('touchAction')
  })

  it('opens the branch menu beside the desktop floating panel instead of inside its content flow', () => {
    const widget = desktopWidgetBlock()
    const sections = sectionsSource
    expect(widget).toContain('{branchMenuOpen && desktopDraggable && branchMenuPlacement && projectId ? (')
    expect(widget).toContain("branchMenuPlacement.side === 'left' ? 'right-full mr-1 origin-top-right' : 'left-full ml-1 origin-top-left'")
    expect(widget).toContain('style={{ top: branchMenuPlacement.top, maxHeight: branchMenuPlacement.maxHeight }}')
    expect(sections).toContain('{!desktopDraggable && branchMenuOpen ? (')
    expect(sections).toContain('top-[9.25rem]')
    expect(sections).not.toContain('md:top-full')
    expect(allSummarySources).not.toContain('md:top-full')
    expect(allSummarySources).not.toContain('md:w-full md:overflow-y-auto')
    expect(layoutSource).toContain('const rowRect = row.getBoundingClientRect()')
    expect(layoutSource).toContain('const widgetRect = widget.getBoundingClientRect()')
    expect(layoutSource).toContain('Math.round(rowRect.top - widgetRect.top)')
    expect(layoutSource).toContain('PINNED_BRANCH_MENU_WIDTH')
    expect(layoutSource).toContain('PINNED_BRANCH_MENU_MAX_HEIGHT')
    expect(layoutSource).toContain('useEffect(() => {\n    queueMicrotask(() => setBranchMenuOpen(false))\n  }, [desktopDraggable])')
  })

  it('tracks the active pointer on window until move/up/cancel and captures only after a real drag', () => {
    expect(layoutSource).toContain('hasPinnedSummaryDragThreshold(drag.start, currentPointer)')
    expect(layoutSource).toContain('pointerTarget: event.currentTarget')
    expect(layoutSource).toContain('drag.captureTarget = drag.pointerTarget')
    expect(layoutSource).toContain('drag.pointerTarget.setPointerCapture(event.pointerId)')
    expect(layoutSource.indexOf('drag.captureTarget = drag.pointerTarget')).toBeGreaterThan(layoutSource.indexOf('hasPinnedSummaryDragThreshold(drag.start, currentPointer)'))
    expect(layoutSource).toContain("window.addEventListener('pointermove', handlePointerMove)")
    expect(layoutSource).toContain("window.addEventListener('pointerup', handlePointerEnd)")
    expect(layoutSource).toContain("window.addEventListener('pointercancel', handlePointerEnd)")
    expect(layoutSource).toContain("window.removeEventListener('pointermove', handlePointerMove)")
    expect(layoutSource).toContain("window.removeEventListener('pointerup', handlePointerEnd)")
    expect(layoutSource).toContain("window.removeEventListener('pointercancel', handlePointerEnd)")
    expect(layoutSource).toContain('dragTrackingCleanupRef.current?.()')
    expect(layoutSource).toContain('suppressClickRef.current = true')
    expect(allSummarySources).toContain('if (suppressClickRef.current) return')
    expect(layoutSource).toContain("document.body.style.userSelect = 'none'")
    expect(layoutSource).toContain('window.requestAnimationFrame(() => {')
    expect(layoutSource).toContain("window.addEventListener('resize', clampCurrentPosition)")
    expect(layoutSource).toContain('drag.captureTarget.releasePointerCapture(drag.pointerId)')
    expect(allSummarySources).not.toContain('captureTarget: event.currentTarget')
    expect(dragSource).toContain('Math.hypot(currentX - startX, currentY - startY) >= safeThreshold')
  })

  it('clears desktop-only widget state on mobile downgrade without closing an expanded mobile panel', () => {
    const responsiveEffect = layoutSource.slice(
      layoutSource.indexOf('const previousExpanded = previousExpandedRef.current'),
      layoutSource.indexOf('useLayoutEffect(() =>', layoutSource.indexOf('const previousExpanded = previousExpandedRef.current')),
    )
    expect(responsiveEffect).toContain('if (!desktopDraggable)')
    expect(responsiveEffect).toContain('setPosition(undefined)')
    expect(responsiveEffect).toContain('setCapsuleVisible(false)')
    expect(responsiveEffect).toContain('setDesktopWidgetMounted(false)')
    expect(responsiveEffect).toContain('setDesktopWidgetClosing(false)')
    expect(responsiveEffect).not.toContain('onExpandedChange(false)')
  })

  it('clamps shape changes against transform-independent target layout dimensions', () => {
    expect(layoutSource).toContain('const width = element.offsetWidth')
    expect(layoutSource).toContain('const height = element.offsetHeight')
    expect(layoutSource).toContain('if (width > 0 && height > 0) return { width, height }')
    expect(layoutSource).toContain('width: width || rect.width')
    expect(layoutSource).toContain('height: height || rect.height')
    expect(layoutSource).toContain("const target = desktopMode === 'panel' ? desktopPanelRef.current : capsuleRef.current")
    expect(layoutSource.match(/const targetSize = getPinnedSummaryLayoutSize\(target \?\? widget\)/g)).toHaveLength(3)
    expect(layoutSource).toContain('const capsuleSize = getPinnedSummaryLayoutSize(capsule)')
    expect(layoutSource).toContain('const panelSize = getPinnedSummaryLayoutSize(panel)')
    expect(allSummarySources).not.toContain('(target ?? widget).getBoundingClientRect()')
    expect(layoutSource).toContain('const fallbackRect = rootRef.current?.getBoundingClientRect() ?? widgetRect')
    expect(layoutSource).toContain('fallbackRect,')
    expect(layoutSource).toContain('resolvePinnedSummaryInitialPosition({')
    expect(layoutSource).toContain('resolvePinnedSummaryLayout(')
    expect(layoutSource).toContain("if (mode === 'panel') setPanelMaxHeight(layout.panelMaxHeight)")
    expect(layoutSource).toContain('targetSize,')
  })

  it('anchors only the first desktop position below the conversation header and preserves toolbar-root then widget fallback order', () => {
    expect(appSource).toContain('const conversationHeaderRef = useRef<HTMLElement | null>(null)')
    expect(conversationHeaderSource).toContain('<header ref={headerRef}')
    expect(toolbarSource).toContain('initialAnchorRef={conversationHeaderRef}')
    expect(summarySource).toContain('initialAnchorRef: RefObject<HTMLElement | null>')

    const initialPositionBranch = layoutSource.slice(
      layoutSource.indexOf('if (!positionRef.current) {'),
      layoutSource.indexOf('clampCurrentPosition()', layoutSource.indexOf('if (!positionRef.current) {')),
    )
    expect(initialPositionBranch).toContain('resolvePinnedSummaryInitialPosition({')
    expect(initialPositionBranch).toContain('anchorRect: initialAnchorRef.current?.getBoundingClientRect()')
    expect(initialPositionBranch).toContain('const fallbackRect = rootRef.current?.getBoundingClientRect() ?? widgetRect')
    expect(initialPositionBranch).toContain('fallbackRect,')
    expect(initialPositionBranch).toContain('applyResolvedLayout(initialPosition, targetSize')
    expect(layoutSource.match(/initialAnchorRef\.current\?\.getBoundingClientRect\(\)/g)).toHaveLength(1)
    expect(allSummarySources).not.toContain('querySelector')
    expect(dragSource).toContain('export const PINNED_SUMMARY_INITIAL_GAP = 10')
    expect(dragSource).toContain('export const PINNED_SUMMARY_INITIAL_RIGHT_INSET = 12')
    expect(dragSource).toContain('x: finiteOr(anchorRect.right, fallbackRect.right) - Math.max(0, finiteOr(targetSize.width, 0)) - PINNED_SUMMARY_INITIAL_RIGHT_INSET')
    expect(dragSource).toContain('y: Math.ceil(finiteOr(anchorRect.bottom, fallbackRect.y)) + PINNED_SUMMARY_INITIAL_GAP')
    expect(dragSource).not.toMatch(/\b(?:28|32|56)\b/)
    expect(allSummarySources).not.toContain('localStorage')
  })

  it('never re-reads the conversation header for drag, shape changes, resize, or Inspector resume', () => {
    const initialBranchStart = layoutSource.indexOf('if (!positionRef.current) {')
    const initialBranchEnd = layoutSource.indexOf('clampCurrentPosition()', initialBranchStart)
    const withoutInitialBranch = `${layoutSource.slice(0, initialBranchStart)}${layoutSource.slice(initialBranchEnd)}`
    expect(withoutInitialBranch).not.toContain('initialAnchorRef.current')

    const resumeEffect = layoutSource.slice(
      layoutSource.indexOf('const wasSuspended = wasSuspendedRef.current'),
      layoutSource.indexOf('useEffect(() => {', layoutSource.indexOf('const wasSuspended = wasSuspendedRef.current')),
    )
    expect(resumeEffect).toContain('const current = positionRef.current ??')
    expect(resumeEffect).toContain('applyResolvedLayout(current, targetSize')
    expect(resumeEffect).not.toContain('initialAnchorRef')
    expect(resumeEffect).not.toContain('resolvePinnedSummaryInitialPosition')
  })
})
