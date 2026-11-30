import { t } from '@/lib/i18n'

/**
 * "Back to bottom" floating button for the chat panel.
 *
 * Sits centered above the composer while the user has scrolled well away from
 * the tail of the conversation.  Visibility uses a hysteresis band (show far,
 * hide near) so the button never flickers around a single threshold, mirroring
 * how scroll-sync treats "near bottom".  Assistant messages that arrive while
 * the button is visible accumulate into an unread badge that clears on return.
 *
 * The button's promise is "back to the NEWEST message", not "to the bottom of
 * what happens to be mounted".  In a long conversation only a window of turns
 * is rendered; after paging up, the newer turns below the reader are evicted,
 * so the scroll container's bottom edge is the end of that window, not the end
 * of the conversation.  `canFollowTail` tells the two apart: while it is false
 * a click goes through `returnToTail` (the surface re-slices to the tail
 * window) instead of scrolling to `scrollHeight`, which used to park the
 * viewport on the end of the rendered rows.
 */

type ScrollToBottomButtonOptions = {
  panel: HTMLElement
  /**
   * Whether the rendered window's right edge reaches the conversation tail.
   *
   * When false, newer turns are unmounted below the viewport and the
   * container's `scrollHeight` is not "the bottom" — neither for the jump
   * target nor for the distance the visibility band is measured against.
   * Optional so that hosts without a windowed surface keep the plain
   * container-scroll behaviour.
   */
  canFollowTail?: () => boolean
  /**
   * Explicit "go back to the newest message": the host asks the surface to
   * return to the tail window.  Only used while `canFollowTail` is false.
   */
  returnToTail: () => void
  /**
   * Fired when a jump finishes without user interruption so the host can
   * re-enable tail-following (auto-scroll).
   */
  onJumpSettled: () => void
}

const SHOW_DISTANCE_PX = 280
const HIDE_DISTANCE_PX = 120
const JUMP_SETTLE_MS = 900

const BOTTOM_ARROW_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/></svg>'

export function createScrollToBottomButton({
  panel,
  canFollowTail,
  returnToTail,
  onJumpSettled,
}: ScrollToBottomButtonOptions) {
  let button: HTMLButtonElement | null = null
  let badge: HTMLElement | null = null
  let scrollContainer: HTMLElement | null = null
  let resizeObserver: ResizeObserver | null = null
  let observedContainer: HTMLElement | null = null
  let observedContent: HTMLElement | null = null
  let measuredDistance: number | null = null
  let visible = false
  let unread = 0

  const findScrollContainer = () =>
    panel.querySelector<HTMLElement>('.qf-chat-panel .qf-scroll-container')

  /** True while the scroll container's bottom edge IS the end of the conversation. */
  const coversTail = () => canFollowTail?.() ?? true

  const stopObserving = () => {
    resizeObserver?.disconnect()
    resizeObserver = null
    observedContainer = null
    observedContent = null
  }

  const readDistance = () => {
    if (!scrollContainer) {
      measuredDistance = null
      return
    }
    measuredDistance = scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight
  }

  /**
   * Distance to the newest message as the button needs to know it, or `null`
   * when nothing has been measured yet.
   *
   * While the window does not cover the tail the container's own distance is
   * meaningless (it stops at the end of the rendered rows), so it is replaced
   * by a value beyond the show threshold: the newest message is always further
   * away than that.
   */
  const distanceToTail = (): number | null => {
    if (measuredDistance === null) return null
    return coversTail() ? measuredDistance : Infinity
  }

  const applyVisibility = () => {
    const distance = distanceToTail()
    if (distance === null) return
    setVisible(visible ? distance > HIDE_DISTANCE_PX : distance > SHOW_DISTANCE_PX)
  }

  const handleScroll = () => {
    readDistance()
    applyVisibility()
  }

  const renderBadge = () => {
    if (!button || !badge) return
    badge.textContent = String(unread)
    badge.classList.toggle('quickforge-scroll-bottom-badge-empty', unread === 0)
    const label = unread > 0
      ? t('scrollToBottomUnreadLabel', { count: unread })
      : t('scrollToBottomLabel')
    button.setAttribute('aria-label', label)
    button.title = label
  }

  const setVisible = (next: boolean) => {
    if (visible === next) return
    visible = next
    button?.classList.toggle('is-visible', next)
    if (!next && unread > 0) {
      unread = 0
      renderBadge()
    }
  }

  const jumpToBottom = () => {
    const container = scrollContainer
    if (!container) return
    unread = 0
    renderBadge()
    // A paged-back window has unmounted turns below: scrolling to the
    // container's bottom edge would land on the end of the rendered rows, not
    // on the newest message. Re-slice to the tail window instead; the surface
    // re-arms tail-following and pins the viewport in the commit that mounts it.
    if (!coversTail()) {
      setVisible(false)
      returnToTail()
      return
    }
    setVisible(false)
    const target = container.scrollHeight - container.clientHeight
    const reducedMotion =
      typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (Math.abs(container.scrollTop - target) <= 1 || reducedMotion) {
      container.scrollTop = target
      onJumpSettled()
      return
    }
    // Native smooth scroll, with a wheel-up listener so an interrupting user
    // cancels the resume of tail-following instead of being dragged back down.
    let settled = false
    let interrupted = false
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) interrupted = true
    }
    const settle = () => {
      if (settled) return
      settled = true
      container.removeEventListener('scrollend', settle)
      container.removeEventListener('wheel', onWheel)
      window.clearTimeout(timeoutId)
      if (!interrupted) onJumpSettled()
    }
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('scrollend', settle, { once: true })
    const timeoutId = window.setTimeout(settle, JUMP_SETTLE_MS)
    container.scrollTo({ top: target, behavior: 'smooth' })
  }

  const createButton = () => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'quickforge-scroll-bottom-button'
    element.innerHTML = BOTTOM_ARROW_SVG
    badge = document.createElement('span')
    badge.className = 'quickforge-scroll-bottom-badge quickforge-scroll-bottom-badge-empty'
    badge.setAttribute('aria-hidden', 'true')
    element.append(badge)
    element.addEventListener('click', jumpToBottom)
    button = element
    renderBadge()
    return element
  }

  /**
   * Content and viewport growth are the only reasons visibility changes without
   * a scroll event. Watching them through ResizeObserver keeps the per-pass
   * `setup()` free of `scrollHeight` reads: by the time a decoration pass runs,
   * layout has already been invalidated by the DOM writes above it, so measuring
   * there would force a synchronous layout on every streaming frame.
   */
  const observeGeometry = () => {
    if (!scrollContainer) return
    // Test doubles do not implement the full Element surface.
    const content = typeof scrollContainer.querySelector === 'function'
      ? scrollContainer.querySelector<HTMLElement>('.max-w-3xl')
      : null
    if (
      resizeObserver
      && observedContainer === scrollContainer
      && observedContent === content
      && content?.isConnected !== false
    ) {
      return
    }
    stopObserving()
    if (
      typeof ResizeObserver !== 'function'
      || typeof scrollContainer.getBoundingClientRect !== 'function'
    ) {
      return
    }
    const observer = new ResizeObserver(handleScroll)
    try {
      observer.observe(scrollContainer)
      if (content) observer.observe(content)
    } catch {
      observer.disconnect()
      return
    }
    resizeObserver = observer
    observedContainer = scrollContainer
    observedContent = content
  }

  /**
   * Idempotent and self-healing: safe to call on every decoration pass.  Binds
   * the (persistent) scroll container once, and re-anchors the button when the
   * composer dock is rebuilt or removed (read-only sessions drop the dock).
   */
  const setup = () => {
    const container = findScrollContainer()
    if (container !== scrollContainer) {
      scrollContainer?.removeEventListener('scroll', handleScroll)
      scrollContainer = container
      scrollContainer?.addEventListener('scroll', handleScroll, { passive: true })
      measuredDistance = null
    }
    const shell = panel.querySelector<HTMLElement>('.quickforge-composer-shell')
    if (!shell) {
      button?.remove()
      button = null
      badge = null
      stopObserving()
      return
    }
    if (!button) {
      button = createButton()
      // A read-only session drops the dock (and the button) without resetting
      // `visible`; replay the state onto the fresh node on rebuild.
      button.classList.toggle('is-visible', visible)
    }
    if (button.parentElement !== shell) shell.append(button)
    const previousObserver = resizeObserver
    observeGeometry()
    // First bind / geometry re-bind need one fresh measurement; steady-state
    // passes reuse the last scroll or ResizeObserver reading.
    if (!resizeObserver || resizeObserver !== previousObserver || measuredDistance === null) handleScroll()
    else applyVisibility()
  }

  const notifyNewAssistantMessage = () => {
    if (!visible) return
    unread += 1
    renderBadge()
  }

  const cleanup = () => {
    stopObserving()
    scrollContainer?.removeEventListener('scroll', handleScroll)
    scrollContainer = null
    measuredDistance = null
    button?.remove()
    button = null
    badge = null
    visible = false
    unread = 0
  }

  return {
    setup,
    cleanup,
    notifyNewAssistantMessage,
  }
}
