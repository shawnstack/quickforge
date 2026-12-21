// @vitest-environment jsdom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { publishPinnedSummaryLeft, readPinnedSummaryLeft, subscribePinnedSummaryLeft } from '../../src/lib/pinned-summary-content-inset'
import { usePinnedSummaryContentInset } from '../../src/components/chat/surface/usePinnedSummaryContentInset'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Harness({ enabled = true }: { enabled?: boolean }) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  usePinnedSummaryContentInset({ panelRef, enabled })
  // eslint-disable-next-line react-hooks/refs -- 测试夹具只把 ref 对象交给元素，不在渲染期读取 current。
  return createElement('div', { ref: panelRef, 'data-testid': 'panel' })
}

function renderPanel(enabled = true): { container: HTMLElement; unmount: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  act(() => { root.render(createElement(Harness, { enabled })) })
  return {
    container: host.querySelector('[data-testid="panel"]') as HTMLElement,
    unmount: () => {
      act(() => { root.unmount() })
      host.remove()
    },
  }
}

function layoutPanel(panel: HTMLElement, left: number, width: number) {
  panel.getBoundingClientRect = () => ({ left, width, right: left + width, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
}

describe('pinned summary content reservation protocol', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-quickforge-pinned-summary')
    document.documentElement.style.removeProperty('--quickforge-pinned-summary-left')
    publishPinnedSummaryLeft(null)
  })

  afterEach(() => {
    publishPinnedSummaryLeft(null)
  })

  it('publishes the widget left edge and notifies subscribers synchronously', () => {
    const seen: Array<number | null> = []
    const unsubscribe = subscribePinnedSummaryLeft((left) => seen.push(left))
    publishPinnedSummaryLeft(940.4)
    expect(seen).toEqual([null, 940])
    expect(document.documentElement.getAttribute('data-quickforge-pinned-summary')).toBe('panel')
    expect(document.documentElement.style.getPropertyValue('--quickforge-pinned-summary-left')).toBe('940px')
    expect(readPinnedSummaryLeft()).toBe(940)
    unsubscribe()
  })

  it('lets a late subscriber read the already published value', () => {
    publishPinnedSummaryLeft(700)
    const seen: Array<number | null> = []
    const unsubscribe = subscribePinnedSummaryLeft((left) => seen.push(left))
    expect(seen).toEqual([700])
    unsubscribe()
  })

  it('does not notify twice for the same left edge and withdraws on null', () => {
    const seen: Array<number | null> = []
    const unsubscribe = subscribePinnedSummaryLeft((left) => seen.push(left))
    publishPinnedSummaryLeft(500)
    publishPinnedSummaryLeft(500.2)
    publishPinnedSummaryLeft(null)
    expect(seen).toEqual([null, 500, null])
    expect(document.documentElement.hasAttribute('data-quickforge-pinned-summary')).toBe(false)
    unsubscribe()
  })

  it('stops notifying after unsubscribe', () => {
    const seen: Array<number | null> = []
    const unsubscribe = subscribePinnedSummaryLeft((left) => seen.push(left))
    unsubscribe()
    publishPinnedSummaryLeft(300)
    expect(seen).toEqual([null])
  })
})

describe('usePinnedSummaryContentInset', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-quickforge-pinned-summary')
    document.documentElement.style.removeProperty('--quickforge-pinned-summary-left')
    publishPinnedSummaryLeft(null)
  })

  afterEach(() => {
    publishPinnedSummaryLeft(null)
  })

  it('uses the default 72rem column before the CSS variable is available', () => {
    const { container, unmount } = renderPanel()
    layoutPanel(container, 0, 1440)
    act(() => { publishPinnedSummaryLeft(1200) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('216px')
    unmount()
  })

  it('reserves twice the overlap for a standard column and clears it when withdrawn', () => {
    const { container, unmount } = renderPanel()
    container.style.setProperty('--quickforge-chat-content-max-width', '56rem')
    layoutPanel(container, 0, 1280)
    act(() => { publishPinnedSummaryLeft(1280 - 12 - 328) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('320px')
    expect(container.getAttribute('data-pinned-summary-reserve')).toBe('true')
    act(() => { publishPinnedSummaryLeft(null) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('')
    expect(container.hasAttribute('data-pinned-summary-reserve')).toBe(false)
    unmount()
  })

  it('keeps whatever was published last when the left edge changes twice in a row', () => {
    const { container, unmount } = renderPanel()
    container.style.setProperty('--quickforge-chat-content-max-width', '56rem')
    layoutPanel(container, 0, 1280)
    act(() => { publishPinnedSummaryLeft(1000) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('200px')
    act(() => { publishPinnedSummaryLeft(860) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('416px')
    act(() => { publishPinnedSummaryLeft(1000) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('200px')
    unmount()
  })

  it('reserves nothing on a wide panel whose column already clears the widget', () => {
    const { container, unmount } = renderPanel()
    layoutPanel(container, 260, 1920)
    act(() => { publishPinnedSummaryLeft(1840) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('')
    expect(container.hasAttribute('data-pinned-summary-reserve')).toBe(false)
    unmount()
  })

  it('converts a rem column max width to pixels before solving', () => {
    const { container, unmount } = renderPanel()
    document.documentElement.style.fontSize = '20px'
    container.style.setProperty('--quickforge-chat-content-max-width', '56rem')
    layoutPanel(container, 0, 1280)
    act(() => { publishPinnedSummaryLeft(1280 - 12 - 328) })
    expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('336px')
    document.documentElement.style.fontSize = ''
    unmount()
  })

  it('clears the reservation on unmount and when the surface is disabled', () => {
    const first = renderPanel()
    layoutPanel(first.container, 0, 1280)
    act(() => { publishPinnedSummaryLeft(940) })
    expect(first.container.getAttribute('data-pinned-summary-reserve')).toBe('true')
    first.unmount()
    expect(first.container.hasAttribute('data-pinned-summary-reserve')).toBe(false)

    const second = renderPanel(false)
    act(() => { publishPinnedSummaryLeft(940) })
    expect(second.container.hasAttribute('data-pinned-summary-reserve')).toBe(false)
    second.unmount()
  })

  it('observes the panel itself so a previously hidden surface re-solves once it becomes visible', () => {
    const observed = new Map<object, Set<Element>>()
    const callbacks: ResizeObserverCallback[] = []
    const OriginalObserver = globalThis.ResizeObserver
    class TrackingObserver {
      private readonly targets = new Set<Element>()
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback)
        observed.set(this, this.targets)
      }
      observe(target: Element) { this.targets.add(target) }
      disconnect() { this.targets.clear() }
    }
    globalThis.ResizeObserver = TrackingObserver as unknown as typeof ResizeObserver

    try {
      const { container, unmount } = renderPanel()
      layoutPanel(container, 0, 0)
      act(() => { publishPinnedSummaryLeft(940) })
      expect(container.hasAttribute('data-pinned-summary-reserve')).toBe(false)

      layoutPanel(container, 0, 1280)
      const owners = [...observed.entries()].filter(([, targets]) => targets.has(container))
      expect(owners, 'the panel must be observed, otherwise a hidden surface never re-solves').toHaveLength(1)
      const entry = [{ target: container, contentRect: { width: 1280 } as DOMRectReadOnly }] as unknown as ResizeObserverEntry[]
      act(() => {
        for (const [owner] of owners) {
          callbacks[[...observed.keys()].indexOf(owner)](entry, owner as unknown as ResizeObserver)
        }
      })
      expect(container.style.getPropertyValue('--quickforge-pinned-summary-content-inset')).toBe('336px')
      expect(container.getAttribute('data-pinned-summary-reserve')).toBe('true')
      unmount()
    } finally {
      globalThis.ResizeObserver = OriginalObserver
    }
  })
})
