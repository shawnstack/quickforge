// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import { computeCanvasStageSize } from '@/components/preview/web-preview-utils'
import { panelTabLabel, panelTabTitle } from '@/components/workspace/workspace-panel-tabs'
import { useAppEventBridges } from '@/hooks/useAppEventBridges'
import { createBrowserStreamClient, type LiveBrowserState } from '@/lib/browser-stream-client'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'
import { subscribeToAgentEvents } from '@/lib/server-agent'

const { agentEventListeners } = vi.hoisted(() => ({
  agentEventListeners: new Set<(event: Record<string, unknown>) => void>(),
}))

vi.mock('@/lib/server-agent', () => ({
  subscribeToAgentEvents: vi.fn((listener: (event: Record<string, unknown>) => void) => {
    agentEventListeners.add(listener)
    return () => agentEventListeners.delete(listener)
  }),
}))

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
    agentEventListeners.clear()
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

  it('releases the pending navigation guard after redirects and keeps syncing subsequent URLs', async () => {
    const onUrlChange = vi.fn()

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'https://start.example/',
        onUrlChange,
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    await act(async () => {
      ws.open()
      ws.receive({
        type: 'state',
        state: makeState({ url: 'https://start.example/', generation: 1, isLoading: false }),
      })
    })

    const input = container.querySelector<HTMLInputElement>('input')!
    const form = container.querySelector<HTMLFormElement>('form')!
    await act(async () => {
      input.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'http://app.example/go')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.blur()
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    onUrlChange.mockClear()
    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({ url: 'https://app.example/login', generation: 2, isLoading: false }),
      })
    })
    expect(onUrlChange).toHaveBeenCalledWith('https://app.example/login')

    onUrlChange.mockClear()
    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({ url: 'https://app.example/dashboard', generation: 3, isLoading: false }),
      })
    })
    expect(onUrlChange).toHaveBeenCalledWith('https://app.example/dashboard')
  })

  it('mounts live viewport immediately for agent-browser sessions without flashing empty state or sending reverse navigate', async () => {
    const onUrlChange = vi.fn()

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        browserSessionId: 'agent-browser:session-42',
        url: 'https://stale.example/',
        onUrlChange,
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    expect(ws.url).toContain('browserSessionId=agent-browser%3Asession-42')
    expect(container.querySelector('[data-live-browser-viewport="true"]')).not.toBeNull()
    expect(container.querySelector('[data-agent-browser-badge="true"]')).not.toBeNull()

    await act(async () => {
      ws.open()
    })
    expect(ws.sent.some((message) => message.type === 'navigate')).toBe(false)

    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({
          running: false,
          url: '',
          isLoading: false,
          activeAction: { tool: 'navigate', label: 'Navigating' },
        }),
      })
    })
    expect(container.querySelector('[data-live-browser-viewport="true"]')).not.toBeNull()
    expect(container.querySelector('[data-live-browser-action-pill="true"]')?.textContent).toContain('Navigating')

    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({
          running: true,
          url: 'https://live-agent.example/',
          activeAction: null,
        }),
      })
    })
    expect(onUrlChange).toHaveBeenCalledWith('https://live-agent.example/')
  })

  it('localizes activeAction pill and blocks accidental canvas input while AI is controlling', async () => {
    applyAppLanguageFromSnapshot('zh')

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        browserSessionId: 'agent-browser:session-zh',
        url: '',
        onUrlChange: vi.fn(),
      }))
    })

    const ws = FakeBrowserWebSocket.instances[0]
    const canvas = container.querySelector('canvas')!
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    })

    await act(async () => {
      ws.open()
      ws.receive({
        type: 'state',
        state: makeState({
          url: 'https://example.com/',
          activeAction: { tool: 'click', label: 'Clicking element' },
        }),
      })
    })

    expect(container.querySelector('[data-live-browser-action-pill="true"]')?.textContent).toContain('正在点击元素')
    expect(container.querySelector('[data-live-browser-viewport="true"]')?.getAttribute('data-ai-controlling')).toBe('true')

    ws.sent = []
    await act(async () => {
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 200, clientY: 150, button: 0 }))
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 200, clientY: 150, deltaY: 120 }))
    })
    expect(ws.sent.some((message) => message.type === 'mouse' || message.type === 'wheel')).toBe(false)

    await act(async () => {
      ws.receive({
        type: 'state',
        state: makeState({
          url: 'https://example.com/',
          activeAction: null,
        }),
      })
    })

    await act(async () => {
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 200, clientY: 150, button: 0 }))
    })
    expect(ws.sent.some((message) => message.type === 'mouse' && message.eventType === 'mousePressed')).toBe(true)
  })

  it('preserves logical aspect ratio when the panel is narrower than the clamped CDP viewport', () => {
    expect(computeCanvasStageSize(240, 600, 320, 600)).toEqual({ width: 240, height: 450 })
    expect(computeCanvasStageSize(800, 600, 800, 600)).toEqual({ width: 800, height: 600 })
    expect(computeCanvasStageSize(0, 600, 800, 600)).toBeNull()
  })

  it('unifies browser tab labels while distinguishing shared session browser in tooltip', () => {
    const userBlank = { id: 'browser-1', kind: 'browser' as const, url: '', browserSessionId: 'user-browser' }
    const agentBlank = { id: 'browser-2', kind: 'browser' as const, url: '', browserSessionId: 'agent-browser:s1' }
    const agentPage = { id: 'browser-3', kind: 'browser' as const, url: 'https://docs.example/guide', browserSessionId: 'agent-browser:s1' }

    expect(panelTabLabel(userBlank, 'proj')).toBe('Browser')
    expect(panelTabLabel(agentBlank, 'proj')).toBe('Browser')
    expect(panelTabTitle(agentBlank, 'Browser')).toBe('Shared with this chat — AI can view and act on this page')
    expect(panelTabTitle(agentPage, 'docs.example')).toBe('https://docs.example/guide · Shared with this chat — AI can view and act on this page')

    applyAppLanguageFromSnapshot('zh')
    expect(panelTabLabel(userBlank, 'proj')).toBe('浏览器')
    expect(panelTabLabel(agentBlank, 'proj')).toBe('浏览器')
    expect(panelTabTitle(agentPage, 'docs.example')).toBe('https://docs.example/guide · 与当前对话共享，AI 可查看并操作此页面')
  })

  it('auto-opens the AI browser tab once per agent turn without stealing focus on consecutive MCP tool calls', async () => {
    const requestWorkspaceInspector = vi.fn(() => true)
    const setArtifactPreviewOpen = vi.fn()

    function Harness() {
      useAppEventBridges({
        currentSessionId: 'session-1',
        currentToolProjectId: 'project-1',
        pinnedSummaryGoal: null,
        pinnedSummaryGoalSessionId: '',
        requestWorkspaceInspector,
        setArtifactPreviewOpen,
      })
      return null
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    expect(subscribeToAgentEvents).toHaveBeenCalled()
    for (const listener of agentEventListeners) {
      listener({ type: 'tool_execution_start', sessionId: 'session-1', toolName: 'mcp__browser__navigate' })
      listener({ type: 'tool_execution_start', sessionId: 'session-1', toolName: 'mcp__browser__snapshot' })
      listener({ type: 'tool_execution_start', sessionId: 'session-1', toolName: 'mcp__browser__click' })
    }

    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(1)
    expect(requestWorkspaceInspector).toHaveBeenCalledWith({
      projectId: 'project-1',
      kind: 'browser',
      browserSessionId: 'agent-browser:session-1',
      focusIfExisting: false,
    })

    for (const listener of agentEventListeners) {
      listener({ type: 'agent_end', sessionId: 'session-1' })
      listener({ type: 'tool_execution_start', sessionId: 'session-1', toolName: 'mcp__browser__navigate' })
    }
    expect(requestWorkspaceInspector).toHaveBeenCalledTimes(2)
  })

  it('forwards ASCII and Shift-shifted keys with text, preserves IME composition without clearing mid-input, and resets stuck IME state on blur', async () => {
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
        state: makeState({ url: 'https://example.com/' }),
      })
    })

    const canvas = container.querySelector('canvas')!
    const proxy = container.querySelector<HTMLTextAreaElement>('textarea')!
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}),
    })

    await act(async () => {
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 120, clientY: 90, button: 0 }))
    })
    expect(document.activeElement).toBe(proxy)

    // 1. 普通字符、Shift 大写与符号（@）及 Ctrl+A 均应准确转发
    ws.sent = []
    await act(async () => {
      proxy.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'A', code: 'KeyA', shiftKey: true, keyCode: 65 }))
      proxy.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'A', code: 'KeyA', shiftKey: true, keyCode: 65 }))
      proxy.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: '@', code: 'Digit2', shiftKey: true, keyCode: 50 }))
      proxy.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'a', code: 'KeyA', ctrlKey: true, keyCode: 65 }))
    })
    expect(ws.sent).toContainEqual(expect.objectContaining({ type: 'key', eventType: 'keyDown', key: 'A', text: 'A', modifiers: 8 }))
    expect(ws.sent).toContainEqual(expect.objectContaining({ type: 'key', eventType: 'keyUp', key: 'A', modifiers: 8 }))
    expect(ws.sent).toContainEqual(expect.objectContaining({ type: 'key', eventType: 'keyDown', key: '@', text: '@', modifiers: 8 }))
    expect(ws.sent).toContainEqual(expect.objectContaining({ type: 'key', eventType: 'rawKeyDown', key: 'a', modifiers: 2, commands: ['selectAll'] }))

    // 2. IME 组合期间触发 input 不得清空 textarea.value，直到 compositionend 才完整上屏
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    ws.sent = []
    await act(async () => {
      proxy.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      valueSetter?.call(proxy, 'ni')
      proxy.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(proxy.value).toBe('ni')
    expect(ws.sent).toHaveLength(0)

    await act(async () => {
      valueSetter?.call(proxy, '你好')
      proxy.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }))
    })
    expect(proxy.value).toBe('')
    expect(ws.sent).toEqual([{ type: 'insertText', text: '你好' }])

    // 3. IME 中途失焦（无 compositionend）必须复位状态，避免后续输入永久卡死
    ws.sent = []
    await act(async () => {
      proxy.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
      valueSetter?.call(proxy, 'zhong')
      proxy.dispatchEvent(new Event('input', { bubbles: true }))
      proxy.blur()
      proxy.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
    })
    expect(proxy.value).toBe('')

    await act(async () => {
      proxy.focus()
      proxy.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', code: 'KeyZ', keyCode: 90 }))
      // 非 ASCII 中文标点直出
      valueSetter?.call(proxy, '，')
      proxy.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(ws.sent).toContainEqual(expect.objectContaining({ type: 'key', eventType: 'keyDown', key: 'z', text: 'z' }))
    expect(ws.sent).toContainEqual({ type: 'insertText', text: '，' })
  })
})
