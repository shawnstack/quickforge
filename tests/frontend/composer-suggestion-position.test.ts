import { describe, expect, it } from 'vitest'
import { computeSuggestionMenuPosition } from '../../src/components/chat/suggestion-menu-position'

describe('composer floating overlays and empty-state contracts', () => {
  it('hugs the editor top edge even when task-launcher sits above it inside composer-shell', () => {
    const placed = computeSuggestionMenuPosition(
      { top: 460, bottom: 580, height: 120 },
      { top: 220, bottom: 580, height: 360 },
      800,
      336,
    )

    expect(placed).toEqual({
      placement: 'top',
      bottom: 128,
      maxHeight: 336,
    })
  })

  it('flips below the editor when space above is tighter than space below', () => {
    const placed = computeSuggestionMenuPosition(
      { top: 100, bottom: 220, height: 120 },
      { top: 40, bottom: 220, height: 180 },
      800,
      320,
    )

    expect(placed).toEqual({
      placement: 'bottom',
      top: 188,
      maxHeight: 320,
    })
  })
})
