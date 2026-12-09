import { readFileSync } from 'node:fs'
import { appAssembly } from './helpers/app-source'
import { describe, expect, it } from 'vitest'

const appMain = appAssembly.appMain

describe('bot mode turn-navigation rail', () => {
  it('hides the rail in bot mode as well as in the trace view', () => {
    expect(appMain).toContain("hideTurnNavigation={botMode || conversationView === 'trace'}")
  })

  it('uses the runtime switch instead of the structural one', () => {
    expect(appMain).not.toMatch(/showTurnNavigation=\{/)
    expect(appMain.indexOf('hideTurnNavigation={')).toBeGreaterThan(appMain.indexOf('<ChatPanelHost'))
    expect(appMain.match(/hideTurnNavigation=\{/g)).toHaveLength(1)
  })

  it('keeps the CSS hiding path that the runtime switch relies on', () => {
    const css = readFileSync(new URL('../../src/styles/chat/messages.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.quickforge-chat-panel-host\[data-turn-navigation='hidden'\] \.quickforge-turn-navigation \{\s*display: none !important;/)
    expect(css).toMatch(/body:has\(\.quickforge-chat-panel-host\[data-turn-navigation='hidden'\]\) \.quickforge-turn-navigation-tooltip \{\s*display: none !important;/)
  })

  it('does not suppress the rail outside bot mode and the trace view', () => {
    const line = appMain.split('\n').find((text) => text.includes('hideTurnNavigation={'))
    expect(line).toBeDefined()
    expect(line).not.toMatch(/currentSessionId|projectId|readOnly|sideChat/)
  })
})
