import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (relativePath) => readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')

const panel = read('src/components/browser/AgentBrowserPanel.tsx')
const bridge = read('src/lib/desktop-browser-bridge.ts')
const inspector = read('src/components/workspace/WorkspaceInspector.tsx')
const panelTabs = read('src/components/workspace/workspace-panel-tabs.ts')
const tabModel = read('src/components/workspace/workspace-inspector-tabs.ts')
const preload = read('desktop/electron-preload.cjs')

describe('agent browser panel contract', () => {
  it('keeps the native view rect in sync without polling', () => {
    expect(panel).toContain('new ResizeObserver')
    expect(panel).toContain('requestAnimationFrame')
    expect(panel).toContain('bridge.setBounds(')
    expect(panel).not.toContain('setInterval')
  })

  it('hides the native view whenever it would cover a dialog or the app itself', () => {
    expect(panel).toContain('settingsDialogOpen')
    expect(panel).toContain('MutationObserver')
    expect(panel).toContain('aria-modal="true"')
    expect(panel).toContain('.quickforge-desktop-titlebar-menu')
    expect(panel).toContain("document.visibilityState === 'hidden'")
    expect(panel).toContain('bridge.setVisible(false)')
  })

  it('tracks sidebar layout shifts and CSS transitions in addition to container resizes', () => {
    expect(panel).toContain('sidebarOpen')
    expect(panel).toContain('sidebarWidth')
    expect(panel).toContain('transitionend')
  })

  it('degrades to a plain hint when the desktop bridge is missing', () => {
    expect(panel).toContain('agentBrowserUnavailable')
    expect(bridge).toContain("isDesktopApp()")
  })

  it('renders inside the inspector as a programmatic tab only', () => {
    expect(inspector).toContain('<AgentBrowserPanel />')
    expect(inspector).toContain("request.kind === 'agent-browser'")
    expect(panelTabs).not.toContain("kind: 'agent-browser'")
    expect(tabModel).toContain("tab.kind === 'agent-browser'")
    expect(tabModel).toContain("| 'agent-browser'")
  })

  it('opens itself when the agent starts driving the desktop browser', () => {
    const bridges = read('src/hooks/useAppEventBridges.ts')
    expect(bridges).toContain("toolName.startsWith('mcp__desktop-browser__')")
    expect(bridges).toContain("kind: 'agent-browser'")
  })

  it('bridges only bounds/visibility/state, never page content', () => {
    expect(preload).toContain("'set-bounds'")
    expect(preload).toContain("'set-visible'")
    expect(preload).not.toContain('executeJavaScript')
    expect(panel).not.toContain('executeJavaScript')
    expect(panel).not.toContain('webContents')
  })
})
