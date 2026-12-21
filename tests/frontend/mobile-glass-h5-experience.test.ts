// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MobileConversationActionSheet, MobileConversationTitlePill } from '@/components/app/MobileConversationHeaderControls'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import {
  MOBILE_SHEET_DISMISS_THRESHOLD_PX,
  resolveSheetSwipeOffset,
  shouldDismissSheetBySwipe,
} from '@/components/ui/mobile-bottom-sheet-helpers'
import {
  MOBILE_EDGE_SWIPE_ZONE_PX,
  MOBILE_SIDEBAR_SWIPE_DISTANCE_PX,
  resolveMobileSidebarSwipeAction,
  useMobileSidebarEdgeSwipe,
} from '@/hooks/useMobileSidebar'
import { useUIStore } from '@/stores/ui-store'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function createTouchEvent(type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', clientX: number, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touch = { clientX, clientY }
  Object.defineProperty(event, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [touch] })
  Object.defineProperty(event, 'changedTouches', { value: [touch] })
  return event
}

function EdgeSwipeHarness({ enabled }: { enabled: boolean }) {
  useMobileSidebarEdgeSwipe(enabled)
  return createElement('div', { 'data-testid': 'edge-swipe-host' })
}

describe('Mobile Apple frosted-glass H5 experience', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useUIStore.setState({ mobileSidebarOpen: false })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    useUIStore.setState({ mobileSidebarOpen: false })
  })

  it('defines light and dark frosted-glass tokens and scopes mobile rules cleanly', () => {
    const mobileCss = readFileSync(resolve(process.cwd(), 'src/styles/mobile.css'), 'utf8')
    const headerSource = readFileSync(resolve(process.cwd(), 'src/components/app/ConversationHeader.tsx'), 'utf8')
    const mobileHeaderControlsSource = readFileSync(resolve(process.cwd(), 'src/components/app/MobileConversationHeaderControls.tsx'), 'utf8')
    const sidebarNavSource = readFileSync(resolve(process.cwd(), 'src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx'), 'utf8')

    expect(mobileCss).toContain('--qf-glass-canvas: var(--quickforge-main-bg, var(--background));')
    expect(mobileCss).toContain('--qf-glass-accent: var(--primary);')
    expect(mobileCss).toContain('--qf-glass-bg:')
    expect(mobileCss).toContain('--qf-glass-bg-strong:')
    expect(mobileCss).toContain('--qf-glass-well-shadow:')
    expect(mobileCss).toContain('--qf-glass-knob-shadow:')
    expect(mobileCss).toContain('html.dark {')
    expect(mobileCss).toContain('backdrop-filter: blur(32px) saturate(205%);')
    expect(mobileCss).toContain('.quickforge-mobile-title-pill')
    expect(mobileCss).toContain('.quickforge-mobile-glass-btn')
    expect(mobileCss).toContain('.user-message-container:not(.quickforge-inline-editor-host)')
    expect(mobileCss).toContain('@media (prefers-reduced-motion: reduce) and (max-width: 767px)')
    expect(mobileCss).not.toContain('#eef2f7')
    expect(mobileCss).not.toContain('#007aff')
    expect(mobileCss).not.toContain('#0071f2')
    expect(mobileCss).not.toContain('--qf-glass-orb-')

    expect(headerSource).toContain('quickforge-mobile-glass-btn')
    expect(mobileHeaderControlsSource).toContain('quickforge-mobile-title-pill')
    expect(mobileHeaderControlsSource).toContain('quickforge-mobile-sheet-action')
    expect(sidebarNavSource).toContain('quickforge-mobile-mode-track')
    expect(sidebarNavSource).toContain('quickforge-mobile-drawer-action')
  })

  it('opens workspace changes from the mobile glass title pill and action sheet', () => {
    const onOpenChanges = vi.fn()
    const onClose = vi.fn()
    act(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(MobileConversationTitlePill, {
            title: '移动端改版',
            projectName: 'quickforge',
            gitDirtyCount: 3,
            canOpenWorkspace: true,
            onOpenChanges,
          }),
          createElement(MobileConversationActionSheet, {
            title: '移动端改版',
            canOpenWorkspace: true,
            gitDirtyCount: 3,
            isBotSession: false,
            currentSessionPinned: false,
            onClose,
            onOpenChanges,
            onTogglePinned: vi.fn(),
            onRename: vi.fn(),
            onShare: vi.fn(),
            onArchive: vi.fn(),
          }),
        ),
      )
    })

    const titlePill = container.querySelector<HTMLButtonElement>('button.quickforge-mobile-title-pill')!
    expect(titlePill).not.toBeNull()
    expect(titlePill.textContent).toContain('3')
    act(() => titlePill.click())
    expect(onOpenChanges).toHaveBeenCalledTimes(1)

    const menuItems = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    expect(menuItems[0]?.textContent).toContain('workspaceFiles')
    act(() => menuItems[0]?.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onOpenChanges).toHaveBeenCalledTimes(2)
  })

  it('calculates bottom-sheet swipe offsets and dismiss threshold accurately', () => {
    expect(resolveSheetSwipeOffset(-12)).toBe(0)
    expect(resolveSheetSwipeOffset(0)).toBe(0)
    expect(resolveSheetSwipeOffset(48.6)).toBe(49)
    expect(shouldDismissSheetBySwipe(MOBILE_SHEET_DISMISS_THRESHOLD_PX - 1)).toBe(false)
    expect(shouldDismissSheetBySwipe(MOBILE_SHEET_DISMISS_THRESHOLD_PX)).toBe(true)
  })

  it('dismisses MobileBottomSheet on downward swipe past threshold and snaps back otherwise', () => {
    const onClose = vi.fn()
    act(() => {
      root.render(
        createElement(
          MobileBottomSheet,
          { open: true, title: 'Quick Actions', ariaLabel: 'Quick Actions', onClose },
          createElement('div', { 'data-testid': 'sheet-content' }, 'Content'),
        ),
      )
    })

    const sheet = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet')!
    const handleBar = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-handle-bar')!

    act(() => {
      handleBar.dispatchEvent(createTouchEvent('touchstart', 120, 200))
      handleBar.dispatchEvent(createTouchEvent('touchmove', 122, 240))
    })
    expect(sheet.style.transform).toBe('translateY(40px)')

    act(() => {
      handleBar.dispatchEvent(createTouchEvent('touchend', 122, 240))
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(sheet.style.transform).toBe('')

    act(() => {
      handleBar.dispatchEvent(createTouchEvent('touchstart', 120, 200))
      handleBar.dispatchEvent(createTouchEvent('touchmove', 124, 290))
      handleBar.dispatchEvent(createTouchEvent('touchend', 124, 290))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not hijack downward swipe inside MobileBottomSheet body when scrolled down', () => {
    const onClose = vi.fn()
    act(() => {
      root.render(
        createElement(
          MobileBottomSheet,
          { open: true, title: 'Scrollable Sheet', ariaLabel: 'Scrollable Sheet', onClose },
          createElement('div', { 'data-testid': 'sheet-scroll-child' }, 'Long list'),
        ),
      )
    })

    const body = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-body')!
    const child = document.body.querySelector<HTMLElement>('[data-testid="sheet-scroll-child"]')!
    Object.defineProperty(body, 'scrollTop', { configurable: true, value: 80 })

    act(() => {
      child.dispatchEvent(createTouchEvent('touchstart', 100, 180))
      child.dispatchEvent(createTouchEvent('touchmove', 100, 300))
      child.dispatchEvent(createTouchEvent('touchend', 100, 300))
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('resolves mobile sidebar edge swipe gestures cleanly without false positives', () => {
    expect(resolveMobileSidebarSwipeAction({
      startX: MOBILE_EDGE_SWIPE_ZONE_PX - 12,
      startY: 220,
      endX: MOBILE_EDGE_SWIPE_ZONE_PX - 12 + MOBILE_SIDEBAR_SWIPE_DISTANCE_PX + 10,
      endY: 230,
      isOpen: false,
    })).toBe('open')

    expect(resolveMobileSidebarSwipeAction({
      startX: MOBILE_EDGE_SWIPE_ZONE_PX + 40,
      startY: 220,
      endX: 220,
      endY: 225,
      isOpen: false,
    })).toBe('none')

    expect(resolveMobileSidebarSwipeAction({
      startX: 16,
      startY: 160,
      endX: 100,
      endY: 260,
      isOpen: false,
    })).toBe('none')

    expect(resolveMobileSidebarSwipeAction({
      startX: 220,
      startY: 220,
      endX: 220 - MOBILE_SIDEBAR_SWIPE_DISTANCE_PX - 12,
      endY: 228,
      isOpen: true,
    })).toBe('close')
  })

  it('opens and closes sidebar via useMobileSidebarEdgeSwipe and ignores swipes when a bottom sheet is open', () => {
    act(() => {
      root.render(createElement(EdgeSwipeHarness, { enabled: true }))
    })

    act(() => {
      window.dispatchEvent(createTouchEvent('touchstart', 14, 240))
      window.dispatchEvent(createTouchEvent('touchend', 110, 246))
    })
    expect(useUIStore.getState().mobileSidebarOpen).toBe(true)

    act(() => {
      window.dispatchEvent(createTouchEvent('touchstart', 180, 240))
      window.dispatchEvent(createTouchEvent('touchend', 80, 244))
    })
    expect(useUIStore.getState().mobileSidebarOpen).toBe(false)

    const sheetBackdrop = document.createElement('div')
    sheetBackdrop.className = 'quickforge-mobile-sheet-backdrop'
    document.body.appendChild(sheetBackdrop)
    try {
      act(() => {
        window.dispatchEvent(createTouchEvent('touchstart', 14, 240))
        window.dispatchEvent(createTouchEvent('touchend', 120, 245))
      })
      expect(useUIStore.getState().mobileSidebarOpen).toBe(false)
    } finally {
      sheetBackdrop.remove()
    }
  })
})
