import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveEditorKeyDown } from '@/components/chat/surface/message-editor-helpers'
import {
  isMobileViewportNow,
  isTouchMobileDevice,
  MOBILE_VIEWPORT_MEDIA_QUERY,
  TOUCH_MOBILE_MEDIA_QUERY,
} from '@/hooks/useMobileViewport'
import { appTranslations } from '@/lib/i18n'

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

describe('Mobile experience optimization', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps Enter as send on desktop and inserts newline on touch mobile devices', () => {
    const desktopDecision = resolveEditorKeyDown(
      { key: 'Enter', shiftKey: false },
      { isStreaming: false, processingFiles: false, canSend: true },
    )
    expect(desktopDecision).toEqual({ action: 'send', preventDefault: true })

    const mobileDecision = resolveEditorKeyDown(
      { key: 'Enter', shiftKey: false },
      { isStreaming: false, processingFiles: false, canSend: true, enterInsertsNewline: true },
    )
    expect(mobileDecision).toEqual({ action: 'none', preventDefault: false })

    const mobileAbortDecision = resolveEditorKeyDown(
      { key: 'Escape' },
      { isStreaming: true, processingFiles: false, canSend: false, enterInsertsNewline: true },
    )
    expect(mobileAbortDecision).toEqual({ action: 'abort', preventDefault: true })
  })

  it('detects mobile viewport and coarse touch pointer safely via matchMedia', () => {
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: query === MOBILE_VIEWPORT_MEDIA_QUERY || query === TOUCH_MOBILE_MEDIA_QUERY,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
    expect(isMobileViewportNow()).toBe(true)
    expect(isTouchMobileDevice()).toBe(true)

    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
    expect(isMobileViewportNow()).toBe(false)
    expect(isTouchMobileDevice()).toBe(false)
  })

  it('configures viewport-fit=cover and scopes mobile CSS strictly under 767px', () => {
    const html = readRepoFile('../../index.html')
    const stylesIndex = readRepoFile('../../src/styles/index.css')
    const mobileCss = readRepoFile('../../src/styles/mobile.css')

    expect(html).toContain('viewport-fit=cover')
    expect(stylesIndex).toContain('@import "./mobile.css";')
    expect(mobileCss).toContain('--qf-safe-top: env(safe-area-inset-top, 0px);')
    expect(mobileCss).toContain('--qf-safe-bottom: env(safe-area-inset-bottom, 0px);')
    expect(mobileCss).toContain('@media (max-width: 767px)')
    expect(mobileCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(mobileCss).toContain('font-size: 16px !important;')
    expect(mobileCss).toContain('.quickforge-task-launcher {\n    display: none !important;')
    expect(stylesIndex).toContain('@import "./mobile-composer.css";')
    expect(stylesIndex).toContain('@import "./mobile-panels.css";')
    const composer = readRepoFile('../../src/styles/mobile-composer.css')
    expect(composer).toMatch(/\.quickforge-agent-access-inline\s*\{\s*display: inline-flex !important/)
    expect(mobileCss).not.toMatch(/\.quickforge-agent-access-inline[^{]*\{\s*display: none/)
    expect(mobileCss).toContain('.quickforge-message-actions [data-quickforge-action="fork"]')
    expect(mobileCss).toContain('[data-mobile-sidebar="true"] .quickforge-mobile-project-actions > button:first-child')
    expect(mobileCss).toContain('.quickforge-mobile-sheet-popover .quickforge-project-picker-item-emphasis')
  })

  it('guards desktop UI while streamlining mobile header, sidebar, viewer and settings', () => {
    const appSource = readRepoFile('../../src/App.tsx')
    const appMainSource = readRepoFile('../../src/components/app/AppMain.tsx')
    const mobileCss = readRepoFile('../../src/styles/mobile.css')
    const headerSource = readRepoFile('../../src/components/app/ConversationHeader.tsx')
    const sidebarSource = readRepoFile('../../src/components/sidebar/ChatSidebar.tsx')
    const inspectorSource = readRepoFile('../../src/components/workspace/WorkspaceInspector.tsx')
    const readerSource = readRepoFile('../../src/components/workspace/WorkspaceReaderPanel.tsx')
    const reviewSource = readRepoFile('../../src/components/workspace/WorkspaceReviewPanel.tsx')
    const changesSource = readRepoFile('../../src/components/workspace/WorkspaceChangesList.tsx')
    const settingsSource = readRepoFile('../../src/components/settings/SettingsWorkspacePage.tsx')

    expect(appSource).toContain('{!ui.settingsDialogOpen && !isMobileViewport && (')
    expect(appMainSource).toContain('{showFirstUseGuide ? (')
    expect(mobileCss).toContain('.quickforge-first-use-guide {\n    position: static !important;')
    expect(headerSource).toContain("isMobileViewport ? 'quickforge-mobile-safe-header px-2 py-1.5' : 'h-14 px-3 pr-20'")
    expect(headerSource).toContain('isMobileViewport && conversationMenuDisabled ? null : (')
    expect(sidebarSource).toContain('const effectiveSidebarOpen = isMobile ? true : sidebarOpen')
    expect(sidebarSource).toContain('disabled: isMobile,')
    expect(inspectorSource).toContain('MOBILE_DESKTOP_ONLY_PANEL_KINDS')
    expect(readerSource).toContain('sideBySide={isMobileViewport ? false : diffSideBySide}')
    expect(reviewSource).toContain('showDiffPreview={!isMobileViewport}')
    expect(reviewSource).toContain('!isMobileViewport && onOpenGitWorkbench')
    expect(reviewSource).toContain('!isMobileViewport && onOpenCommitPush')
    expect(changesSource).toContain('showOpenFileAction?: boolean')
    expect(settingsSource).toContain('MOBILE_CORE_SETTINGS_TABS')
  })

  it('provides both English and Chinese translations for mobile UI keys', () => {
    const keys = [
      'mobileBackToChat',
      'mobileNewChat',
      'mobileDesktopOnlyHint',
    ] as const

    for (const key of keys) {
      expect(appTranslations.en[key]).toBeTruthy()
      expect(appTranslations.zh[key]).toBeTruthy()
    }
  })
})
