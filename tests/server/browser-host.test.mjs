import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { CdpTimeoutError } from '../../server/browser/cdp-client.mjs'
import { createBrowserHost } from '../../server/browser/browser-host.mjs'

function createFakeCdpHarness({ failFirstSnapshotWithTimeout = false } = {}) {
  const sessions = []
  let launchCount = 0

  const launchBrowser = vi.fn(async () => {
    launchCount += 1
    const exitListeners = new Set()
    const runtime = {
      wsUrl: `ws://127.0.0.1:9222/page/${launchCount}`,
      pid: 1000 + launchCount,
      closed: false,
      close: vi.fn(async () => {
        runtime.closed = true
      }),
      onExit: (fn) => {
        exitListeners.add(fn)
        return () => exitListeners.delete(fn)
      },
      triggerExit() {
        for (const fn of [...exitListeners]) fn(1, null)
      },
    }
    return runtime
  })

  const createCdpClient = vi.fn((wsUrl) => {
    const emitter = new EventEmitter()
    let snapshotAttempts = 0
    const calls = []
    let currentUrl = 'about:blank'
    const client = Object.assign(emitter, {
      wsUrl,
      attached: false,
      calls,
      attach: vi.fn(async () => {
        client.attached = true
        return true
      }),
      detach: vi.fn(() => {
        client.attached = false
        return true
      }),
      send: vi.fn(async (method, params = {}) => {
        calls.push({ method, params })
        if (method === 'Browser.getVersion') {
          return {
            product: 'Chrome/159.0.8154.113',
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36',
          }
        }
        if (method === 'Page.navigate') {
          currentUrl = params.url
          setTimeout(() => client.emit('Page.loadEventFired', { timestamp: Date.now() }), 1)
          return { frameId: 'MAIN' }
        }
        if (method === 'Page.getNavigationHistory') {
          return {
            currentIndex: 1,
            entries: [
              { id: 1, url: 'about:blank', title: '' },
              { id: 2, url: currentUrl, title: 'Title' },
            ],
          }
        }
        if (method === 'Runtime.evaluate') {
          return { result: { value: { url: currentUrl, title: 'Title', readyState: 'complete' } } }
        }
        if (method === 'Accessibility.getFullAXTree') {
          snapshotAttempts += 1
          if (failFirstSnapshotWithTimeout && sessions.length === 1 && snapshotAttempts === 1) {
            throw new CdpTimeoutError('Accessibility.getFullAXTree')
          }
          return {
            nodes: [
              { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
              { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'OK' }, backendDOMNodeId: 10 },
            ],
          }
        }
        return {}
      }),
      waitForEvent(method, { timeoutMs = 5_000 } = {}) {
        let cancel = () => {}
        const promise = new Promise((resolve) => {
          let settled = false
          const done = (value) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            client.off(method, onEvent)
            resolve(value)
          }
          const onEvent = (value) => done(value)
          cancel = () => done(null)
          const timer = setTimeout(() => done(null), timeoutMs)
          client.on(method, onEvent)
        })
        promise.cancel = cancel
        return promise
      },
    })
    sessions.push(client)
    return client
  })

  return { sessions, launchBrowser, createCdpClient }
}

describe('server browser host', () => {
  it('lazily launches Chromium, enforces Fetch subresource policy, streams frames with ack, and stops screencast on last unsubscribe', async () => {
    const harness = createFakeCdpHarness()
    const host = createBrowserHost({
      blockedPorts: [5176],
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient: harness.createCdpClient,
      resolveHost: async () => [{ address: '93.184.216.34' }],
      idleTimeoutMs: 0,
    })

    expect(harness.launchBrowser).not.toHaveBeenCalled()
    expect(host.getState()).toMatchObject({ available: true, running: false })

    const events = []
    const unsubscribe = host.subscribe((msg) => events.push(msg))

    const blockedSelf = await host.execute('navigate', { url: 'http://127.0.0.1:5176/api/storage' })
    expect(blockedSelf.ok).toBe(false)
    expect(harness.launchBrowser).not.toHaveBeenCalled()

    const nav = await host.execute('navigate', { url: 'https://example.com/' })
    expect(nav.ok).toBe(true)
    expect(harness.launchBrowser).toHaveBeenCalledTimes(1)

    const session = harness.sessions[0]
    const uaCall = session.calls.find((c) => c.method === 'Emulation.setUserAgentOverride')
    expect(uaCall).toBeDefined()
    expect(uaCall.params.userAgent).toContain('Chrome/159.0.0.0')
    expect(uaCall.params.userAgent).not.toContain('HeadlessChrome')
    expect(uaCall.params.userAgentMetadata?.brands).toContainEqual({ brand: 'Google Chrome', version: '159' })
    expect(session.calls.some((c) => c.method === 'Fetch.enable')).toBe(true)
    const screencastStart = session.calls.find((c) => c.method === 'Page.startScreencast')
    expect(screencastStart?.params).toMatchObject({ format: 'png', everyNthFrame: 1 })
    expect(harness.launchBrowser).toHaveBeenCalledWith(expect.objectContaining({ deviceScaleFactor: 2 }))

    session.emit('Fetch.requestPaused', {
      requestId: 'req-blocked-local',
      request: { url: 'http://127.0.0.1:3000/secret' },
    })
    expect(session.calls.some((c) => c.method === 'Fetch.failRequest' && c.params.requestId === 'req-blocked-local')).toBe(true)

    await host.navigateManual('http://localhost:5173/')
    session.emit('Fetch.requestPaused', {
      requestId: 'req-allowed-dev-api',
      request: { url: 'http://localhost:8080/api' },
    })
    expect(session.calls.some((c) => c.method === 'Fetch.continueRequest' && c.params.requestId === 'req-allowed-dev-api')).toBe(true)

    session.emit('Fetch.requestPaused', {
      requestId: 'req-blocked-self',
      request: { url: 'http://localhost:5176/api/storage' },
    })
    expect(session.calls.some((c) => c.method === 'Fetch.failRequest' && c.params.requestId === 'req-blocked-self')).toBe(true)

    session.emit('Page.screencastFrame', {
      sessionId: 7,
      data: 'ZmFrZS1wbmc=',
      metadata: { deviceWidth: 1024, deviceHeight: 768 },
    })
    expect(session.calls.some((c) => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 7)).toBe(true)
    expect(events.some((e) => e.type === 'frame' && e.format === 'png' && e.data === 'ZmFrZS1wbmc=')).toBe(true)

    await host.setViewport({ width: 900, height: 1000, deviceScaleFactor: 2 })
    const resizedStart = session.calls.filter((c) => c.method === 'Page.startScreencast').at(-1)
    expect(resizedStart?.params).toMatchObject({ format: 'png', maxWidth: 1800, maxHeight: 2000 })

    unsubscribe()
    expect(session.calls.some((c) => c.method === 'Page.stopScreencast')).toBe(true)

    await host.dispose()
  })

  it('discards the broken session and retries once on CdpTimeoutError', async () => {
    const harness = createFakeCdpHarness({ failFirstSnapshotWithTimeout: true })
    const host = createBrowserHost({
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient: harness.createCdpClient,
      idleTimeoutMs: 0,
    })

    const snap = await host.execute('snapshot', {})
    expect(snap.text).toContain('- button - OK')
    expect(harness.launchBrowser).toHaveBeenCalledTimes(2)
    await host.dispose()
  })

  it('rebuilds a fresh session after unexpected disconnect', async () => {
    const harness = createFakeCdpHarness()
    const host = createBrowserHost({
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient: harness.createCdpClient,
      idleTimeoutMs: 0,
    })

    await host.execute('snapshot', {})
    expect(harness.launchBrowser).toHaveBeenCalledTimes(1)

    harness.sessions[0].emit('detach', { reason: 'target crashed' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(host.getState().running).toBe(false)

    await host.execute('snapshot', {})
    expect(harness.launchBrowser).toHaveBeenCalledTimes(2)
    await host.dispose()
  })

  it('supports extended viewport height, 30% zoom floor, and guards contentWidth against stale out-of-order probes', async () => {
    let pendingResolvers = []
    let evalCallCount = 0
    const harness = createFakeCdpHarness()
    const baseCreate = harness.createCdpClient
    const createCdpClient = vi.fn((wsUrl) => {
      const client = baseCreate(wsUrl)
      const originalSend = client.send.getMockImplementation()
      client.send.mockImplementation(async (method, params = {}) => {
        if (method === 'Runtime.evaluate' && typeof params.expression === 'string' && params.expression.includes('scrollWidth') && !params.expression.includes('location.href')) {
          evalCallCount += 1
          return new Promise((resolve) => {
            pendingResolvers.push({ call: evalCallCount, resolve })
          })
        }
        if (method === 'Runtime.evaluate' && typeof params.expression === 'string' && params.expression.includes('location.href')) {
          client.calls.push({ method, params })
          return { result: { value: { url: 'https://wide.example/', title: 'Wide', readyState: 'complete', contentWidth: 1440 } } }
        }
        return originalSend(method, params)
      })
      return client
    })

    const host = createBrowserHost({
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient,
      resolveHost: async () => [{ address: '93.184.216.34' }],
      idleTimeoutMs: 0,
    })

    await host.navigateManual('https://wide.example/')
    expect(host.getState().contentWidth).toBe(1440)

    // 放宽后的视口高度与 30% 缩放下限生效
    const tallState = await host.setViewport({ width: 1440, height: 2100, deviceScaleFactor: 2 })
    expect(tallState.viewportWidth).toBe(1440)
    expect(tallState.viewportHeight).toBe(2100)

    const zoomedState = await host.setZoom(30)
    expect(zoomedState.zoom).toBe(30)

    // 先发后到：第 1 次 setViewport 触发的旧测量晚于第 2 次 setZoom 的新测量返回，不得覆写新值
    expect(pendingResolvers.length).toBeGreaterThanOrEqual(2)
    const [firstProbe, secondProbe] = pendingResolvers
    secondProbe.resolve({ result: { value: 960 } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(host.getState().contentWidth).toBe(960)

    firstProbe.resolve({ result: { value: 1920 } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(host.getState().contentWidth).toBe(960)

    await host.dispose()
  })

  it('serializes user input events in FIFO order, filters key commands, and restores Page.bringToFront across shared targets', async () => {
    const order = []
    let releaseFirstMouse = null
    const harness = createFakeCdpHarness()
    const baseCreate = harness.createCdpClient
    const createCdpClient = vi.fn((wsUrl) => {
      const client = baseCreate(wsUrl)
      const originalSend = client.send.getMockImplementation()
      client.send.mockImplementation(async (method, params = {}) => {
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed' && !releaseFirstMouse) {
          order.push('mousePressed:start')
          await new Promise((resolve) => {
            releaseFirstMouse = resolve
          })
          order.push('mousePressed:end')
          client.calls.push({ method, params })
          return {}
        }
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
          order.push('mouseReleased')
        } else if (method === 'Input.insertText') {
          order.push(`insertText:${params.text}`)
        } else if (method === 'Input.dispatchKeyEvent') {
          order.push(`key:${params.type}:${params.key}`)
        }
        return originalSend(method, params)
      })
      return client
    })

    const hostA = createBrowserHost({
      sessionId: 'user-browser',
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient,
      resolveHost: async () => [{ address: '93.184.216.34' }],
      idleTimeoutMs: 0,
    })
    const hostB = createBrowserHost({
      sessionId: 'agent-browser:s1',
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: '/usr/bin/chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient,
      resolveHost: async () => [{ address: '93.184.216.34' }],
      idleTimeoutMs: 0,
    })

    const unsubA = hostA.subscribe(() => {})
    const unsubB = hostB.subscribe(() => {})
    await hostA.navigateManual('https://a.example/')
    await hostB.navigateManual('https://b.example/')

    const cdpA = harness.sessions[0]
    const bringToFrontBefore = cdpA.calls.filter((c) => c.method === 'Page.bringToFront').length

    // 连续并发派发 mousePressed（慢返回）-> mouseReleased -> insertText -> key，必须严格 FIFO 且先 bringToFront
    const p1 = hostA.dispatchMouse({ type: 'mousePressed', x: 100, y: 80, button: 'left', buttons: 1, clickCount: 1 })
    const p2 = hostA.dispatchMouse({ type: 'mouseReleased', x: 100, y: 80, button: 'left', buttons: 0, clickCount: 1 })
    const p3 = hostA.insertText('你好')
    const p4 = hostA.dispatchKey({ type: 'rawKeyDown', key: 'a', code: 'KeyA', modifiers: 2, commands: ['selectAll', 'dangerousCmd'] })

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual(['mousePressed:start'])
    releaseFirstMouse?.()
    await Promise.all([p1, p2, p3, p4])

    expect(order).toEqual(['mousePressed:start', 'mousePressed:end', 'mouseReleased', 'insertText:你好', 'key:rawKeyDown:a'])
    expect(cdpA.calls.filter((c) => c.method === 'Page.bringToFront').length).toBe(bringToFrontBefore + 1)

    const keyCall = cdpA.calls.find((c) => c.method === 'Input.dispatchKeyEvent' && c.params.key === 'a')
    expect(keyCall?.params.commands).toEqual(['selectAll'])

    // 当 hostB 再次抢走前台焦点后，回到 hostA 直接 insertText 也应自动补发 Page.bringToFront
    await hostB.dispatchMouse({ type: 'mousePressed', x: 10, y: 10, button: 'left', buttons: 1, clickCount: 1 })
    const bringCountBeforeTypeBack = cdpA.calls.filter((c) => c.method === 'Page.bringToFront').length
    await hostA.insertText('回写')
    expect(cdpA.calls.filter((c) => c.method === 'Page.bringToFront').length).toBe(bringCountBeforeTypeBack + 1)

    unsubA()
    unsubB()
    await hostA.dispose()
    await hostB.dispose()
  })
})
