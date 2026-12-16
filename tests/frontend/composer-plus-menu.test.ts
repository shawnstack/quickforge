// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ComposerPlusPopover,
  ComposerPlusTrigger,
  positionPlusPopover,
  useComposerPlusMenu,
} from '../../src/components/chat/surface/ComposerPlusMenu'
import type { CapabilitySuggestion } from '../../src/components/chat/capability-suggestions'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

/**
 * Both halves of the composer "+" menu are rendered from one controller. These
 * cases pin the behaviour: the main view offers attach/plugins per capability, the plugins
 * view lists capability rows and goes back, selecting dispatches and closes, and
 * dismissal follows the same outside-press rule.
 */
const pluginRow = (overrides: Partial<CapabilitySuggestion> = {}): CapabilitySuggestion => ({
  kind: 'plugin',
  pluginName: 'pdf-tools',
  label: 'PDF Tools',
  description: 'Work with PDFs',
  iconKind: 'document',
  ...overrides,
} as CapabilitySuggestion)

describe('composer plus menu', () => {
  let container: HTMLDivElement
  let root: Root
  let selectPluginCapability: ReturnType<typeof vi.fn>
  let onPickAttachment: ReturnType<typeof vi.fn>
  let onBeforeOpen: ReturnType<typeof vi.fn>
  let rows: CapabilitySuggestion[]

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    selectPluginCapability = vi.fn()
    onPickAttachment = vi.fn()
    onBeforeOpen = vi.fn()
    rows = [pluginRow()]
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function Harness({
    attachmentsEnabled = true,
    pluginsEnabled = true,
    composerDisabled = false,
  }: { attachmentsEnabled?: boolean; pluginsEnabled?: boolean; composerDisabled?: boolean }) {
    const controller = useComposerPlusMenu(onBeforeOpen)
    return createElement('div', null, [
      createElement(ComposerPlusPopover, {
        key: 'popover',
        controller,
        attachmentsEnabled,
        pluginsEnabled,
        availablePluginRows: () => rows,
        selectPluginCapability: selectPluginCapability as never,
        onPickAttachment: onPickAttachment as never,
      }),
      createElement(ComposerPlusTrigger, { key: 'trigger', controller, disabled: composerDisabled }),
    ])
  }

  function render(overrides: { attachmentsEnabled?: boolean; pluginsEnabled?: boolean; composerDisabled?: boolean } = {}) {
    act(() => {
      root.render(createElement(Harness, overrides))
    })
  }

  const trigger = () => container.querySelector<HTMLButtonElement>('.quickforge-plus-inline')
  const popover = () => document.body.querySelector<HTMLElement>('.quickforge-plus-popover')
  const items = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('.quickforge-plus-popover-item'))

  function open() {
    act(() => {
      trigger()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })
  }

  it('renders the trigger with menu semantics', () => {
    render()

    const button = trigger()!
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-label')).toBe('composerAddMenu')
    expect(popover()).toBeNull()
  })

  it('opens the main view on pointerdown and closes on a second press', () => {
    render()
    open()

    expect(trigger()!.getAttribute('aria-expanded')).toBe('true')
    expect(popover()).not.toBeNull()
    expect(popover()!.getAttribute('role')).toBe('menu')
    expect(document.body.querySelector('.quickforge-plus-popover-header')!.textContent).toBe('composerAddMenu')
    expect(items().map((item) => item.textContent)).toEqual([
      'composerAddAttachment',
      'composerAddPlugins',
    ])
    expect(onBeforeOpen).toHaveBeenCalledTimes(1)

    open()
    expect(popover()).toBeNull()
  })

  it('offers only attach when plugins are unavailable', () => {
    render({ pluginsEnabled: false })
    open()

    expect(items()).toHaveLength(1)
    expect(items()[0].textContent).toBe('composerAddAttachment')
  })

  it('offers no rows at all when attachments are off and no plugins exist', () => {
    render({ attachmentsEnabled: false, pluginsEnabled: false })
    open()

    expect(popover()).not.toBeNull()
    expect(items()).toHaveLength(0)
  })

  it('opens the file picker from the attach row and closes', () => {
    render()
    open()

    act(() => {
      items()[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    expect(onPickAttachment).toHaveBeenCalledTimes(1)
    expect(popover()).toBeNull()
  })

  it('switches to the plugins view, lists rows and goes back', () => {
    render()
    open()

    act(() => {
      items()[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })
    expect(document.body.querySelector('.quickforge-plus-popover-header')!.textContent).toBe('composerAddPlugins')
    const pluginItems = items()
    expect(pluginItems[0].className).toContain('quickforge-plus-popover-back')
    expect(pluginItems).toHaveLength(2)
    expect(pluginItems[1].dataset.quickforgePluginName).toBe('pdf-tools')
    expect(pluginItems[1].querySelector('.quickforge-plus-popover-item-label')!.textContent).toBe('PDF Tools')
    expect(pluginItems[1].querySelector('.quickforge-plus-popover-item-description')!.textContent).toBe('Work with PDFs')

    act(() => {
      pluginItems[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })
    expect(document.body.querySelector('.quickforge-plus-popover-header')!.textContent).toBe('composerAddMenu')
  })

  it('selects a plugin capability and closes', () => {
    render()
    open()
    act(() => {
      items()[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    act(() => {
      items()[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    expect(selectPluginCapability).toHaveBeenCalledWith('pdf-tools')
    expect(popover()).toBeNull()
  })

  it('renders the trigger in its disabled state and ignores presses', () => {
    render({ composerDisabled: true })

    expect(trigger()!.disabled).toBe(true)
    open()
    expect(trigger()!.getAttribute('aria-expanded')).toBe('false')
    expect(popover()).toBeNull()
  })

  it('dismisses on an outside pointerdown but not on an inside one', () => {
    render()
    open()

    act(() => {
      popover()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(popover()).not.toBeNull()

    act(() => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    })
    expect(popover()).toBeNull()
  })

  it('portals the popover directly into document.body outside the composer container', () => {
    render()
    open()

    const menu = popover()!
    expect(menu.parentElement).toBe(document.body)
    expect(container.contains(menu)).toBe(false)
  })

  it('supports keyboard opening, arrow navigation, Enter selection and Escape closing', () => {
    render()

    act(() => {
      trigger()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(popover()).not.toBeNull()

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(items()[0])

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(items()[1])

    act(() => {
      items()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(document.body.querySelector('.quickforge-plus-popover-header')!.textContent).toBe('composerAddPlugins')

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(popover()).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('opens below the trigger in centered new-chat layouts and flips above at the bottom dock', () => {
    const centered = positionPlusPopover(
      { left: 320, top: 440, bottom: 472, width: 32 },
      130,
      { width: 1280, height: 800 },
    )
    expect(centered.placement).toBe('bottom')
    expect(centered.top).toBe(480)
    expect(centered.left).toBe(320)

    const bottomDock = positionPlusPopover(
      { left: 320, top: 740, bottom: 772, width: 32 },
      130,
      { width: 1280, height: 800 },
    )
    expect(bottomDock.placement).toBe('top')
    expect(bottomDock.top).toBe(740 - 130 - 8)
    expect(bottomDock.left).toBe(320)
  })
})
