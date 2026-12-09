import { anchoredScrollTop, readScrollAnchor, resolveAnchorRow, type ScrollAnchor } from './scroll-anchor'

export type ScrollIntent =
  | { kind: 'anchor'; anchor: ScrollAnchor }
  /** Pin to the bottom; only legal when the window covers the conversation tail. */
  | { kind: 'tail' }
  /** Do not touch the position. */
  | { kind: 'hold' }

export type ScrollOutcome =
  | 'applied'
  /** Written, but clamped: the requested position no longer exists (content shrank). */
  | 'clamped'
  /** Nothing written: the anchor row is unmounted, the container is missing, or tail-pinning is not allowed. */
  | 'blocked'
  /** Nothing to do: already at the target. */
  | 'noop'

export type ScrollOwnerOptions = {
  getContainer: () => HTMLElement | null
  canFollowTail: () => boolean
}

export type ScrollOwner = {
  capture(): ScrollAnchor | null
  apply(intent: ScrollIntent): ScrollOutcome
}

export function createScrollOwner({ getContainer, canFollowTail }: ScrollOwnerOptions): ScrollOwner {
  const maxScrollTop = (container: HTMLElement) => Math.max(0, container.scrollHeight - container.clientHeight)

  const write = (container: HTMLElement, next: number): ScrollOutcome => {
    const max = maxScrollTop(container)
    const target = Math.max(0, Math.min(next, max))
    container.scrollTop = target
    return target === next ? 'applied' : 'clamped'
  }

  return {
    capture() {
      const container = getContainer()
      if (!container) return null
      return readScrollAnchor(container, { requireMessageIndex: true }) ?? readScrollAnchor(container)
    },

    apply(intent) {
      const container = getContainer()
      if (!container) return 'blocked'
      if (intent.kind === 'hold') return 'noop'

      if (intent.kind === 'tail') {
        if (!canFollowTail()) return 'blocked'
        const max = maxScrollTop(container)
        if (Math.abs(container.scrollTop - max) <= 1) return 'noop'
        container.scrollTop = max
        return 'applied'
      }

      const anchor = intent.anchor
      const list = container.querySelector<HTMLElement>('.qf-message-list')
      const indexedRow = anchor.messageIndex === undefined || !list
        ? null
        : container.querySelector<HTMLElement>(`.qf-message-list > [data-message-index="${anchor.messageIndex}"]`)
      if (anchor.messageIndex !== undefined && !indexedRow) return 'blocked'
      const retained = indexedRow ?? resolveAnchorRow(container, anchor)
      if (!retained) return 'blocked'
      const next = indexedRow
        ? anchoredScrollTop(container, anchor, { requireMessageIndex: true })
        : anchoredScrollTop(container, anchor)
      if (next === null) return 'noop'
      return write(container, next)
    },
  }
}
