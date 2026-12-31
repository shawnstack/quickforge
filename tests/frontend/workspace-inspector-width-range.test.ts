import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inspector = readFileSync(new URL('../../src/components/workspace/WorkspaceInspector.tsx', import.meta.url), 'utf8')
const source = readFileSync(new URL('../../src/components/workspace/useInspectorLayout.ts', import.meta.url), 'utf8')

describe('workspace inspector width range constants', () => {
  it('declares the min width, dynamic max cap, viewport ratio and auto expand width', () => {
    expect(source).toContain('const WORKSPACE_INSPECTOR_MIN_WIDTH = 340')
    expect(source).toContain('const WORKSPACE_INSPECTOR_MAX_WIDTH = 1440')
    expect(source).toContain('const WORKSPACE_INSPECTOR_MAX_VIEWPORT_RATIO = 0.75')
    expect(source).toContain('const WORKSPACE_INSPECTOR_AUTO_EXPAND_WIDTH = 640')
    expect(inspector).toContain('conversationMinWidth?: number')
    expect(inspector).toContain('leftSidebarWidth?: number')
  })

  it('derives the max width from the viewport with an absolute cap and a min-width floor', () => {
    expect(source).toContain('function getInspectorMaxWidth(leftSidebarWidth = 0, conversationMinWidth = 0, viewportWidth?: number)')
    expect(source).toContain('currentViewportWidth - leftSidebarWidth - conversationMinWidth - 1')
    expect(source).toContain('currentViewportWidth * WORKSPACE_INSPECTOR_MAX_VIEWPORT_RATIO')
  })

  it('clamps through clampInspectorWidth in both persisted restore and drag resize', () => {
    expect(source).toMatch(/readPersistedInspectorWidth[\s\S]*?return clampInspectorWidth\(value, leftSidebarWidth, conversationMinWidth\)/)
    expect(source).toMatch(/start\.currentWidth = clampInspectorWidth\(start\.startWidth \+ start\.startX - event\.clientX, leftSidebarWidth, conversationMinWidth\)/)
  })

  it('auto-expands to the fixed AUTO_EXPAND_WIDTH instead of the viewport max', () => {
    expect(source).toMatch(/expandInspectorToMax[\s\S]*?WORKSPACE_INSPECTOR_AUTO_EXPAND_WIDTH[\s\S]*?leftSidebarWidth, conversationMinWidth[\s\S]*?: current/)
    expect(source).not.toMatch(/expandInspectorToMax[\s\S]{0,220}?WORKSPACE_INSPECTOR_MAX_WIDTH/)
  })

  it('renders aside maxWidth and separator aria-valuemax from getInspectorMaxWidth', () => {
    expect(inspector).toContain('visible && !fullscreen && !mobileOverlay ? { width, minWidth: WORKSPACE_INSPECTOR_MIN_WIDTH, maxWidth: getInspectorMaxWidth(leftSidebarWidth, conversationMinWidth, viewportWidth) } : undefined')
    expect(inspector).toMatch(/aria-valuemin=\{WORKSPACE_INSPECTOR_MIN_WIDTH\}\s*\n\s*aria-valuemax=\{getInspectorMaxWidth\(leftSidebarWidth, conversationMinWidth, viewportWidth\)\}/)
  })

  it('re-clamps stored width on window resize while skipping fullscreen and mobile overlay', () => {
    expect(source).toMatch(/const syncWidthToViewport = \(\) => \{\s*\n\s*setViewportWidth\(window\.innerWidth\)\s*\n\s*if \(fullscreen \|\| mobileOverlay\) return\s*\n\s*setWidth\(\(current\) => clampInspectorWidth\(current, leftSidebarWidth, conversationMinWidth\)\)/)
    expect(source).toMatch(/window\.addEventListener\('resize', syncWidthToViewport\)/)
    expect(source).toMatch(/window\.removeEventListener\('resize', syncWidthToViewport\)/)
  })
})
