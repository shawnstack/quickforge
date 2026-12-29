// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Dialog, DialogHeader } from '@/components/ui/dialog'
import { MobileServerConnectPage } from '@/components/mobile/MobileServerConnectPage'
import { DataSettingsTab } from '@/components/settings/tabs/DataSettingsTab'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'

vi.mock('@/components/share/ShareLinksSettingsPage', () => ({ ShareLinksSettingsPage: () => createElement('div', null, 'shares') }))
vi.mock('@/components/settings/tabs/ArchivedConversationsSettingsTab', () => ({ ArchivedConversationsSettingsTab: () => createElement('div', null, 'archived') }))
vi.mock('@/components/settings/tabs/BackupSettingsTab', () => ({ BackupSettingsTab: () => createElement('div', null, 'backup') }))

const STORAGE_KEY = 'quickforge:mobile-server-settings:v1'
const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')

function createTouchEvent(type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', clientX: number, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const touch = { clientX, clientY }
  Object.defineProperty(event, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [touch] })
  Object.defineProperty(event, 'changedTouches', { value: [touch] })
  return event
}

describe('P1 UI design system convergence and mobile frosted-glass fixes', () => {
  let appRoot: HTMLDivElement
  let container: HTMLDivElement
  let root: Root
  let trigger: HTMLButtonElement
  let baselineBodyChildren: Element[] = []

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applyAppLanguageFromSnapshot('zh')
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        return this.ownerDocument?.body ?? null
      },
    })
    baselineBodyChildren = Array.from(document.body.children)
    appRoot = document.createElement('div')
    appRoot.id = 'root'
    trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.textContent = 'open'
    appRoot.appendChild(trigger)
    document.body.appendChild(appRoot)

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    act(() => root.unmount())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    container.remove()
    appRoot.remove()
    window.localStorage.removeItem(STORAGE_KEY)
    for (const child of Array.from(document.body.children)) {
      if (!baselineBodyChildren.includes(child)) child.remove()
    }
    applyAppLanguageFromSnapshot('en')
    if (realOffsetParent) {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', realOffsetParent)
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetParent
    }
  })

  it('Dialog primitive unifies backdrop/panel styling, inert isolation, focus trap, Escape, and focus restore', async () => {
    const onClose = vi.fn()
    act(() => trigger.focus())
    act(() => {
      root.render(
        createElement(
          Dialog,
          { open: true, onClose, ariaLabelledBy: 'dlg-title' },
          createElement(DialogHeader, { titleId: 'dlg-title', title: 'Unified Dialog', onClose }),
          createElement('div', null, createElement('button', { type: 'button' }, 'Confirm')),
        ),
      )
    })

    const backdrop = container.querySelector<HTMLElement>('.quickforge-dialog-backdrop')
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(backdrop).not.toBeNull()
    expect(dialog).not.toBeNull()
    expect(dialog?.className).toContain('quickforge-dialog-panel-in')
    expect(dialog?.className).toContain('rounded-2xl')
    expect(dialog?.className).toContain('bg-popover')
    expect(appRoot.hasAttribute('inert')).toBe(true)

    const buttons = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button'))
    expect(buttons.length).toBe(2)
    act(() => buttons[buttons.length - 1].focus())
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    act(() => { document.dispatchEvent(tabEvent) })
    expect(tabEvent.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[0])

    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)

    act(() => {
      root.render(createElement(Dialog, { open: false, onClose }, null))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(document.activeElement).toBe(trigger)
  })

  it('MobileServerConnectPage adopts frosted-glass surfaces, 44px touch targets, and swipe-to-dismiss delete sheet', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      urls: ['https://box-a.tail1234.ts.net:5176'],
      lastUsedUrl: 'https://box-a.tail1234.ts.net:5176',
      aliases: { 'https://box-a.tail1234.ts.net:5176': '开发机' },
    }))
    await act(async () => { root.render(createElement(MobileServerConnectPage)) })

    const main = container.querySelector('main')!
    expect(main.className).toContain('quickforge-mobile-connect-shell')
    expect(container.querySelector('.quickforge-mobile-connect-card')).not.toBeNull()
    expect(container.querySelector('.quickforge-mobile-connect-badge')).not.toBeNull()

    const manageBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => (btn.getAttribute('aria-label') ?? '').startsWith('管理 '),
    )!
    expect(manageBtn.className).toContain('min-h-[44px]')
    expect(manageBtn.className).toContain('w-[44px]')

    act(() => { manageBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const deleteBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === '删除服务器',
    )!
    act(() => { deleteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

    const sheet = container.querySelector<HTMLElement>('[role="dialog"]')!
    expect(sheet).not.toBeNull()

    act(() => {
      sheet.dispatchEvent(createTouchEvent('touchstart', 120, 200))
      sheet.dispatchEvent(createTouchEvent('touchmove', 122, 236))
      sheet.dispatchEvent(createTouchEvent('touchend', 122, 236))
    })
    expect(container.querySelector('[role="dialog"]')).not.toBeNull()

    act(() => {
      sheet.dispatchEvent(createTouchEvent('touchstart', 120, 200))
      sheet.dispatchEvent(createTouchEvent('touchmove', 122, 300))
      sheet.dispatchEvent(createTouchEvent('touchend', 122, 300))
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('DataSettingsTab uses segmented control instead of deprecated underline subtabs', () => {
    act(() => { root.render(createElement(DataSettingsTab)) })
    const tablist = container.querySelector('[role="tablist"]')!
    expect(tablist.className).toContain('quickforge-settings-segmented')
    expect(tablist.className).not.toContain('quickforge-settings-subtabs')

    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    expect(tabs).toHaveLength(3)
    expect(tabs[0].className).toContain('quickforge-settings-segmented-option-active')
    act(() => tabs[1].click())
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(tabs[1].className).toContain('quickforge-settings-segmented-option-active')
  })

  it('enforces P1 CSS and design-system consistency contracts across desktop and mobile styles', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')
    const foundationCss = read('src/styles/foundation.css')
    const shellCss = read('src/styles/settings/shell.css')
    const controlsCss = read('src/styles/settings/controls.css')
    const composerCss = read('src/styles/chat/composer.css')
    const emptyStateCss = read('src/styles/chat/empty-state.css')
    const mobileCss = read('src/styles/mobile.css')
    const inputTsx = read('src/components/ui/input.tsx')
    const terminalTsx = read('src/components/terminal/TerminalDock.tsx')
    const inspectorTsx = read('src/components/workspace/WorkspaceInspector.tsx')
    const settingsTsx = read('src/components/settings/SettingsWorkspacePage.tsx')
    const sharedTsx = read('src/components/share/SharedConversationPage.tsx')
    const sidebarNavTsx = read('src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx')

    expect(foundationCss).not.toContain('--radius: 0.5rem;')
    expect(shellCss).not.toContain('.quickforge-settings-subtabs')
    expect(controlsCss).not.toMatch(/\.quickforge-settings-segmented-option-active\s*\{[^}]*box-shadow:/s)
    expect(inputTsx).toContain('focus-visible:ring-2 focus-visible:ring-ring')
    expect(composerCss).toMatch(
      /\.quickforge-composer:focus-within > div:first-child,\s*\.quickforge-chat-panel-empty-host \.quickforge-composer:focus-within > div:first-child\s*\{[^}]*border-color: rgb\(0 0 0 \/ 0\.28\) !important;[^}]*0 10px 24px -12px rgb\(0 0 0 \/ 0\.11\) !important;/,
    )
    expect(composerCss).toMatch(
      /html\.dark \.quickforge-composer:focus-within > div:first-child,\s*html\.dark \.quickforge-chat-panel-empty-host \.quickforge-composer:focus-within > div:first-child\s*\{[^}]*border-color: rgb\(255 255 255 \/ 0\.26\) !important;[^}]*0 12px 28px -12px rgb\(0 0 0 \/ 0\.66\),/,
    )
    expect(emptyStateCss).not.toContain('.quickforge-composer:focus-within')
    expect(composerCss).not.toContain('@media (max-width: 640px)')
    expect(terminalTsx).toContain("shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background")

    expect(inspectorTsx).not.toContain('quickforge-mobile-safe-header flex shrink-0 items-center gap-2 border-b')
    expect(inspectorTsx).toContain('quickforge-mobile-glass-btn size-[44px]')
    expect(settingsTsx).toContain('quickforge-mobile-settings-title-pill')
    expect(settingsTsx).toContain('size-[44px]')
    expect(sidebarNavTsx).toContain('size-[44px]')
    expect(sharedTsx).toContain('supports-[height:100dvh]:h-dvh')
    expect(sharedTsx).toContain('quickforge-shared-header')
    expect(sharedTsx).toContain('quickforge-shared-unlock-card')

    expect(mobileCss).toContain('html.dark .qf-user-message .user-message-container:not(.quickforge-inline-editor-host)')
    expect(mobileCss).toContain('html.dark .quickforge-mobile-sheet-backdrop:has(.quickforge-task-island)')
    expect(mobileCss).toContain('.quickforge-info-tip-trigger::after')
    expect(mobileCss).toContain('.quickforge-mobile-connect-card')
    expect(mobileCss).toContain('.quickforge-dialog-panel')
    expect(mobileCss).toContain('.quickforge-settings-section')
  })
})
