// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import {
  computeLiveStageLayout,
  computeTargetCdpViewport,
  pickRecommendedPresetWidth,
  readBrowserViewportPrefs,
  writeBrowserViewportPrefs,
} from '@/components/preview/web-preview-utils'
import type { LiveBrowserState } from '@/lib/browser-stream-client'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'

class FakeBrowserWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeBrowserWebSocket[] = []

  url: string
  readyState = FakeBrowserWebSocket.CONNECTING
  sent: Array<Record<string, unknown>> = []
  closed = false
  listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(url: string) {
    this.url = url
    FakeBrowserWebSocket.instances.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  emit(type: string, event: unknown = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }

  open() {
    this.readyState = FakeBrowserWebSocket.OPEN
    this.emit('open')
  }

  send(raw: string) {
    this.sent.push(JSON.parse(raw))
  }

  receive(payload: Record<string, unknown>) {
    this.emit('message', { data: JSON.stringify(payload) })
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.readyState = FakeBrowserWebSocket.CLOSED
    this.emit('close')
  }
}

function makeState(overrides: Partial<LiveBrowserState> = {}): LiveBrowserState {
  return {
    available: true,
    mode: 'launch',
    unavailableReason: null,
    running: true,
    url: 'https://example.com/',
    title: 'Example',
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    generation: 1,
    hasSnapshot: false,
    zoom: 100,
    viewportWidth: 1024,
    viewportHeight: 768,
    activeAction: null,
    error: null,
    ...overrides,
  }
}

describe('browser large-page viewport adaptation (plan D)', () => {
  let container: HTMLDivElement
  let root: Root
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    FakeBrowserWebSocket.instances = []
    window.localStorage.removeItem('quickforge_browserViewportPrefs_v1')
    globalThis.WebSocket = FakeBrowserWebSocket as unknown as typeof WebSocket
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    window.localStorage.removeItem('quickforge_browserViewportPrefs_v1')
    globalThis.WebSocket = originalWebSocket
    applyAppLanguageFromSnapshot('en')
    vi.restoreAllMocks()
  })

  it('computes target CDP viewports, stage scaling, preset recommendations, and persists prefs safely', () => {
    expect(computeTargetCdpViewport(560, 700, 'auto', 1440)).toEqual({ width: 560, height: 700 })
    expect(computeTargetCdpViewport(560, 700, 'fit', 1440)).toEqual({ width: 1440, height: 1800 })
    expect(computeTargetCdpViewport(560, 700, 'actual', 1440)).toEqual({ width: 1440, height: 700 })
    expect(computeTargetCdpViewport(40, 700, 'fit', 1440)).toBeNull()

    expect(computeLiveStageLayout({
      containerWidth: 544,
      containerHeight: 684,
      logicalWidth: 1440,
      logicalHeight: 1800,
      mode: 'fit',
    })).toMatchObject({
      stageWidth: 544,
      stageHeight: 680,
      scalePercent: 38,
      isOverflowingX: false,
      isOverflowingY: false,
    })

    expect(computeLiveStageLayout({
      containerWidth: 560,
      containerHeight: 700,
      logicalWidth: 1440,
      logicalHeight: 700,
      mode: 'actual',
    })).toMatchObject({
      stageWidth: 1440,
      stageHeight: 700,
      scalePercent: 100,
      isOverflowingX: true,
      isOverflowingY: false,
    })

    expect(pickRecommendedPresetWidth(1100)).toBe(1280)
    expect(pickRecommendedPresetWidth(1440)).toBe(1440)
    expect(pickRecommendedPresetWidth(1680)).toBe(1920)

    writeBrowserViewportPrefs({ mode: 'fit', presetWidth: 1920 })
    expect(readBrowserViewportPrefs()).toEqual({ mode: 'fit', presetWidth: 1920 })
    window.localStorage.setItem('quickforge_browserViewportPrefs_v1', '{bad json')
    expect(readBrowserViewportPrefs()).toEqual({ mode: 'auto', presetWidth: 1440 })
  })

  it('detects wide-page overflow in auto mode, supports one-click desktop fit, switches to 1:1 scrolling, and exposes space switcher', async () => {
    const onSelectMode = vi.fn()
    const protoRect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-live-browser-viewport') === 'true' || this.tagName === 'CANVAS') {
        return {
          x: 0, y: 0, left: 0, top: 0, right: 560, bottom: 700, width: 560, height: 700,
          toJSON: () => ({}),
        }
      }
      return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
    })

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://wide-dashboard.example/',
        onUrlChange: vi.fn(),
        layoutControl: {
          mode: 'normal',
          canWide: true,
          onSelectMode,
        },
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    await act(async () => {
      ws.open()
      ws.receive({
        type: 'state',
        state: makeState({
          url: 'https://wide-dashboard.example/',
          viewportWidth: 560,
          viewportHeight: 700,
          contentWidth: 1440,
        }),
      })
    })

    const wideButton = container.querySelector<HTMLButtonElement>('[data-browser-space-option="wide"]')
    expect(wideButton).not.toBeNull()
    await act(async () => {
      wideButton?.click()
    })
    expect(onSelectMode).toHaveBeenCalledWith('wide')

    const overflowToast = container.querySelector('[data-live-browser-overflow-toast="true"]')
    expect(overflowToast).not.toBeNull()
    expect(overflowToast?.textContent).toContain('+880px')

    ws.sent = []
    const fitBtn = container.querySelector<HTMLButtonElement>('[data-live-browser-overflow-fit="true"]')!
    await act(async () => {
      fitBtn.click()
    })
    expect(ws.sent).toContainEqual(expect.objectContaining({
      type: 'viewport',
      width: 1440,
      height: 1800,
    }))
    expect(container.querySelector('[data-live-browser-overflow-toast="true"]')).toBeNull()
    expect(container.querySelector('[data-browser-viewport-pill="true"]')?.getAttribute('data-viewport-mode')).toBe('fit')

    const pillBtn = container.querySelector<HTMLButtonElement>('[data-browser-viewport-pill="true"]')!
    await act(async () => {
      pillBtn.click()
    })
    expect(container.querySelector('[data-browser-viewport-popover="true"]')).not.toBeNull()

    ws.sent = []
    const actualBtn = container.querySelector<HTMLButtonElement>('[data-viewport-mode-option="actual"]')!
    await act(async () => {
      actualBtn.click()
    })
    expect(ws.sent).toContainEqual(expect.objectContaining({
      type: 'viewport',
      width: 1440,
      height: 700,
    }))

    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({
          url: 'https://wide-dashboard.example/',
          viewportWidth: 1440,
          viewportHeight: 700,
          contentWidth: 1440,
        }),
      })
    })
    const scrollHost = container.querySelector('[data-live-browser-scroll="true"]')
    expect(scrollHost?.className).toContain('overflow-auto')

    const canvas = container.querySelector('canvas')!
    ws.sent = []
    await act(async () => {
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 200, clientY: 200, deltaX: 120, deltaY: 0 }))
    })
    expect(ws.sent.some((m) => m.type === 'wheel')).toBe(false)

    await act(async () => {
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 200, clientY: 200, deltaX: 0, deltaY: 120 }))
    })
    expect(ws.sent.some((m) => m.type === 'wheel' && m.deltaY === 120)).toBe(true)

    protoRect.mockRestore()
  })

  it('applies desktop fit scaling to standard iframe fallback preview as well', async () => {
    writeBrowserViewportPrefs({ mode: 'fit', presetWidth: 1440 })
    const protoRect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-iframe-viewport-mode')) {
        return {
          x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 700, width: 600, height: 700,
          toJSON: () => ({}),
        }
      }
      return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
    })

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://fallback.example/',
        onUrlChange: vi.fn(),
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    await act(async () => {
      ws.open()
      ws.receive({
        type: 'state',
        state: makeState({
          available: false,
          mode: 'unavailable',
          running: false,
          unavailableReason: 'No Chromium found',
        }),
      })
    })

    const iframe = container.querySelector<HTMLIFrameElement>('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.style.width).toBe('1440px')
    expect(iframe?.style.transform).toMatch(/^scale\(0\./)

    protoRect.mockRestore()
  })

  it('keeps Side/Wide/Full tabs fixed at 3 options (disabling Wide when unavailable), preserves them on image preview, and anchors them in the right tail', async () => {
    const onSelectMode = vi.fn()

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://example.com/',
        onUrlChange: vi.fn(),
        layoutControl: {
          mode: 'normal',
          canWide: false,
          onSelectMode,
        },
      }))
    })

    const switcher = container.querySelector('[data-browser-space-switcher="true"]')
    const options = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-browser-space-option]'))
    expect(switcher).not.toBeNull()
    expect(options.map((btn) => btn.getAttribute('data-browser-space-option'))).toEqual(['normal', 'wide', 'fullscreen'])

    const wideBtn = options[1]!
    expect(wideBtn.disabled).toBe(true)
    expect(wideBtn.title).toBe('Window is too narrow for wide split view')
    await act(async () => {
      wideBtn.click()
    })
    expect(onSelectMode).not.toHaveBeenCalled()

    await act(async () => {
      options[2]!.click()
    })
    expect(onSelectMode).toHaveBeenCalledWith('fullscreen')

    // 确认分段 Tab 位于固定尾部集群内，排在视口胶囊之后，不受动态控件左右推移
    const tail = container.querySelector('[data-browser-toolbar-tail="true"]')
    const viewportPill = container.querySelector('[data-browser-viewport-pill="true"]')
    expect(tail?.contains(switcher!)).toBe(true)
    expect(Boolean(viewportPill && switcher && (viewportPill.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true)

    // 切到图片预览时仍保留固定三项空间切换 Tab
    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://example.com/diagram.png',
        onUrlChange: vi.fn(),
        layoutControl: {
          mode: 'normal',
          canWide: false,
          onSelectMode,
        },
      }))
    })
    const imageOptions = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-browser-space-option]'))
    expect(imageOptions.map((btn) => btn.getAttribute('data-browser-space-option'))).toEqual(['normal', 'wide', 'fullscreen'])
    expect(container.querySelector('[data-browser-viewport-pill="true"]')).toBeNull()
  })

  it('constrains flex ancestors with min-w-0 and overflow-hidden so actual 1:1 wide stage cannot stretch the top toolbar', async () => {
    writeBrowserViewportPrefs({ mode: 'actual', presetWidth: 1440 })

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://wide-dashboard.example/',
        onUrlChange: vi.fn(),
        layoutControl: {
          mode: 'normal',
          canWide: true,
          onSelectMode: vi.fn(),
        },
      }))
    })

    const previewRoot = container.querySelector<HTMLElement>('[data-web-preview-root="true"]')
    const viewport = container.querySelector<HTMLElement>('[data-live-browser-viewport="true"]')
    const scrollHost = container.querySelector<HTMLElement>('[data-live-browser-scroll="true"]')
    expect(previewRoot?.className).toContain('min-w-0')
    expect(viewport?.className).toContain('min-w-0')
    expect(viewport?.className).toContain('overflow-hidden')
    expect(scrollHost?.className).toContain('min-w-0')

    // 确认从 WebPreviewContent 根到 viewport 之间的所有中间 flex 包裹层都带 min-w-0，避免 flex min-width:auto 被 1440px 舞台撑开
    let cursor = viewport?.parentElement ?? null
    while (cursor && cursor !== previewRoot) {
      expect(cursor.className).toContain('min-w-0')
      cursor = cursor.parentElement
    }
  })
})
