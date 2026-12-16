import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { computeSuggestionMenuPosition } from '../../src/components/chat/suggestion-menu-position'
import { appCss } from '../helpers/app-css'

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

  it('keeps plus, command, and file-reference overlays out of flow and interactive in empty chat', () => {
    expect(appCss).toMatch(/\.quickforge-plus-popover\s*\{[\s\S]*?position:\s*fixed;/)
    expect(appCss).toMatch(
      /\.quickforge-command-suggestions,\s*\.quickforge-file-reference-suggestions\s*\{[\s\S]*?position:\s*absolute;/,
    )
    expect(appCss).toMatch(
      /\.quickforge-chat-panel-empty-host \.quickforge-composer-shell :is\(\s*\.quickforge-command-suggestions,\s*\.quickforge-file-reference-suggestions\s*\)\s*\{\s*pointer-events:\s*auto;/,
    )
    expect(appCss).toMatch(/\.quickforge-task-launcher\s*\{[\s\S]*?container-type:\s*inline-size;/)
    expect(appCss).toMatch(/@container \(width < 36rem\)\s*\{\s*\.quickforge-task-grid/)
  })

  it('only applies quickforge-conversation-enter during an active session loading transition', () => {
    const appMain = readFileSync(new URL('../../src/components/app/AppMain.tsx', import.meta.url), 'utf8')
    expect(appMain).toContain(
      "Boolean(visibleLoadingSessionId) && renderedLoadingSessionId === visibleLoadingSessionId && 'quickforge-conversation-enter'",
    )
  })
})
