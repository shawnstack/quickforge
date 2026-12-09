const ANCHOR_TOP_OFFSET = 12

const ANCHOR_WAIT_TIMEOUT_MS = 1000

export const READING_INTENT_EVENT = 'quickforge:reading-intent'

/**
 * Emit {@link READING_INTENT_EVENT} from a disclosure control so the panel
 * detaches tail-following. Bubbles: scroll-sync listens on the chat panel, so
 * any descendant (decoration-owned or React-rendered) may call this with the
 * toggled control element. Defensive against non-DOM test fakes.
 */
export function emitReadingIntent(target?: { dispatchEvent?: (event: Event) => boolean }): void {
  const dispatchEvent = target?.dispatchEvent
  if (typeof dispatchEvent !== 'function') return
  dispatchEvent(new CustomEvent(READING_INTENT_EVENT, { bubbles: true }))
}

type ScrollSyncOptions = {
  panel: HTMLElement
  setAutoScroll?: (enabled: boolean) => void
  getFollowing?: () => boolean
  canFollowTail?: () => boolean
  onReachTop?: () => void
  onReachBottom?: () => void
}

export function createScrollSync({ panel, setAutoScroll, getFollowing, canFollowTail, onReachTop, onReachBottom }: ScrollSyncOptions) {
  let autoScrollEnabled = true
  let autoScrollFrame: number | undefined
  let lastScrollTop = 0
  let lastTouchY: number | undefined
  let lastUserScrollUpAt = Number.NEGATIVE_INFINITY
  let lastPossibleUserScrollAt = Number.NEGATIVE_INFINITY
  let scrollResizeObserver: ResizeObserver | undefined
  let programmaticScrollDepth = 0

  const userScrollIntentMs = 500
  const releaseFollowDistancePx = 50
  const repinFollowDistancePx = 10

  let boundScrollContainer: HTMLElement | undefined
  const findScrollContainer = () => {
    if (boundScrollContainer?.isConnected === true) return boundScrollContainer
    boundScrollContainer = panel.querySelector<HTMLElement>('.qf-scroll-container') ?? undefined
    return boundScrollContainer
  }

  const distanceFromBottom = (element: HTMLElement) =>
    element.scrollHeight - element.scrollTop - element.clientHeight

  const isNearBottom = (element: HTMLElement) => distanceFromBottom(element) <= 80

  /**
   * Follow state: read from its owner (the surface), never decided here.
   *
   * The local `autoScrollEnabled` is only a fallback for tests that drive this
   * module without a surface attached.
   */
  const isFollowing = () => getFollowing?.() ?? autoScrollEnabled

  /** Bottom-pinning is legal only when the window's right edge is the tail. */
  const canPinToTail = () => canFollowTail?.() ?? true

  const setPanelAutoScroll = (enabled: boolean) => {
    autoScrollEnabled = enabled
    setAutoScroll?.(enabled)
  }

  const recentlyUserScrolled = () => {
    const lastUserScrollAt = Math.max(lastUserScrollUpAt, lastPossibleUserScrollAt)
    return window.performance.now() - lastUserScrollAt <= userScrollIntentMs
  }

  const disableAutoScroll = () => {
    if (autoScrollFrame !== undefined) {
      window.cancelAnimationFrame(autoScrollFrame)
      autoScrollFrame = undefined
    }
    autoScrollEnabled = false
    setPanelAutoScroll(false)
  }

  const markUserScrollUp = () => {
    lastUserScrollUpAt = window.performance.now()
    const scrollContainer = findScrollContainer()
    if (
      !scrollContainer ||
      anchorMessage !== undefined ||
      distanceFromBottom(scrollContainer) > releaseFollowDistancePx
    ) {
      disableAutoScroll()
    }
  }

  const markPossibleUserScroll = () => {
    lastPossibleUserScrollAt = window.performance.now()
  }

  const scrollToBottom = () => {
    const scrollContainer = findScrollContainer()
    if (!scrollContainer || !isFollowing()) return
    if (!canPinToTail()) return
    const currentTop = scrollContainer.scrollTop
    const maxScroll = scrollContainer.scrollHeight - scrollContainer.clientHeight
    if (Math.abs(currentTop - maxScroll) <= 1) {
      lastScrollTop = currentTop
      return
    }
    scrollContainer.scrollTop = scrollContainer.scrollHeight
    lastScrollTop = scrollContainer.scrollTop
  }

  const scheduleScrollToBottom = () => {
    if (autoScrollFrame !== undefined) return
    autoScrollFrame = window.requestAnimationFrame(() => {
      autoScrollFrame = undefined
      scrollToBottom()
      window.requestAnimationFrame(scrollToBottom)
    })
  }

  const enableAutoScroll = () => {
    autoScrollEnabled = true
    setPanelAutoScroll(true)
    scheduleScrollToBottom()
  }

  let anchorSpacer: HTMLDivElement | undefined
  let anchorSpacerHeight = 0
  let anchorMessage: HTMLElement | undefined
  let cancelPendingAnchor: (() => void) | undefined

  const removeAnchorSpacer = () => {
    anchorSpacer?.remove()
    anchorSpacer = undefined
    anchorSpacerHeight = 0
  }

  /** Leave the anchor-active state; optionally resume plain tail-following. */
  const exitAnchor = (followTail: boolean) => {
    removeAnchorSpacer()
    anchorMessage = undefined
    if (followTail && autoScrollEnabled) scheduleScrollToBottom()
  }

  /**
   * Re-anchor against the live geometry of the anchored message. Runs on
   * ResizeObserver updates while the anchor is active (spacer lifetime);
   * rect reads happen only here, never outside it.
   */
  const refreshAnchor = (scrollContainer: HTMLElement) => {
    if (!anchorMessage) return
    if (!anchorMessage.isConnected) {
      exitAnchor(true)
      return
    }
    const containerTop = scrollContainer.getBoundingClientRect().top
    const messageTop = anchorMessage.getBoundingClientRect().top
    const messageTopDoc = messageTop - containerTop + scrollContainer.scrollTop
    const anchorTarget = Math.max(0, messageTopDoc - ANCHOR_TOP_OFFSET)
    const contentHeight = scrollContainer.scrollHeight - anchorSpacerHeight
    const nextSpacerHeight = Math.max(0, anchorTarget + scrollContainer.clientHeight - contentHeight)
    if (nextSpacerHeight === 0) {
      exitAnchor(true)
      return
    }
    if (!anchorSpacer || !anchorSpacer.isConnected) {
      if (anchorSpacer) removeAnchorSpacer()
      const spacer = document.createElement('div')
      spacer.style.height = `${nextSpacerHeight}px`
      spacer.setAttribute('data-quickforge-anchor-spacer', '')
      spacer.setAttribute('aria-hidden', 'true')
      const contentColumn = scrollContainer.querySelector<HTMLElement>('.max-w-3xl')
      ;(contentColumn ?? scrollContainer).appendChild(spacer)
      anchorSpacer = spacer
      anchorSpacerHeight = nextSpacerHeight
    } else if (Math.abs(nextSpacerHeight - anchorSpacerHeight) >= 0.5) {
      anchorSpacerHeight = nextSpacerHeight
      anchorSpacer.style.height = `${nextSpacerHeight}px`
    }
    if (autoScrollEnabled && Math.abs(scrollContainer.scrollTop - anchorTarget) > 0.5) {
      scrollContainer.scrollTop = anchorTarget
      lastScrollTop = scrollContainer.scrollTop
    }
  }

  /**
   * Send-path variant of `enable()` (opt-in): wait for the optimistic user
   * message to appear in the DOM (per-frame poll, bounded by a timeout),
   * then anchor it just below the top of the scroll viewport (fixed
   * `ANCHOR_TOP_OFFSET` gap) and keep following the tail (see the spacer
   * notes above). Falls back to plain bottom-following when the message
   * never shows up or the scroll container cannot be found.
   */
  const enableWithAnchor = () => {
    cancelPendingAnchor?.()
    cancelPendingAnchor = undefined
    exitAnchor(false)
    const scrollContainer = findScrollContainer()
    if (!scrollContainer) {
      enableAutoScroll()
      return
    }
    const previousMessages = scrollContainer.querySelectorAll<HTMLElement>('.qf-user-message')
    const previousLast = previousMessages[previousMessages.length - 1]
    const startedAt = window.performance.now()
    let frame: number | undefined
    const stopWaiting = () => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame)
        frame = undefined
      }
      if (cancelPendingAnchor === stopWaiting) cancelPendingAnchor = undefined
    }
    cancelPendingAnchor = stopWaiting
    const poll = () => {
      frame = undefined
      if (cancelPendingAnchor !== stopWaiting) return
      if (window.performance.now() - startedAt >= ANCHOR_WAIT_TIMEOUT_MS) {
        stopWaiting()
        enableAutoScroll()
        return
      }
      const container = findScrollContainer()
      if (!container) {
        stopWaiting()
        enableAutoScroll()
        return
      }
      const messages = container.querySelectorAll<HTMLElement>('.qf-user-message')
      const last = messages[messages.length - 1]
      if (last && last !== previousLast) {
        stopWaiting()
        anchorMessage = last
        refreshAnchor(container)
        enableAutoScroll()
        return
      }
      frame = window.requestAnimationFrame(poll)
    }
    frame = window.requestAnimationFrame(poll)
  }

  // --- Event handlers ---

  const handleScroll = () => {
    const scrollContainer = findScrollContainer()
    if (!scrollContainer) return
    const currentScrollTop = scrollContainer.scrollTop
    const scrollingUp = currentScrollTop < lastScrollTop - 1
    if (programmaticScrollDepth > 0) {
      lastScrollTop = currentScrollTop
      return
    }
    const distance = distanceFromBottom(scrollContainer)
    const userInitiatedScrollUp = scrollingUp && recentlyUserScrolled()
    if (scrollingUp && isFollowing() && !userInitiatedScrollUp && !isNearBottom(scrollContainer)) {
      lastScrollTop = currentScrollTop
      if (canPinToTail()) scheduleScrollToBottom()
      return
    }
    if (distance < repinFollowDistancePx) {
      if (canPinToTail() && !isFollowing()) {
        setPanelAutoScroll(true)
        scheduleScrollToBottom()
      }
      if (programmaticScrollDepth === 0) onReachBottom?.()
    } else if (
      userInitiatedScrollUp &&
      (anchorMessage !== undefined || distance > releaseFollowDistancePx)
    ) {
      disableAutoScroll()
      if (currentScrollTop <= 0 && lastScrollTop > 0) onReachTop?.()
    } else if (currentScrollTop > lastScrollTop + 1 && recentlyUserScrolled() && isNearBottom(scrollContainer)) {
      if (canPinToTail() && !isFollowing()) {
        setPanelAutoScroll(true)
      }
    }
    lastScrollTop = currentScrollTop
  }

  const handleWheel = (event: WheelEvent) => {
    markPossibleUserScroll()
    if (event.deltaY < 0) {
      markUserScrollUp()
      if ((findScrollContainer()?.scrollTop ?? 1) <= 0 && programmaticScrollDepth === 0) onReachTop?.()
      return
    }
    const container = findScrollContainer()
    if (
      container
      && container.scrollTop + container.clientHeight >= container.scrollHeight - 1
      && programmaticScrollDepth === 0
    ) {
      onReachBottom?.()
    }
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (event.target === event.currentTarget) markPossibleUserScroll()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    markPossibleUserScroll()
    if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') markUserScrollUp()
  }

  const handleTouchStart = (event: TouchEvent) => {
    lastTouchY = event.touches[0]?.clientY
  }

  const handleTouchMove = (event: TouchEvent) => {
    const currentTouchY = event.touches[0]?.clientY
    if (currentTouchY === undefined || lastTouchY === undefined) return
    markPossibleUserScroll()
    if (currentTouchY > lastTouchY + 1) markUserScrollUp()
    lastTouchY = currentTouchY
  }

  const handleReadingIntent = () => {
    disableAutoScroll()
  }

  // --- Public API ---

  const beginProgrammaticScroll = () => {
    programmaticScrollDepth += 1
    disableAutoScroll()
    return () => {
      programmaticScrollDepth = Math.max(0, programmaticScrollDepth - 1)
      const scrollContainer = findScrollContainer()
      if (scrollContainer) lastScrollTop = scrollContainer.scrollTop
    }
  }

  const setup = () => {
    const scrollContainer = findScrollContainer()
    if (!scrollContainer || scrollResizeObserver) return
    lastScrollTop = scrollContainer.scrollTop
    scrollContainer.addEventListener('scroll', handleScroll, { passive: true })
    scrollContainer.addEventListener('wheel', handleWheel, { passive: true })
    scrollContainer.addEventListener('pointerdown', handlePointerDown, { passive: true })
    scrollContainer.addEventListener('keydown', handleKeyDown)
    scrollContainer.addEventListener('touchstart', handleTouchStart, { passive: true })
    scrollContainer.addEventListener('touchmove', handleTouchMove, { passive: true })
    panel.addEventListener(READING_INTENT_EVENT, handleReadingIntent)
    scrollResizeObserver = new ResizeObserver(() => {
      if (anchorMessage) {
        const observed = findScrollContainer()
        if (observed) refreshAnchor(observed)
      }
      if (autoScrollEnabled) scheduleScrollToBottom()
    })
    scrollResizeObserver.observe(scrollContainer)
    const contentContainer = scrollContainer.querySelector<HTMLElement>('.max-w-3xl')
    if (contentContainer) scrollResizeObserver.observe(contentContainer)
    const composerDock = panel.querySelector<HTMLElement>('.quickforge-composer-dock')
    if (composerDock) scrollResizeObserver.observe(composerDock)
    enableAutoScroll()
  }

  const cleanup = () => {
    cancelPendingAnchor?.()
    cancelPendingAnchor = undefined
    removeAnchorSpacer()
    anchorMessage = undefined
    const scrollContainer = findScrollContainer()
    scrollContainer?.removeEventListener('scroll', handleScroll)
    scrollContainer?.removeEventListener('wheel', handleWheel)
    scrollContainer?.removeEventListener('pointerdown', handlePointerDown)
    scrollContainer?.removeEventListener('keydown', handleKeyDown)
    scrollContainer?.removeEventListener('touchstart', handleTouchStart)
    scrollContainer?.removeEventListener('touchmove', handleTouchMove)
    panel.removeEventListener(READING_INTENT_EVENT, handleReadingIntent)
    scrollResizeObserver?.disconnect()
    scrollResizeObserver = undefined
    if (autoScrollFrame !== undefined) {
      window.cancelAnimationFrame(autoScrollFrame)
      autoScrollFrame = undefined
    }
  }

  return {
    get isEnabled() { return isFollowing() },
    beginProgrammaticScroll,
    enable: enableAutoScroll,
    enableWithAnchor,
    disable: disableAutoScroll,
    scheduleScrollToBottom,
    setup,
    cleanup,
  }
}
