import { readFileSync } from 'node:fs'
import { createEnv } from './helpers/chat-scroll-env'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createScrollSync } from '../../src/components/chat/scroll-sync'

const originalWindow = globalThis.window
const originalResizeObserver = globalThis.ResizeObserver

beforeEach(() => {
  vi.stubGlobal('window', {
    performance: { now: () => 1000 },
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  vi.stubGlobal('window', originalWindow)
  vi.stubGlobal('ResizeObserver', originalResizeObserver)
})

describe('scroll sync programmatic navigation', () => {
  it('keeps auto-scroll disabled when programmatic navigation reaches the top', () => {
    const env = createEnv()
    const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
    sync.setup()

    const end = sync.beginProgrammaticScroll()
    env.scrollContainer.scrollTop = 0
    env.dispatch('scroll')

    expect(sync.isEnabled).toBe(false)
    end()
  })

  it('respects the reading state on setup and when a resize arrives', () => {
    const env = createEnv()
    let following = false
    let resize: () => void = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe() {}
    })
    const sync = createScrollSync({ panel: env.panel, getFollowing: () => following, setAutoScroll: enabled => { following = enabled } })
    sync.setup()
    resize()
    expect(following).toBe(false)
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
    sync.enable()
    expect(following).toBe(true)
  })

  it('forwards the auto-scroll flag to the React ChatSurface handle', () => {
    const env = createEnv()
    const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
    sync.setup()

    expect(env.setAutoScroll).toHaveBeenCalledWith(true)

    env.dispatch('wheel', { deltaY: -1 } as Partial<WheelEvent>)
    env.scrollContainer.scrollTop = 0
    env.dispatch('scroll')

    expect(sync.isEnabled).toBe(false)
    expect(env.setAutoScroll).toHaveBeenLastCalledWith(false)
  })

  it('keeps smooth scrolling while the programmatic guard is active until completion', () => {
    const source = readFileSync(new URL('../../src/components/chat/turn-navigation.ts', import.meta.url), 'utf8')

    expect(source).toContain("behavior: 'smooth'")
    expect(source).toContain("addEventListener('scrollend'")
    expect(source).toMatch(/setTimeout\(settle,\s*900\)/)
    expect(source.indexOf('waitForScrollCompletion()')).toBeLessThan(source.indexOf("behavior: 'smooth'"))
  })

  it('does not re-enable auto-scroll while a programmatic jump passes near the bottom', () => {
    const env = createEnv()
    const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
    sync.setup()

    const end = sync.beginProgrammaticScroll()
    env.scrollContainer.scrollTop = 850
    env.dispatch('scroll')

    expect(sync.isEnabled).toBe(false)
    expect(env.setAutoScroll).toHaveBeenLastCalledWith(false)
    end()
  })

  it('pages at the bottom without re-arming the follow while newer turns are unmounted', () => {
    const env = createEnv()
    const onReachBottom = vi.fn()
    const sync = createScrollSync({
      panel: env.panel,
      setAutoScroll: env.setAutoScroll,
      canFollowTail: () => false,
      onReachBottom,
    })
    sync.setup()
    sync.disable()
    env.setAutoScroll.mockClear()

    env.scrollContainer.scrollTop = 900
    env.dispatch('scroll')

    expect(onReachBottom).toHaveBeenCalledTimes(1)
    expect(env.setAutoScroll).not.toHaveBeenCalledWith(true)
    expect(sync.isEnabled).toBe(false)
  })

  it('re-arms the follow once the window covers the tail', () => {
    const env = createEnv()
    const onReachBottom = vi.fn()
    const sync = createScrollSync({
      panel: env.panel,
      setAutoScroll: env.setAutoScroll,
      canFollowTail: () => true,
      onReachBottom,
    })
    sync.setup()
    sync.disable()
    env.setAutoScroll.mockClear()

    env.scrollContainer.scrollTop = 900
    env.dispatch('scroll')

    expect(onReachBottom).toHaveBeenCalledTimes(1)
    expect(env.setAutoScroll).toHaveBeenLastCalledWith(true)
  })

  describe('reading intent (fold disclosure toggles)', () => {
    it('detaches tail-following when a fold disclosure signals reading intent', () => {
      const env = createEnv()
      const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
      sync.setup()
      expect(sync.isEnabled).toBe(true)

      env.dispatchPanel('quickforge:reading-intent')

      expect(sync.isEnabled).toBe(false)
      expect(env.setAutoScroll).toHaveBeenLastCalledWith(false)
    })

    it('re-arms tail-following the usual way after a reading intent (scroll back within 10px)', () => {
      let now = 1000
      vi.stubGlobal('window', {
        performance: { now: () => now },
        requestAnimationFrame: vi.fn(() => 1),
        cancelAnimationFrame: vi.fn(),
      })
      const env = createEnv()
      const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
      sync.setup()

      env.dispatchPanel('quickforge:reading-intent')
      expect(sync.isEnabled).toBe(false)

      now = 9000
      env.scrollContainer.scrollTop = 895
      env.dispatch('scroll')
      expect(sync.isEnabled).toBe(true)
      expect(env.setAutoScroll).toHaveBeenLastCalledWith(true)
    })

    it('stops listening for reading intent after cleanup', () => {
      const env = createEnv()
      const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
      sync.setup()
      sync.cleanup()
      env.setAutoScroll.mockClear()

      env.dispatchPanel('quickforge:reading-intent')

      expect(env.setAutoScroll).not.toHaveBeenCalled()
    })
  })

  it('lets small upward steps accumulate across streaming frames, including the repin zone', () => {
    const env = createEnv()
    const frames = new Map<number, FrameRequestCallback>()
    let id = 0
    window.requestAnimationFrame = (fn) => { frames.set(++id, fn); return id }
    window.cancelAnimationFrame = (key) => { frames.delete(key) }
    const flush = () => {
      const pending = [...frames.values()]
      frames.clear()
      pending.forEach(fn => fn(0))
    }
    env.scrollContainer.scrollTop = 900
    let following = true
    const sync = createScrollSync({ panel: env.panel, getFollowing: () => following, setAutoScroll: value => { following = value } })
    sync.setup()
    flush()
    for (let step = 1; step <= 5; step++) {
      env.dispatch('wheel', { deltaY: -4 } as Partial<WheelEvent>)
      expect(following).toBe(false)
      env.scrollContainer.scrollTop -= 4
      env.dispatch('scroll')
      sync.scheduleScrollToBottom()
      flush()
      expect(env.scrollContainer.scrollTop).toBe(900 - 4 * step)
    }
    env.scrollContainer.scrollTop = 885
    env.dispatch('scroll')
    expect(following).toBe(false)
    env.scrollContainer.scrollTop = 895
    env.dispatch('scroll')
    expect(following).toBe(true)
  })

  it.each([[1, 10], [100, 501], [30, 20], [5, 20]])('pages when the last %ipx reach the top after %ims', (start, delay) => {
    let now = 0
    window.performance.now = () => now
    const env = createEnv()
    env.scrollContainer.scrollTop = start
    env.scrollContainer.scrollHeight = 100 + (start === 1 ? 900 : start)
    const onReachTop = vi.fn()
    const sync = createScrollSync({ panel: env.panel, onReachTop })
    sync.setup()
    env.dispatch('touchstart', { touches: [{ clientY: 50 }] } as unknown as TouchEvent)
    env.dispatch('touchmove', { touches: [{ clientY: 60 }] } as unknown as TouchEvent)
    now += delay
    env.scrollContainer.scrollTop = 0
    env.dispatch('scroll')
    env.dispatch('touchmove', { touches: [{ clientY: 70 }] } as unknown as TouchEvent)
    expect(onReachTop).toHaveBeenCalledTimes(1)
    expect(sync.isEnabled).toBe(false)
  })

  it('retries once per vertical touch at the top without scroll events and respects navigation', () => {
    const env = createEnv()
    env.scrollContainer.scrollTop = 0
    const onReachTop = vi.fn()
    const sync = createScrollSync({ panel: env.panel, onReachTop })
    sync.setup()
    const touch = (type: string, clientX: number, clientY: number) => env.dispatch(type, { touches: [{ clientX, clientY }] } as unknown as TouchEvent)
    const swipe = () => { touch('touchstart', 1, 10); touch('touchmove', 1, 15); touch('touchmove', 1, 20) }
    touch('touchstart', 1, 10)
    touch('touchmove', 40, 15)
    expect(sync.isEnabled).toBe(true)
    const end = sync.beginProgrammaticScroll()
    swipe()
    env.dispatch('wheel', { deltaY: -1 } as Partial<WheelEvent>)
    end()
    expect(onReachTop).not.toHaveBeenCalled()
    swipe()
    swipe()
    expect(onReachTop).toHaveBeenCalledTimes(2)
    env.dispatch('keydown', { key: 'PageUp' } as Partial<KeyboardEvent>)
    expect(onReachTop).toHaveBeenCalledTimes(3)
  })

  it('keeps following a short chat with no scroll range or history', () => {
    const env = createEnv()
    env.scrollContainer.scrollTop = 0
    env.scrollContainer.scrollHeight = env.scrollContainer.clientHeight
    const onReachTop = vi.fn()
    const sync = createScrollSync({ panel: env.panel, onReachTop, hasEarlier: () => false })
    sync.setup()
    env.dispatch('wheel', { deltaY: -1 } as Partial<WheelEvent>)
    expect(sync.isEnabled).toBe(true)
    expect(onReachTop).not.toHaveBeenCalled()
  })

  it('leaves scrollable tool content alone until it reaches its own top', () => {
    const env = createEnv()
    env.scrollContainer.scrollTop = 0
    const onReachTop = vi.fn()
    const sync = createScrollSync({ panel: env.panel, onReachTop })
    sync.setup()
    const target = { parentElement: env.scrollContainer, scrollTop: 5, clientHeight: 20, scrollHeight: 50 }
    const wheel = () => env.dispatch('wheel', { target, deltaY: -1 } as unknown as WheelEvent)
    wheel()
    expect(onReachTop).not.toHaveBeenCalled()
    expect(sync.isEnabled).toBe(true)
    target.scrollTop = 0
    wheel()
    expect(onReachTop).toHaveBeenCalledTimes(1)
  })

  it('re-arms tail-following as soon as the viewport is back within 10px of the tail', () => {
    let now = 1000
    vi.stubGlobal('window', {
      performance: { now: () => now },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    })
    const env = createEnv()
    const sync = createScrollSync({ panel: env.panel, setAutoScroll: env.setAutoScroll })
    sync.setup()

    env.dispatch('wheel', { deltaY: -1 } as Partial<WheelEvent>)
    env.scrollContainer.scrollTop = 0
    env.dispatch('scroll')
    expect(sync.isEnabled).toBe(false)

    now = 5000
    env.scrollContainer.scrollTop = 895
    env.dispatch('scroll')

    expect(sync.isEnabled).toBe(true)
    expect(env.setAutoScroll).toHaveBeenLastCalledWith(true)
  })
})

describe('scroll sync sent-message anchor', () => {
  const originalDocument = globalThis.document

  /**
   * Anchor-flavored environment. Default geometry: viewport 200px, content
   * 980px, the sent user message spans content offsets 900..980. The mock
   * keeps `getBoundingClientRect` consistent with scrollTop (messageDocTop
   * is the stable document-space offset) and exposes a mutable user-message
   * list so each test controls when the optimistic append lands in the DOM
   * (and which element holds the last slot).
   */
  function createAnchorEnv(options: { messageDocTop?: number } = {}) {
    let messageDocTop = options.messageDocTop ?? 900
    const listeners = new Map<string, EventListener>()
    let userMessages: { isConnected: boolean; detach: () => void; getBoundingClientRect: () => { top: number; height: number } }[] = []
    let spacerConnected = false
    const spacer = {
      style: { height: '' },
      get isConnected() { return spacerConnected },
      setAttribute: vi.fn(),
      remove: vi.fn(() => { spacerConnected = false }),
    }
    const column = { appendChild: vi.fn(() => { spacerConnected = true }) }
    const scrollContainer = {
      scrollTop: 0,
      scrollHeight: 980,
      clientHeight: 200,
      addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
      removeEventListener: vi.fn(),
      querySelector: vi.fn((selector: string) => (selector === '.max-w-3xl' ? column : null)),
      querySelectorAll: vi.fn((selector: string) => (selector === '.qf-user-message' ? [...userMessages] : [])),
      getBoundingClientRect: () => ({ top: 0 }),
    }
    const panelListeners = new Map<string, EventListener>()
    const panel = {
      querySelector: vi.fn((selector: string) => (selector === '.qf-scroll-container' ? scrollContainer : null)),
      addEventListener: vi.fn((type: string, listener: EventListener) => panelListeners.set(type, listener)),
      removeEventListener: vi.fn((type: string) => panelListeners.delete(type)),
    } as unknown as HTMLElement

    return {
      panel,
      scrollContainer,
      column,
      spacer,
      get userMessage() { return userMessages[userMessages.length - 1] },
      /** The optimistic user message commits into the DOM (a fresh node). */
      appendUserMessage() {
        let connected = true
        const message = {
          get isConnected() { return connected },
          detach() { connected = false },
          getBoundingClientRect: () => ({ top: messageDocTop - scrollContainer.scrollTop, height: 80 }),
        }
        userMessages = [...userMessages, message]
      },
      detachUserMessage() {
        userMessages[userMessages.length - 1]?.detach()
      },
      /** Simulate a layout shift above the message (e.g. fold re-fold). */
      shiftMessageDocTop(next: number) {
        messageDocTop = next
      },
      dispatch(type: string, event: Partial<Event> = {}) {
        listeners.get(type)?.(event as Event)
      },
    }
  }

  let env: ReturnType<typeof createAnchorEnv>
  let flushFrame: () => void
  let resizeCallback: ResizeObserverCallback | undefined

  beforeEach(() => {
    const frames: FrameRequestCallback[] = []
    let now = 1000
    vi.stubGlobal('window', {
      performance: { now: () => now },
      requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback)
        return frames.length
      }),
      cancelAnimationFrame: vi.fn(),
    })
    flushFrame = () => {
      now += 16
      const callbacks = frames.splice(0)
      for (const callback of callbacks) callback(now)
    }
    resizeCallback = undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resizeCallback = callback }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('document', { createElement: () => env?.spacer ?? {} })
    env = createAnchorEnv()
  })

  afterEach(() => {
    vi.stubGlobal('document', originalDocument)
  })

  /**
   * setup + enableWithAnchor + the optimistic message committing + the frame
   * in which the wait loop finds and anchors it.
   */
  function anchor(sync: ReturnType<typeof createScrollSync>) {
    sync.setup()
    sync.enableWithAnchor()
    env.appendUserMessage()
    flushFrame()
  }

  it('anchors the freshly sent user message 12px below the viewport top with a bottom spacer', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    expect(env.column.appendChild).toHaveBeenCalledWith(env.spacer)
    expect(env.spacer.style.height).toBe('108px')
    expect(env.spacer.setAttribute).toHaveBeenCalledWith('data-quickforge-anchor-spacer', '')
    expect(env.scrollContainer.scrollTop).toBe(888)
    expect(env.userMessage.getBoundingClientRect().top).toBe(12)
    expect(sync.isEnabled).toBe(true)
  })

  it('does not rearm a pending send anchor after a user scrolls away', () => {
    const sync = createScrollSync({ panel: env.panel })
    sync.setup()
    sync.enableWithAnchor()
    env.dispatch('wheel', { deltaY: -2 } as Partial<WheelEvent>)
    env.appendUserMessage()
    flushFrame()
    flushFrame()
    expect(sync.isEnabled).toBe(false)
    expect(env.column.appendChild).not.toHaveBeenCalled()
  })

  it('keeps waiting for the message when it commits later than a double rAF', () => {
    const sync = createScrollSync({ panel: env.panel })
    sync.setup()
    sync.enableWithAnchor()

    flushFrame()
    flushFrame()
    expect(env.column.appendChild).not.toHaveBeenCalled()

    env.appendUserMessage()
    flushFrame()
    expect(env.column.appendChild).toHaveBeenCalledWith(env.spacer)
    expect(env.spacer.style.height).toBe('108px')
    expect(env.scrollContainer.scrollTop).toBe(888)
  })

  it('falls back to plain bottom-following when no user message appears before the wait timeout', () => {
    const sync = createScrollSync({ panel: env.panel })
    sync.setup()
    sync.enableWithAnchor()

    for (let i = 0; i < 70; i += 1) flushFrame()
    expect(env.column.appendChild).not.toHaveBeenCalled()
    expect(sync.isEnabled).toBe(true)
    expect(env.scrollContainer.scrollTop).toBe(980)
  })

  it('follows the message live when content above it shrinks and expands again', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    env.scrollContainer.scrollHeight = 1028
    env.shiftMessageDocTop(840)
    resizeCallback?.([], {} as ResizeObserver)
    expect(env.scrollContainer.scrollTop).toBe(828)
    expect(env.spacer.style.height).toBe('108px')
    expect(env.userMessage.getBoundingClientRect().top).toBe(12)
    expect(env.spacer.remove).not.toHaveBeenCalled()

    env.scrollContainer.scrollHeight = 1088
    env.shiftMessageDocTop(900)
    resizeCallback?.([], {} as ResizeObserver)
    expect(env.scrollContainer.scrollTop).toBe(888)
    expect(env.userMessage.getBoundingClientRect().top).toBe(12)
  })

  it('shrinks the spacer as the reply grows and removes it once exhausted', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    env.scrollContainer.scrollHeight = 1140
    resizeCallback?.([], {} as ResizeObserver)
    expect(env.spacer.style.height).toBe('56px')
    expect(env.spacer.remove).not.toHaveBeenCalled()

    env.scrollContainer.scrollHeight = 1180
    resizeCallback?.([], {} as ResizeObserver)
    expect(env.spacer.remove).toHaveBeenCalled()
    expect(sync.isEnabled).toBe(true)
    flushFrame()
    expect(env.scrollContainer.scrollTop).toBe(1180)
  })

  it('keeps compensating the spacer without following after the user scrolls up', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    env.dispatch('wheel', { deltaY: -1 } as Partial<WheelEvent>)
    expect(sync.isEnabled).toBe(false)

    env.scrollContainer.scrollHeight = 1140
    resizeCallback?.([], {} as ResizeObserver)
    expect(env.spacer.style.height).toBe('56px')
    expect(env.spacer.remove).not.toHaveBeenCalled()
    flushFrame()
    expect(env.scrollContainer.scrollTop).toBe(888)
  })

  it('writes no spacer when the sent message is taller than the viewport', () => {
    env = createAnchorEnv({ messageDocTop: 380 })
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    expect(env.column.appendChild).not.toHaveBeenCalled()
    expect(env.scrollContainer.scrollTop).toBe(980)
    expect(sync.isEnabled).toBe(true)
  })

  it('exits the anchor without throwing when the anchored message node is removed', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)

    env.detachUserMessage()
    expect(() => resizeCallback?.([], {} as ResizeObserver)).not.toThrow()
    expect(env.spacer.remove).toHaveBeenCalled()
    expect(sync.isEnabled).toBe(true)
    expect(() => resizeCallback?.([], {} as ResizeObserver)).not.toThrow()
  })

  it('resets state and re-anchors to the newest message on a second enableWithAnchor', () => {
    const sync = createScrollSync({ panel: env.panel })
    anchor(sync)
    expect(env.scrollContainer.scrollTop).toBe(888)

    sync.enableWithAnchor()
    expect(env.spacer.remove).toHaveBeenCalled()

    env.appendUserMessage()
    flushFrame()
    expect(env.column.appendChild).toHaveBeenCalledTimes(2)
    expect(env.spacer.style.height).toBe('108px')
    expect(env.scrollContainer.scrollTop).toBe(888)
  })

  it('cancels a pending anchor and removes an active spacer on cleanup', () => {
    const sync = createScrollSync({ panel: env.panel })
    sync.setup()
    sync.enableWithAnchor()
    sync.cleanup()
    flushFrame()
    flushFrame()
    expect(env.column.appendChild).not.toHaveBeenCalled()

    sync.setup()
    sync.enableWithAnchor()
    env.appendUserMessage()
    flushFrame()
    expect(env.column.appendChild).toHaveBeenCalled()
    sync.cleanup()
    expect(env.spacer.remove).toHaveBeenCalled()
  })
})
