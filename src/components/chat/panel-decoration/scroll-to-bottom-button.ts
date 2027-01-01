import { t } from '@/lib/i18n'
import type { DockLiveStatus } from './dock-live-status'

type ScrollToBottomButtonOptions = {
  panel: HTMLElement
  canFollowTail?: () => boolean
  returnToTail: () => void
  onJumpSettled: () => void
  getLiveStatus?: () => DockLiveStatus
}

const SHOW_DISTANCE_PX = 280
const HIDE_DISTANCE_PX = 120
const JUMP_SETTLE_MS = 900
const IDLE_LIVE_STATUS: DockLiveStatus = { kind: 'idle', label: '' }

const BOTTOM_ARROW_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/></svg>'

export function createScrollToBottomButton({
  panel,
  canFollowTail,
  returnToTail,
  onJumpSettled,
  getLiveStatus,
}: ScrollToBottomButtonOptions) {
  let button: HTMLButtonElement | null = null
  let badge: HTMLElement | null = null
  let liveText: HTMLElement | null = null
  let liveCount: HTMLElement | null = null
  let liveDivider: HTMLElement | null = null
  let liveAction: HTMLElement | null = null
  let scrollContainer: HTMLElement | null = null
  let cachedShell: HTMLElement | null = null
  let resizeObserver: ResizeObserver | null = null
  let observedContainer: HTMLElement | null = null
  let observedContent: HTMLElement | null = null
  let measuredDistance: number | null = null
  let cancelPendingJump: (() => void) | null = null
  let visible = false
  let unread = 0
  let activeStatus: DockLiveStatus = IDLE_LIVE_STATUS
  let lastStatusSignature = ''

  const findScrollContainer = () => {
    if (scrollContainer && typeof scrollContainer.isConnected === 'boolean' && scrollContainer.isConnected) {
      return scrollContainer
    }
    return panel.querySelector<HTMLElement>('.qf-chat-panel .qf-scroll-container')
  }

  const findComposerShell = () => {
    if (cachedShell && typeof cachedShell.isConnected === 'boolean' && cachedShell.isConnected) {
      return cachedShell
    }
    cachedShell = panel.querySelector<HTMLElement>('.quickforge-composer-shell')
    return cachedShell
  }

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

  const syncAccessibleLabel = () => {
    if (!button) return
    const label = activeStatus.kind !== 'idle' && activeStatus.label
      ? [activeStatus.label, activeStatus.actionLabel].filter(Boolean).join(' · ')
      : unread > 0
        ? t('scrollToBottomUnreadLabel', { count: unread })
        : t('scrollToBottomLabel')
    button.setAttribute('aria-label', label)
    button.title = label
  }

  const renderBadge = () => {
    if (!button || !badge) return
    badge.textContent = String(unread)
    badge.classList.toggle('quickforge-scroll-bottom-badge-empty', unread === 0)
    syncAccessibleLabel()
  }

  const syncLiveStatus = () => {
    if (!button) return
    const next = getLiveStatus ? getLiveStatus() : IDLE_LIVE_STATUS
    const signature = `${next.kind}|${next.label}|${next.actionLabel ?? ''}|${next.todoCount ?? ''}|${next.shimmer ? '1' : '0'}`
    if (signature === lastStatusSignature) return
    lastStatusSignature = signature
    activeStatus = next
    button.setAttribute('data-dock-mode', next.kind)
    if (liveText) {
      liveText.textContent = next.label
      liveText.setAttribute('data-shimmer', next.shimmer ? 'true' : 'false')
    }
    if (liveCount) {
      liveCount.textContent = next.todoCount ?? ''
      liveCount.classList.toggle('is-empty', !next.todoCount)
    }
    if (liveAction) {
      liveAction.textContent = next.actionLabel ?? ''
      liveAction.classList.toggle('is-empty', !next.actionLabel)
    }
    if (liveDivider) {
      liveDivider.classList.toggle('is-empty', !next.actionLabel)
    }
    syncAccessibleLabel()
  }

  const setVisible = (next: boolean) => {
    if (visible === next) return
    visible = next
    button?.classList.toggle('is-visible', next)
    if (next) syncLiveStatus()
    if (!next && unread > 0) {
      unread = 0
      renderBadge()
    }
  }

  const jumpToBottom = () => {
    const container = scrollContainer
    if (!container) return
    cancelPendingJump?.()
    cancelPendingJump = null
    unread = 0
    renderBadge()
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
    let settled = false
    let interrupted = false
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) interrupted = true
    }
    const onTouchMove = () => { interrupted = true }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') interrupted = true
    }
    const disposeJump = () => {
      container.removeEventListener('scrollend', settle)
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('keydown', onKeyDown)
      window.clearTimeout(timeoutId)
      if (cancelPendingJump === cancelJump) cancelPendingJump = null
    }
    const cancelJump = () => {
      if (settled) return
      settled = true
      disposeJump()
    }
    const settle = () => {
      if (settled) return
      settled = true
      disposeJump()
      if (!interrupted) onJumpSettled()
    }
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: true })
    container.addEventListener('keydown', onKeyDown)
    container.addEventListener('scrollend', settle, { once: true })
    const timeoutId = window.setTimeout(settle, JUMP_SETTLE_MS)
    cancelPendingJump = cancelJump
    container.scrollTo({ top: target, behavior: 'smooth' })
  }

  const createButton = () => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'quickforge-scroll-bottom-button'
    element.setAttribute('data-dock-mode', 'idle')

    badge = document.createElement('span')
    badge.className = 'quickforge-scroll-bottom-badge quickforge-scroll-bottom-badge-empty'
    badge.setAttribute('aria-hidden', 'true')
    element.append(badge)

    const liveWrap = document.createElement('span')
    liveWrap.className = 'quickforge-scroll-bottom-live'
    liveWrap.setAttribute('aria-hidden', 'true')

    const liveDot = document.createElement('span')
    liveDot.className = 'quickforge-scroll-bottom-live-dot'
    liveWrap.append(liveDot)

    liveText = document.createElement('span')
    liveText.className = 'quickforge-scroll-bottom-live-text'
    liveWrap.append(liveText)

    liveCount = document.createElement('span')
    liveCount.className = 'quickforge-scroll-bottom-live-count is-empty'
    liveWrap.append(liveCount)

    liveDivider = document.createElement('span')
    liveDivider.className = 'quickforge-scroll-bottom-live-divider is-empty'
    liveWrap.append(liveDivider)

    liveAction = document.createElement('span')
    liveAction.className = 'quickforge-scroll-bottom-live-action is-empty'
    liveWrap.append(liveAction)

    element.append(liveWrap)

    const arrowWrap = document.createElement('span')
    arrowWrap.className = 'quickforge-scroll-bottom-arrow'
    arrowWrap.setAttribute('aria-hidden', 'true')
    arrowWrap.innerHTML = BOTTOM_ARROW_SVG
    element.append(arrowWrap)

    element.addEventListener('click', jumpToBottom)
    button = element
    lastStatusSignature = ''
    renderBadge()
    syncLiveStatus()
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
    const shell = findComposerShell()
    if (!shell) {
      cachedShell = null
      button?.remove()
      button = null
      badge = null
      liveText = null
      liveCount = null
      liveDivider = null
      liveAction = null
      lastStatusSignature = ''
      stopObserving()
      return
    }
    if (!button) {
      button = createButton()
      button.classList.toggle('is-visible', visible)
    }
    if (button.parentElement !== shell) shell.append(button)
    syncLiveStatus()
    const previousObserver = resizeObserver
    observeGeometry()
    if (!resizeObserver || resizeObserver !== previousObserver || measuredDistance === null) handleScroll()
    else applyVisibility()
  }

  const notifyNewAssistantMessage = () => {
    if (!visible) return
    unread += 1
    renderBadge()
  }

  const cleanup = () => {
    cancelPendingJump?.()
    cancelPendingJump = null
    stopObserving()
    scrollContainer?.removeEventListener('scroll', handleScroll)
    scrollContainer = null
    cachedShell = null
    measuredDistance = null
    button?.remove()
    button = null
    badge = null
    liveText = null
    liveCount = null
    liveDivider = null
    liveAction = null
    activeStatus = IDLE_LIVE_STATUS
    lastStatusSignature = ''
    visible = false
    unread = 0
  }

  return {
    setup,
    syncLiveStatus,
    cleanup,
    notifyNewAssistantMessage,
  }
}
