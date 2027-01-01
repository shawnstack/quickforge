// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MessageEditor } from '../../src/components/chat/surface/MessageEditor'
import { createComposerStore } from '../../src/components/chat/surface/composer-store'

const overlaysCss = readFileSync(
  resolve(process.cwd(), 'src/styles/chat/composer-overlays.css'),
  'utf8',
)
const startupServicesSource = readFileSync(
  resolve(process.cwd(), 'server/bootstrap/startup-services.mjs'),
  'utf8',
)

function mountEditor(props: Partial<Parameters<typeof MessageEditor>[0]> = {}) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  const store = props.store ?? createComposerStore()
  const render = (nextProps: Partial<Parameters<typeof MessageEditor>[0]> = {}) => {
    act(() => {
      root.render(createElement(MessageEditor, {
        store,
        inlinePrediction: { signature: '1:a1', text: '跑下测试看看' },
        ...props,
        ...nextProps,
      }))
    })
  }
  render()
  return {
    container,
    store,
    render,
    unmount() {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('ComposerTextarea inline prediction DOM behavior', () => {
  const originalResizeObserver = globalThis.ResizeObserver
  const originalMatchMedia = window.matchMedia

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver
    window.matchMedia = originalMatchMedia
    vi.restoreAllMocks()
  })

  it('hides the ghost overlay when .quickforge-context-chips is inserted and restores it when removed', async () => {
    const mounted = mountEditor()
    try {
      expect(mounted.container.querySelector('.quickforge-inline-prediction-overlay')).not.toBeNull()
      const textarea = mounted.container.querySelector('textarea')!
      const inputCard = textarea.parentElement!

      const chips = document.createElement('div')
      chips.className = 'quickforge-context-chips'
      await act(async () => {
        inputCard.insertBefore(chips, textarea)
        await Promise.resolve()
      })
      expect(mounted.container.querySelector('.quickforge-inline-prediction-overlay')).toBeNull()

      await act(async () => {
        chips.remove()
        await Promise.resolve()
      })
      expect(mounted.container.querySelector('.quickforge-inline-prediction-overlay')).not.toBeNull()
    } finally {
      mounted.unmount()
    }
  })

  it('hides ghost suffix and ignores Tab when caret is not at the end of non-empty matching input', () => {
    const onAccept = vi.fn()
    const mounted = mountEditor({ onAcceptInlinePrediction: onAccept })
    try {
      const textarea = mounted.container.querySelector('textarea')!
      act(() => {
        mounted.store.setText('跑下')
      })
      expect(mounted.container.querySelector('.quickforge-inline-prediction-suffix')?.textContent).toBe('测试看看')

      act(() => {
        textarea.focus()
        textarea.setSelectionRange(1, 1)
        document.dispatchEvent(new Event('selectionchange'))
      })
      expect(mounted.container.querySelector('.quickforge-inline-prediction-overlay')).toBeNull()

      act(() => {
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      expect(onAccept).not.toHaveBeenCalled()
      expect(mounted.store.getText()).toBe('跑下')

      act(() => {
        textarea.setSelectionRange(2, 2)
        textarea.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
      })
      expect(mounted.container.querySelector('.quickforge-inline-prediction-suffix')?.textContent).toBe('测试看看')

      act(() => {
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      expect(onAccept).toHaveBeenCalledWith('1:a1')
      expect(mounted.store.getText()).toBe('跑下测试看看')
    } finally {
      mounted.unmount()
    }
  })

  it('does not recreate ResizeObserver on each matching prefix keystroke', () => {
    const constructed = vi.fn()
    const disconnected = vi.fn()
    class FakeResizeObserver {
      constructor() { constructed() }
      observe() {}
      disconnect() { disconnected() }
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver

    const mounted = mountEditor()
    try {
      expect(constructed).toHaveBeenCalledTimes(1)
      expect(disconnected).toHaveBeenCalledTimes(0)

      act(() => mounted.store.setText('跑'))
      act(() => mounted.store.setText('跑下'))
      act(() => mounted.store.setText('跑下测'))

      expect(constructed).toHaveBeenCalledTimes(1)
      expect(disconnected).toHaveBeenCalledTimes(0)
    } finally {
      mounted.unmount()
    }
    expect(disconnected).toHaveBeenCalledTimes(1)
  })

  it('does not rebind document selectionchange on every non-empty keystroke while inline prediction is active', () => {
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const countSelectionChange = (spy: typeof addSpy) =>
      spy.mock.calls.filter(([type]) => type === 'selectionchange').length

    const mounted = mountEditor()
    try {
      expect(countSelectionChange(addSpy)).toBe(0)
      expect(countSelectionChange(removeSpy)).toBe(0)

      act(() => mounted.store.setText('跑'))
      expect(countSelectionChange(addSpy)).toBe(1)
      expect(countSelectionChange(removeSpy)).toBe(0)

      act(() => mounted.store.setText('跑下'))
      act(() => mounted.store.setText('跑下测'))
      act(() => mounted.store.setText('跑下测试'))

      expect(countSelectionChange(addSpy)).toBe(1)
      expect(countSelectionChange(removeSpy)).toBe(0)
    } finally {
      mounted.unmount()
    }
    expect(countSelectionChange(removeSpy)).toBe(1)
  })

  it('renders a clickable Tab button on touch mobile and a non-interactive span on desktop', () => {
    const onAcceptDesktop = vi.fn()
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    const desktop = mountEditor({ onAcceptInlinePrediction: onAcceptDesktop })
    try {
      const kbd = desktop.container.querySelector('.quickforge-inline-prediction-kbd')
      expect(kbd?.tagName).toBe('SPAN')
    } finally {
      desktop.unmount()
    }

    const onAcceptMobile = vi.fn()
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    const mobile = mountEditor({ onAcceptInlinePrediction: onAcceptMobile })
    try {
      const overlay = mobile.container.querySelector<HTMLElement>('.quickforge-inline-prediction-overlay')
      expect(overlay?.dataset.mobilePrediction).toBe('true')
      expect(overlay?.dataset.empty).toBe('true')
      const btn = mobile.container.querySelector<HTMLButtonElement>('button.quickforge-inline-prediction-kbd--touch')
      expect(btn).not.toBeNull()
      expect(btn?.textContent).not.toBe('Tab')
      act(() => {
        btn!.click()
      })
      expect(onAcceptMobile).toHaveBeenCalledWith('1:a1')
      expect(mobile.store.getText()).toBe('跑下测试看看')
    } finally {
      mobile.unmount()
    }
  })

  it('accepts inline prediction on mobile double-tap and double-click without hijacking desktop dblclick or drags', () => {
    const dispatchPointer = (el: HTMLElement, type: 'pointerdown' | 'pointerup', x: number, y: number, pointerType = 'touch') => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
      Object.defineProperty(event, 'pointerType', { value: pointerType })
      el.dispatchEvent(event)
      return event
    }

    // Mobile double-tap via touch pointer events (and ignores trailing dblclick deduplication)
    const onAcceptTouch = vi.fn()
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    const touchMounted = mountEditor({ onAcceptInlinePrediction: onAcceptTouch })
    try {
      const textarea = touchMounted.container.querySelector('textarea')!
      // A drag gesture (> 24px) does not arm double-tap
      act(() => {
        dispatchPointer(textarea, 'pointerdown', 100, 100)
        dispatchPointer(textarea, 'pointerup', 140, 100)
        dispatchPointer(textarea, 'pointerdown', 140, 100)
        dispatchPointer(textarea, 'pointerup', 140, 100)
      })
      expect(onAcceptTouch).not.toHaveBeenCalled()

      // Two quick taps within threshold accept immediately
      act(() => {
        dispatchPointer(textarea, 'pointerdown', 140, 100)
        dispatchPointer(textarea, 'pointerup', 142, 101)
      })
      expect(onAcceptTouch).toHaveBeenCalledTimes(1)
      expect(onAcceptTouch).toHaveBeenCalledWith('1:a1')
      expect(touchMounted.store.getText()).toBe('跑下测试看看')

      // Trailing synthetic dblclick within dedup window does not fire a second time
      act(() => {
        textarea.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
      })
      expect(onAcceptTouch).toHaveBeenCalledTimes(1)
    } finally {
      touchMounted.unmount()
    }

    // Mobile dblclick fallback (e.g. narrow H5 with mouse)
    const onAcceptDblClick = vi.fn()
    const dblMounted = mountEditor({ onAcceptInlinePrediction: onAcceptDblClick })
    try {
      const textarea = dblMounted.container.querySelector('textarea')!
      act(() => {
        textarea.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
      })
      expect(onAcceptDblClick).toHaveBeenCalledWith('1:a1')
      expect(dblMounted.store.getText()).toBe('跑下测试看看')
    } finally {
      dblMounted.unmount()
    }

    // Desktop dblclick stays native and does not accept prediction
    const onAcceptDesktop = vi.fn()
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    const desktopMounted = mountEditor({ onAcceptInlinePrediction: onAcceptDesktop })
    try {
      const textarea = desktopMounted.container.querySelector('textarea')!
      act(() => {
        textarea.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
      })
      expect(onAcceptDesktop).not.toHaveBeenCalled()
      expect(desktopMounted.store.getText()).toBe('')
    } finally {
      desktopMounted.unmount()
    }
  })

  it('uses pre-wrap mirroring CSS and warms next-intents settings on server startup', () => {
    expect(overlaysCss).toContain('white-space: pre-wrap;')
    expect(overlaysCss).toContain('overflow-wrap: break-word;')
    expect(startupServicesSource).toContain("timedStartupStep('next-intents-settings', () => readNextIntentsSettings())")
  })
})
