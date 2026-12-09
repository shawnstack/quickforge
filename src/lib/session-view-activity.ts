type Listener = (active: boolean) => void

const listeners = new Map<string, Set<Listener>>()
let activeKey: string | null = null

function notify(key: string, active: boolean) {
  const set = listeners.get(key)
  if (!set) return
  for (const listener of [...set]) {
    try {
      listener(active)
    } catch {
      // A listener throwing must not stop the others: this runs inside a layout
      // effect during a session switch, and an exception here would abort the
      // switch itself.
    }
  }
}

/**
 * Mark a view as the one on screen, notifying the view that was replaced and the
 * one that was promoted.
 *
 * Repeated calls with the same key are no-ops, so it is safe to call from a
 * layout effect that runs on every render.
 */
export function setActiveSessionView(key: string | null) {
  const previous = activeKey
  if (previous === key) return
  activeKey = key
  if (previous) notify(previous, false)
  if (key) notify(key, true)
}

export function getActiveSessionView(): string | null {
  return activeKey
}

export function isSessionViewActive(key: string): boolean {
  return activeKey === key
}

/**
 * Subscribe to activation transitions for one view.
 *
 * Returns an unsubscribe function. `listener` is not called on subscribe: the
 * caller already knows its own state at mount, and calling back synchronously
 * inside a render-phase effect would surprise it.
 */
export function subscribeSessionViewActivity(key: string, listener: Listener): () => void {
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(listener)
  return () => {
    const current = listeners.get(key)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) listeners.delete(key)
  }
}

/** Test hook: drop every subscriber and the current key. */
export function resetSessionViewActivity() {
  listeners.clear()
  activeKey = null
}

/**
 * Whether `element` lives inside a kept (hidden) session view.
 *
 * Kept views are hidden with `display: none` on their pool wrapper, which leaves
 * them without a layout box: `scrollHeight` reads 0 and any measurement taken
 * inside is meaningless. Callers that write layout state (scroll position,
 * decoration derived from bounding rects) use this to skip that work.
 *
 * A normal, visible element returns false, so the guarded code path is unchanged
 * for the view the user is actually looking at.
 */
export function isInsideHiddenView(element: Element | null): boolean {
  if (!element) return false
  const wrapper = element.closest<HTMLElement>('[data-quickforge-view-active="false"]')
  return wrapper !== null
}
