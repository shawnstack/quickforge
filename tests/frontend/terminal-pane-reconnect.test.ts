// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type DataListener = (data: string) => void

const terminalState = vi.hoisted(() => {
  const listeners = new Set<DataListener>()
  const write = vi.fn()
  const writeln = vi.fn()
  const focus = vi.fn()
  const dispose = vi.fn(() => {
    listeners.clear()
  })
  const open = vi.fn()
  const loadAddon = vi.fn()
  const onData = vi.fn((listener: DataListener) => {
    listeners.add(listener)
    return {
      dispose: () => {
        listeners.delete(listener)
      },
    }
  })

  return {
    listeners,
    write,
    writeln,
    focus,
    dispose,
    open,
    loadAddon,
    onData,
    reset() {
      listeners.clear()
      write.mockReset()
      writeln.mockReset()
      focus.mockReset()
      dispose.mockReset()
      dispose.mockImplementation(() => {
        listeners.clear()
      })
      open.mockReset()
      loadAddon.mockReset()
      onData.mockReset()
      onData.mockImplementation((listener: DataListener) => {
        listeners.add(listener)
        return {
          dispose: () => {
            listeners.delete(listener)
          },
        }
      })
    },
    triggerData(data: string) {
      for (const listener of [...listeners]) {
        listener(data)
      }
    },
  }
})

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    write = terminalState.write
    writeln = terminalState.writeln
    focus = terminalState.focus
    dispose = terminalState.dispose
    open = terminalState.open
    loadAddon = terminalState.loadAddon
    onData = terminalState.onData
  },
}))

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit = vi.fn()
  },
}))

vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('@/lib/backend-url', () => ({ getWebSocketBaseUrl: () => 'ws://localhost:3000' }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/font-size-settings', () => ({
  FONT_SIZE_SETTINGS_CHANGED_EVENT: 'quickforge-font-size-changed',
  getTerminalFontMetrics: () => ({ fontSize: 13, lineHeight: 1.4 }),
}))
vi.mock('@/hooks/useAppTheme', () => ({ useAppTheme: () => 'light' }))

import { TerminalPane } from '../../src/components/terminal/TerminalPane'
import type { TerminalConnectionState } from '../../src/components/terminal/terminal-connection'
import type { TerminalSession } from '../../src/components/terminal/terminal-types'

class MockWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: MockWebSocket[] = []

  readonly url: string
  readyState = MockWebSocket.CONNECTING
  sent: string[] = []
  closeCalls = 0
  private listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  send(payload: string) {
    this.sent.push(payload)
  }

  close() {
    this.closeCalls += 1
    this.readyState = MockWebSocket.CLOSED
  }

  emit(type: string, event: unknown = {}) {
    if (type === 'open') this.readyState = MockWebSocket.OPEN
    if (type === 'close') this.readyState = MockWebSocket.CLOSED
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event)
    }
  }

  emitMessage(payload: unknown) {
    this.emit('message', { data: JSON.stringify(payload) })
  }
}

class MockResizeObserver {
  observe() {}
  disconnect() {}
}

describe('TerminalPane reconnect websocket isolation', () => {
  let container: HTMLDivElement
  let root: Root
  let originalWebSocket: typeof WebSocket
  let originalResizeObserver: typeof ResizeObserver
  let onReady: ReturnType<typeof vi.fn<(sessionId: string) => void>>
  let onExited: ReturnType<typeof vi.fn<(sessionId: string) => void>>
  let onConnectionError: ReturnType<typeof vi.fn<(sessionId: string, message?: string) => void>>
  let onConnectionState: ReturnType<typeof vi.fn<(sessionId: string, state: TerminalConnectionState) => void>>

  const session: TerminalSession = {
    id: 'term-1',
    title: 'Shell',
    cwd: '/workspace',
    shell: '/bin/sh',
    createdAt: '2026-12-16T00:00:00.000Z',
    status: 'running',
  }

  beforeEach(() => {
    vi.useFakeTimers()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    terminalState.reset()
    MockWebSocket.instances = []
    originalWebSocket = globalThis.WebSocket
    originalResizeObserver = globalThis.ResizeObserver
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    onReady = vi.fn<(sessionId: string) => void>()
    onExited = vi.fn<(sessionId: string) => void>()
    onConnectionError = vi.fn<(sessionId: string, message?: string) => void>()
    onConnectionState = vi.fn<(sessionId: string, state: TerminalConnectionState) => void>()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.WebSocket = originalWebSocket
    globalThis.ResizeObserver = originalResizeObserver
    vi.useRealTimers()
  })

  function renderPane() {
    act(() => {
      root.render(createElement(TerminalPane, {
        session,
        active: true,
        height: 300,
        retryKey: 0,
        onReady,
        onExited,
        onConnectionError,
        onConnectionState,
      }))
    })
  }

  it('keeps new connection keyboard input working when a delayed old close arrives', () => {
    renderPane()
    expect(MockWebSocket.instances).toHaveLength(1)
    const ws1 = MockWebSocket.instances[0]

    ws1.emit('open')
    ws1.emitMessage({ type: 'ready' })
    ws1.emit('error')

    vi.advanceTimersByTime(1000)
    expect(MockWebSocket.instances).toHaveLength(2)
    const ws2 = MockWebSocket.instances[1]

    ws2.emit('open')
    ws2.emitMessage({ type: 'ready' })

    ws1.emit('close')

    terminalState.triggerData('ls\r')
    expect(ws2.sent).toContain(JSON.stringify({ type: 'input', data: 'ls\r' }))
  })

  it('ignores stale output and exit frames from an old websocket without corrupting the active connection', () => {
    renderPane()
    const ws1 = MockWebSocket.instances[0]
    ws1.emit('open')
    ws1.emitMessage({ type: 'ready' })
    ws1.emit('error')

    vi.advanceTimersByTime(1000)
    const ws2 = MockWebSocket.instances[1]
    ws2.emit('open')
    ws2.emitMessage({ type: 'ready' })

    terminalState.write.mockClear()
    terminalState.writeln.mockClear()
    onExited.mockClear()
    onConnectionState.mockClear()

    ws1.emitMessage({ type: 'output', data: 'stale-output' })
    ws1.emitMessage({ type: 'exit', exitCode: 1 })
    ws1.emit('error')

    expect(terminalState.write).not.toHaveBeenCalledWith('stale-output')
    expect(onExited).not.toHaveBeenCalled()
    expect(onConnectionState).not.toHaveBeenCalledWith('term-1', { status: 'exited' })
    expect(MockWebSocket.instances).toHaveLength(2)

    ws2.emitMessage({ type: 'output', data: 'fresh-output' })
    expect(terminalState.write).toHaveBeenCalledWith('fresh-output')

    terminalState.triggerData('pwd\r')
    expect(ws2.sent).toContain(JSON.stringify({ type: 'input', data: 'pwd\r' }))
  })

  it('actively closes the old websocket when a retryable error frame triggers reconnect', () => {
    renderPane()
    const ws1 = MockWebSocket.instances[0]
    ws1.emit('open')
    ws1.emitMessage({ type: 'ready' })

    ws1.emitMessage({
      type: 'error',
      code: 'TERMINAL_CONNECTION_FAILED',
      retryable: true,
      message: 'temporary backend glitch',
    })

    expect(ws1.closeCalls).toBe(1)

    vi.advanceTimersByTime(1000)
    expect(MockWebSocket.instances).toHaveLength(2)
    const ws2 = MockWebSocket.instances[1]
    ws2.emit('open')
    ws2.emitMessage({ type: 'ready' })

    ws1.emit('close')
    terminalState.triggerData('echo ok\r')
    expect(ws2.sent).toContain(JSON.stringify({ type: 'input', data: 'echo ok\r' }))
  })
})
