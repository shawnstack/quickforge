import { describe, expect, it, vi } from 'vitest'
import { createBrowserRuntime, USER_BROWSER_SESSION_ID } from '../../server/browser/browser-runtime.mjs'

function createRuntimeHarness() {
  let targetIndex = 0
  const targets = new Map()
  const launchBrowser = vi.fn(async () => ({
    wsUrl: 'ws://127.0.0.1:9222/devtools/page/initial',
    targetId: 'initial-target',
    browserWsUrl: 'ws://127.0.0.1:9222/devtools/browser/runtime',
    createTarget: vi.fn(async () => {
      targetIndex += 1
      const target = { targetId: `target-${targetIndex}`, wsUrl: `ws://127.0.0.1:9222/devtools/page/${targetIndex}` }
      targets.set(target.targetId, target)
      return target
    }),
    getTarget: vi.fn(async (targetId) => targets.get(targetId) || null),
    close: vi.fn(async () => {}),
    onExit: vi.fn(() => () => {}),
  }))
  const browserClient = {
    attached: true,
    attach: vi.fn(async () => true),
    detach: vi.fn(),
    send: vi.fn(async (method, params) => {
      if (method === 'Target.createBrowserContext') return { browserContextId: `context-${targetIndex + 1}` }
      if (method === 'Target.createTarget') {
        targetIndex += 1
        const target = { targetId: `target-${targetIndex}`, wsUrl: `ws://127.0.0.1:9222/devtools/page/${targetIndex}` }
        targets.set(target.targetId, target)
        return { targetId: target.targetId }
      }
      return { ok: true, method, params }
    }),
  }
  const createCdpClient = vi.fn(() => browserClient)
  return { launchBrowser, createCdpClient, targets }
}

describe('browser runtime', () => {
  it('shares one Chromium launch while giving each browser session a separate target', async () => {
    const harness = createRuntimeHarness()
    const runtime = createBrowserRuntime({
      detectBrowser: () => ({ available: true, mode: 'launch', executablePath: 'chrome' }),
      launchBrowser: harness.launchBrowser,
      createCdpClient: harness.createCdpClient,
    })

    const user = await runtime.acquireTarget(USER_BROWSER_SESSION_ID, { persistent: true })
    const agentA = await runtime.acquireTarget('agent-browser:a')
    const agentB = await runtime.acquireTarget('agent-browser:b')

    expect(harness.launchBrowser).toHaveBeenCalledTimes(1)
    expect(user.targetId).toBe('initial-target')
    expect(agentA.targetId).not.toBe(agentB.targetId)
    expect(agentA.browserContextId).toBeTruthy()
    expect(agentB.browserContextId).toBeTruthy()

    await agentA.close()
    expect(harness.launchBrowser).toHaveBeenCalledTimes(1)
    await user.close()
    await agentB.close()
    await runtime.dispose()
  })
})
