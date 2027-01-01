// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MobileBottomSheet } from '../../src/components/ui/mobile-bottom-sheet'
import { NewChatProjectPicker } from '../../src/components/chat/NewChatProjectPicker'
import {
  ComposerPlusPopover,
  ComposerPlusTrigger,
  useComposerPlusMenu,
} from '../../src/components/chat/surface/ComposerPlusMenu'
import {
  AgentAccessMenu,
  AgentAccessTrigger,
} from '../../src/components/chat/surface/ComposerAccessControls'
import { useAgentAccessMenu } from '../../src/components/chat/surface/use-chat-surface-controls'
import { MOBILE_VIEWPORT_MEDIA_QUERY } from '../../src/hooks/useMobileViewport'
import type { CapabilitySuggestion } from '../../src/components/chat/capability-suggestions'
import type { AgentAccessMode, ProjectInfo } from '../../src/lib/types'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

function installMatchMedia(initialMobile: boolean) {
  let mobile = initialMobile
  const listeners = new Set<() => void>()

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      get matches() {
        return query === MOBILE_VIEWPORT_MEDIA_QUERY ? mobile : false
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => {
        if (query === MOBILE_VIEWPORT_MEDIA_QUERY) listeners.add(listener)
      },
      removeEventListener: (_type: string, listener: () => void) => {
        if (query === MOBILE_VIEWPORT_MEDIA_QUERY) listeners.delete(listener)
      },
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    }),
  })

  return {
    setMobile(next: boolean) {
      mobile = next
      for (const listener of Array.from(listeners)) listener()
    },
  }
}

const sampleProject: ProjectInfo = {
  id: 'project-1',
  name: 'quickforge',
  path: 'D:\\quickforge',
  lastOpenedAt: '2026-12-17T00:00:00.000Z',
}

const samplePluginRows: CapabilitySuggestion[] = [
  {
    kind: 'plugin',
    pluginName: 'pdf-tools',
    label: 'PDF Tools',
    description: 'Work with PDFs',
    iconKind: 'document',
  } as CapabilitySuggestion,
  {
    kind: 'plugin',
    pluginName: 'sheet-tools',
    label: 'Sheet Tools',
    description: 'Work with spreadsheets',
    iconKind: 'spreadsheet',
  } as CapabilitySuggestion,
]

function dispatchPointerDown(target: EventTarget): MouseEvent {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function dispatchClick(target: EventTarget): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function assertSheetChromeSafeAndBackdropClosesOnClick() {
  const sheet = () => document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet')
  const backdrop = () => document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-backdrop')
  const handleBar = () => document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-handle-bar')
  const body = () => document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-body')
  const titleEl = () => sheet()?.querySelector<HTMLElement>('.font-semibold')

  expect(sheet()).not.toBeNull()
  const chromeTargets = [handleBar()!, ...(titleEl() ? [titleEl()!] : []), body()!]
  for (const target of chromeTargets) {
    act(() => {
      dispatchPointerDown(target)
      dispatchClick(target)
    })
    expect(sheet()).not.toBeNull()
  }

  act(() => { dispatchPointerDown(backdrop()!) })
  expect(sheet()).not.toBeNull()

  act(() => { dispatchClick(backdrop()!) })
  expect(sheet()).toBeNull()
}

function PlusHarness({
  onPickAttachment = vi.fn(),
  selectPluginCapability = vi.fn(),
}: {
  onPickAttachment?: () => void
  selectPluginCapability?: (pluginName: string) => void
}) {
  const controller = useComposerPlusMenu()
  return createElement('div', null, [
    createElement(ComposerPlusPopover, {
      key: 'popover',
      controller,
      attachmentsEnabled: true,
      pluginsEnabled: true,
      availablePluginRows: () => samplePluginRows,
      selectPluginCapability,
      onPickAttachment,
    }),
    createElement(ComposerPlusTrigger, { key: 'trigger', controller }),
  ])
}

function AccessHarness() {
  const [mode, setMode] = useState<AgentAccessMode>('default')
  const access = useAgentAccessMenu(true)
  return createElement('div', null, [
    createElement(AgentAccessTrigger, {
      key: 'trigger',
      ref: access.triggerRef,
      mode,
      expanded: access.open,
      onToggle: access.toggle,
    }),
    access.open
      ? createElement(AgentAccessMenu, {
          key: 'menu',
          mode,
          anchor: access.anchor,
          menuRef: access.menuRef,
          onClose: access.close,
          onSelect: (next) => {
            setMode(next)
            access.close()
          },
        })
      : null,
  ])
}

describe('MobileBottomSheet interactions and responsive viewport sync', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/')
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  describe('1. backdrop tap does not close on pointerdown and prevents click-through', () => {
    it('keeps sheet mounted on backdrop pointerdown and closes once on backdrop click without leaking click', () => {
      const onClose = vi.fn()
      const onUnderlyingClick = vi.fn()

      function SheetHarness() {
        const [open, setOpen] = useState(true)
        return createElement(
          'div',
          { onClick: onUnderlyingClick },
          createElement(MobileBottomSheet, {
            open,
            title: 'Sheet Title',
            ariaLabel: 'Sheet Title',
            onClose: () => {
              onClose()
              setOpen(false)
            },
            children: createElement('div', { className: 'sheet-inner' }, 'Content'),
          }),
        )
      }

      act(() => { root.render(createElement(SheetHarness)) })

      const backdrop = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-backdrop')!
      expect(backdrop).not.toBeNull()

      act(() => { dispatchPointerDown(backdrop) })
      expect(onClose).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet-backdrop')).not.toBeNull()

      act(() => { dispatchClick(backdrop) })
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(onUnderlyingClick).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet-backdrop')).toBeNull()
    })

    it('traps Tab focus inside the sheet and restores focus after Escape closes it', async () => {
      const onClose = vi.fn()
      const trigger = document.createElement('button')
      trigger.textContent = 'open'
      document.body.append(trigger)
      trigger.focus()
      const view = createElement(MobileBottomSheet, { open: true, title: 'Actions', ariaLabel: 'Actions', onClose },
        createElement('button', { 'data-testid': 'first' }, 'First'),
        createElement('button', { 'data-testid': 'last' }, 'Last'),
      )
      act(() => root.render(view))
      await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)) })
      const sheet = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet')!
      const buttons = sheet.querySelectorAll<HTMLButtonElement>('button')
      for (const button of buttons) Object.defineProperty(button, 'offsetParent', { configurable: true, value: sheet })
      const last = sheet.querySelector<HTMLButtonElement>('[data-testid="last"]')!
      expect(document.activeElement).toBe(buttons[0])
      act(() => {
        buttons[0].focus()
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(last)
      act(() => {
        last.focus()
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(buttons[0])
      act(() => root.render(createElement(MobileBottomSheet, { open: false, title: 'Actions', ariaLabel: 'Actions', onClose })))
      await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)) })
      expect(document.activeElement).toBe(trigger)
      trigger.remove()
    })

    it('ignores backdrop click when pointerdown started inside the sheet and still closes on Escape', () => {
      const onClose = vi.fn()

      function SheetHarness() {
        const [open, setOpen] = useState(true)
        return createElement(MobileBottomSheet, {
          open,
          title: 'Sheet Title',
          ariaLabel: 'Sheet Title',
          onClose: () => {
            onClose()
            setOpen(false)
          },
          children: createElement('div', { className: 'sheet-inner' }, 'Content'),
        })
      }

      act(() => { root.render(createElement(SheetHarness)) })

      const backdrop = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-backdrop')!
      const inner = document.body.querySelector<HTMLElement>('.sheet-inner')!

      act(() => {
        dispatchPointerDown(inner)
        dispatchClick(backdrop)
      })
      expect(onClose).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()

      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()
    })
  })

  describe('2. tapping sheet chrome (handle, header, body padding) does not falsely dismiss', () => {
    it('keeps NewChatProjectPicker sheet open when pressing handle, header, or body padding', () => {
      installMatchMedia(true)
      act(() => {
        root.render(createElement(NewChatProjectPicker, {
          projects: [sampleProject],
          selectedProject: sampleProject,
          onSelectProject: vi.fn(),
          onClearProject: vi.fn(),
          onNewProject: vi.fn(),
        }))
      })

      act(() => { container.querySelector<HTMLElement>('.quickforge-empty-project-chip')!.click() })
      assertSheetChromeSafeAndBackdropClosesOnClick()
    })

    it('opens mobile + sheet on click instead of pointerdown and blocks ghost click-through on backdrop and items', () => {
      installMatchMedia(true)
      const onPickAttachment = vi.fn()
      act(() => { root.render(createElement(PlusHarness, { onPickAttachment })) })
      const plusTrigger = container.querySelector<HTMLButtonElement>('.quickforge-plus-inline')!

      // Pressing down on mobile "+" must not mount the sheet early (prevents finger-up click landing on bottom items).
      act(() => { dispatchPointerDown(plusTrigger) })
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()

      act(() => { dispatchClick(plusTrigger) })
      const backdrop = document.body.querySelector<HTMLElement>('.quickforge-mobile-sheet-backdrop')!
      expect(backdrop).not.toBeNull()

      // Even if a stray pointer click (detail > 0) lands on a sheet item without a preceding pointerdown inside the sheet, block it.
      const firstItem = document.body.querySelector<HTMLButtonElement>('.quickforge-plus-popover-item')!
      act(() => {
        firstItem.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
      })
      expect(onPickAttachment).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()

      // A trailing backdrop click without backdrop pointerdown also does not dismiss the sheet.
      act(() => { dispatchClick(backdrop) })
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()

      // A genuine tap starting on the backdrop still dismisses the sheet.
      act(() => {
        dispatchPointerDown(backdrop)
        dispatchClick(backdrop)
      })
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()
    })

    it('keeps ComposerPlusPopover sheet open when pressing handle, header, or body padding', () => {
      installMatchMedia(true)
      act(() => { root.render(createElement(PlusHarness)) })
      act(() => { dispatchClick(container.querySelector('.quickforge-plus-inline')!) })
      assertSheetChromeSafeAndBackdropClosesOnClick()
    })

    it('keeps AgentAccessMenu sheet open when pressing handle, header, or body padding', () => {
      installMatchMedia(true)
      act(() => { root.render(createElement(AccessHarness)) })
      act(() => { dispatchClick(container.querySelector('.quickforge-agent-access-inline')!) })
      assertSheetChromeSafeAndBackdropClosesOnClick()
    })
  })

  describe('3. mobile sheet menu items select on click so touch scroll is not hijacked by pointerdown', () => {
    it('does not select ComposerPlusMenu items on pointerdown in mobile sheet and selects on click', () => {
      installMatchMedia(true)
      const onPickAttachment = vi.fn()
      const selectPluginCapability = vi.fn()

      act(() => { root.render(createElement(PlusHarness, { onPickAttachment, selectPluginCapability })) })
      act(() => { dispatchClick(container.querySelector('.quickforge-plus-inline')!) })

      const items = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('.quickforge-plus-popover-item'))
      let downEvent!: MouseEvent
      act(() => { downEvent = dispatchPointerDown(items()[0]) })
      expect(downEvent.defaultPrevented).toBe(false)
      expect(onPickAttachment).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()

      act(() => { dispatchClick(items()[1]) })
      expect(items().some((item) => item.dataset.quickforgePluginName === 'pdf-tools')).toBe(true)

      const pluginItem = items().find((item) => item.dataset.quickforgePluginName === 'pdf-tools')!
      let pluginDownEvent!: MouseEvent
      act(() => { pluginDownEvent = dispatchPointerDown(pluginItem) })
      expect(pluginDownEvent.defaultPrevented).toBe(false)
      expect(selectPluginCapability).not.toHaveBeenCalled()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()

      act(() => { dispatchClick(pluginItem) })
      expect(selectPluginCapability).toHaveBeenCalledWith('pdf-tools')
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()
    })

    it('only upgrades access after explicit confirmation in the mobile sheet', () => {
      installMatchMedia(true)
      const onSelect = vi.fn()

      act(() => {
        root.render(createElement(AgentAccessMenu, {
          mode: 'default',
          anchor: null,
          menuRef: { current: null },
          onSelect,
          onClose: vi.fn(),
        }))
      })

      const fullAccessItem = document.body.querySelector<HTMLButtonElement>('[data-quickforge-agent-access-mode="full-access"]')!
      let downEvent!: MouseEvent
      act(() => { downEvent = dispatchPointerDown(fullAccessItem) })
      expect(downEvent.defaultPrevented).toBe(false)
      expect(onSelect).not.toHaveBeenCalled()

      act(() => { dispatchClick(fullAccessItem) })
      expect(onSelect).not.toHaveBeenCalled()
      const confirmation = () => document.querySelectorAll<HTMLButtonElement>('.quickforge-access-confirm button')
      expect(confirmation()).toHaveLength(2)
      act(() => { dispatchClick(confirmation()[0]) })
      expect(onSelect).not.toHaveBeenCalled()
      expect(confirmation()).toHaveLength(0)
      const retry = document.querySelector<HTMLButtonElement>('[data-quickforge-agent-access-mode="full-access"]')!
      act(() => { dispatchClick(retry) })
      act(() => { dispatchClick(confirmation()[1]) })
      expect(onSelect).toHaveBeenCalledTimes(1)
      expect(onSelect).toHaveBeenCalledWith('full-access')
    })

    it('preserves desktop pointerdown selection with preventDefault for both menus', () => {
      installMatchMedia(false)
      const onPickAttachment = vi.fn()
      const onSelectAccess = vi.fn()

      act(() => {
        root.render(createElement('div', null, [
          createElement(PlusHarness, { key: 'plus', onPickAttachment }),
          createElement(AgentAccessMenu, {
            key: 'access',
            mode: 'default',
            anchor: null,
            menuRef: { current: null },
            onSelect: onSelectAccess,
            onClose: vi.fn(),
          }),
        ]))
      })
      act(() => { dispatchPointerDown(container.querySelector('.quickforge-plus-inline')!) })

      const plusItem = document.body.querySelector<HTMLButtonElement>('.quickforge-plus-popover-item')!
      let plusDown!: MouseEvent
      act(() => { plusDown = dispatchPointerDown(plusItem) })
      expect(plusDown.defaultPrevented).toBe(true)
      expect(onPickAttachment).toHaveBeenCalledTimes(1)

      const accessItem = document.body.querySelector<HTMLButtonElement>('[data-quickforge-agent-access-mode="full-access"]')!
      let accessDown!: MouseEvent
      act(() => { accessDown = dispatchPointerDown(accessItem) })
      expect(accessDown.defaultPrevented).toBe(true)
      expect(onSelectAccess).toHaveBeenCalledWith('full-access')
    })
  })

  describe('4. responsive viewport breakpoint and mobileShell force mode stay in sync', () => {
    it('switches ComposerPlusPopover between desktop popover and MobileBottomSheet when matchMedia changes', () => {
      const media = installMatchMedia(false)
      act(() => { root.render(createElement(PlusHarness)) })
      act(() => { dispatchPointerDown(container.querySelector('.quickforge-plus-inline')!) })

      expect(document.body.querySelector('.quickforge-plus-popover')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()

      act(() => { media.setMobile(true) })
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-plus-popover')).toBeNull()

      act(() => { media.setMobile(false) })
      expect(document.body.querySelector('.quickforge-plus-popover')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()

      act(() => { dispatchPointerDown(document.body) })
      expect(document.body.querySelector('.quickforge-plus-popover')).toBeNull()
    })

    it('switches AgentAccessMenu between desktop menu and MobileBottomSheet when matchMedia changes', () => {
      const media = installMatchMedia(false)
      act(() => { root.render(createElement(AccessHarness)) })
      act(() => { dispatchPointerDown(container.querySelector('.quickforge-agent-access-inline')!) })

      expect(document.body.querySelector('.quickforge-agent-access-menu')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()

      act(() => { media.setMobile(true) })
      expect(document.body.querySelector('.quickforge-mobile-sheet')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-agent-access-menu')).toBeNull()

      act(() => { media.setMobile(false) })
      expect(document.body.querySelector('.quickforge-agent-access-menu')).not.toBeNull()
      expect(document.body.querySelector('.quickforge-mobile-sheet')).toBeNull()
    })

    it('renders MobileBottomSheet on wide viewport when native mobileShell session flag is active', () => {
      installMatchMedia(false)
      window.sessionStorage.setItem('quickforge:mobile-shell', '1')

      act(() => {
        root.render(createElement('div', null, [
          createElement(NewChatProjectPicker, {
            key: 'picker',
            projects: [sampleProject],
            selectedProject: sampleProject,
            onSelectProject: vi.fn(),
            onClearProject: vi.fn(),
            onNewProject: vi.fn(),
          }),
          createElement(PlusHarness, { key: 'plus' }),
          createElement(AgentAccessMenu, {
            key: 'access',
            mode: 'default',
            anchor: null,
            menuRef: { current: null },
            onSelect: vi.fn(),
            onClose: vi.fn(),
          }),
        ]))
      })

      expect(document.body.querySelectorAll('.quickforge-mobile-sheet')).toHaveLength(1)

      act(() => { dispatchClick(container.querySelector('.quickforge-plus-inline')!) })
      expect(document.body.querySelectorAll('.quickforge-mobile-sheet')).toHaveLength(2)

      act(() => { container.querySelector<HTMLElement>('.quickforge-empty-project-chip')!.click() })
      expect(document.body.querySelectorAll('.quickforge-mobile-sheet')).toHaveLength(3)
    })
  })
})
