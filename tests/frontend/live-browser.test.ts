// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import { createBrowserStreamClient, type LiveBrowserState } from '@/lib/browser-stream-client'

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
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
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

describe('createBrowserStreamClient', () => {
  beforeEach(() => {
    FakeBrowserWebSocket.instances = []
  })

  it('queues viewport/navigate before open, flushes on open, forwards frame format, and closes cleanly on disconnect', () => {
    const states: LiveBrowserState[] = []
    const frames: Array<{ data: string; format?: string }> = []
    const client = createBrowserStreamClient({
      wsUrl: 'ws://127.0.0.1:5176/api/browser/stream',
      WebSocketImpl: FakeBrowserWebSocket as unknown as typeof WebSocket,
      onState: (state) => states.push(state),
      onFrame: (frame) => frames.push(frame),
    })

    client.connect()
    client.setViewport(900, 600, 2)
    client.navigate('http://localhost:3000/')

    const ws = FakeBrowserWebSocket.instances[0]
    expect(ws.sent).toHaveLength(0)

    ws.open()
    expect(ws.sent).toEqual([
      { type: 'viewport', width: 900, height: 600, deviceScaleFactor: 2 },
      { type: 'navigate', url: 'http://localhost:3000/' },
    ])

    ws.receive({ type: 'state', state: makeState({ url: 'http://localhost:3000/' }) })
    expect(states[0]?.url).toBe('http://localhost:3000/')

    ws.receive({ type: 'frame', format: 'png', data: 'ZmFrZS1wbmc=' })
    expect(frames[0]).toMatchObject({ format: 'png', data: 'ZmFrZS1wbmc=' })

    client.disconnect()
    expect(ws.closed).toBe(true)
  })
})

describe('WebPreviewContent unified live CDP browser', () => {
  let container: HTMLDivElement
  let root: Root
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    FakeBrowserWebSocket.instances = []
    globalThis.WebSocket = FakeBrowserWebSocket as unknown as typeof WebSocket
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.WebSocket = originalWebSocket
    vi.restoreAllMocks()
  })

  it('renders live canvas viewport, preserves in-progress address bar edits, ignores stale late states, and disconnects on unmount', async () => {
    const onUrlChange = vi.fn()

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://old.example/',
        onUrlChange,
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    expect(ws).toBeDefined()
    expect(container.querySelector('[data-live-browser-viewport="true"]')).not.toBeNull()
    expect(container.querySelector('canvas')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()

    await act(async () => {
      ws.open()
      ws.receive({
        type: 'state',
        state: makeState({
          url: 'https://old.example/',
          activeAction: { tool: 'click', label: 'Clicking element' },
        }),
      })
      ws.receive({
        type: 'highlight',
        x: 200,
        y: 150,
        viewportWidth: 1000,
        viewportHeight: 500,
        kind: 'click',
      })
    })

    expect(container.textContent).toContain('Clicking element')
    expect(container.querySelector('[data-live-browser-highlight="click"]')).not.toBeNull()

    const input = container.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      input.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'localhost:3000/typing')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({ url: 'https://background-push.example/' }),
      })
    })
    expect(input.value).toBe('localhost:3000/typing')

    const form = container.querySelector<HTMLFormElement>('form')!
    await act(async () => {
      input.blur()
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(ws.sent.some((m) => m.type === 'navigate' && m.url === 'http://localhost:3000/typing')).toBe(true)

    onUrlChange.mockClear()
    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({ url: 'https://old.example/' }),
      })
    })
    expect(onUrlChange).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
    expect(ws.closed).toBe(true)
  })

  it('falls back to standard iframe preview when no Chromium browser is available', async () => {
    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://example.com/',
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
          unavailableReason: 'No Chromium-based browser was found.',
        }),
      })
    })

    expect(container.querySelector('[data-live-browser-viewport="true"]')).toBeNull()
    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.textContent).toContain('No Chromium-based browser was found.')
  })
})
