const SUGGESTION_GAP = 8
const SUGGESTION_EDGE = 12
const SUGGESTION_PREFER_ABOVE_HEIGHT = 180
const SUGGESTION_MIN_MAX_HEIGHT = 140

export type SuggestionMenuPlacement =
  | { placement: 'top'; bottom: number; maxHeight: number }
  | { placement: 'bottom'; top: number; maxHeight: number }

/** Compute floating suggestion menu offsets relative to the composer shell so it hugs the editor card without pushing layout. */
export function computeSuggestionMenuPosition(
  editorRect: { top: number; bottom: number; height: number },
  shellRect: { top: number; bottom: number; height: number },
  viewportHeight: number,
  maxHeightPx: number,
): SuggestionMenuPlacement {
  const spaceAbove = editorRect.top - SUGGESTION_GAP - SUGGESTION_EDGE
  const spaceBelow = viewportHeight - editorRect.bottom - SUGGESTION_GAP - SUGGESTION_EDGE

  if (spaceAbove >= SUGGESTION_PREFER_ABOVE_HEIGHT || spaceAbove >= spaceBelow) {
    return {
      placement: 'top',
      bottom: Math.max(0, Math.round(shellRect.bottom - editorRect.top + SUGGESTION_GAP)),
      maxHeight: Math.max(SUGGESTION_MIN_MAX_HEIGHT, Math.min(maxHeightPx, Math.floor(spaceAbove))),
    }
  }

  return {
    placement: 'bottom',
    top: Math.max(0, Math.round(editorRect.bottom - shellRect.top + SUGGESTION_GAP)),
    maxHeight: Math.max(SUGGESTION_MIN_MAX_HEIGHT, Math.min(maxHeightPx, Math.floor(spaceBelow))),
  }
}

/** Apply viewport-aware floating placement to a suggestion menu anchored to the editor card. */
export function positionSuggestionMenu(menu: HTMLElement, editor: HTMLElement, maxHeightPx: number): void {
  const shell = editor.parentElement
  if (
    !shell
    || typeof editor.getBoundingClientRect !== 'function'
    || typeof shell.getBoundingClientRect !== 'function'
    || typeof window === 'undefined'
  ) {
    return
  }
  const editorRect = editor.getBoundingClientRect()
  const shellRect = shell.getBoundingClientRect()
  if (editorRect.height <= 0 || shellRect.height <= 0 || window.innerHeight <= 0) return

  const placed = computeSuggestionMenuPosition(editorRect, shellRect, window.innerHeight, maxHeightPx)
  if (menu.dataset) menu.dataset.placement = placed.placement
  if (placed.placement === 'top') {
    menu.style.top = ''
    menu.style.bottom = `${placed.bottom}px`
  } else {
    menu.style.bottom = ''
    menu.style.top = `${placed.top}px`
  }
  menu.style.maxHeight = `${placed.maxHeight}px`
}

/** Keep a floating suggestion menu aligned across window resizes and scroll events until dismissed. */
export function bindSuggestionMenuReposition(
  menu: HTMLElement,
  editor: HTMLElement,
  maxHeightPx: number,
): () => void {
  const reposition = () => positionSuggestionMenu(menu, editor, maxHeightPx)
  reposition()
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {}
  }
  window.addEventListener('resize', reposition, true)
  window.addEventListener('scroll', reposition, true)
  return () => {
    window.removeEventListener('resize', reposition, true)
    window.removeEventListener('scroll', reposition, true)
  }
}
