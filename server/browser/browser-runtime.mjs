import { CdpClient } from './cdp-client.mjs'
import { attachExternalCdp, detectChromiumExecutable, launchChromium } from './chromium-launcher.mjs'

export const USER_BROWSER_SESSION_ID = 'user-browser'

export function createBrowserRuntime({
  userDataDir,
  detectBrowser = detectChromiumExecutable,
  launchBrowser = launchChromium,
  attachBrowser = attachExternalCdp,
  createCdpClient = (wsUrl) => new CdpClient(wsUrl),
  fetchImpl = fetch,
} = {}) {
  let launched = null
  let browserCdp = null
  let startPromise = null
  let disposed = false
  const targets = new Map()
  const exitListeners = new Set()
  let initialTargetAvailable = true

  const getAvailability = () => detectBrowser()

  async function getTargetDescriptor(targetId) {
    if (typeof launched?.getTarget === 'function') return launched.getTarget(targetId)
    return null
  }

  async function start() {
    if (disposed) throw new Error('Browser runtime has been disposed')
    if (launched && (!launched.browserWsUrl || browserCdp?.attached)) return launched
    if (startPromise) return startPromise
    startPromise = (async () => {
      const detected = detectBrowser()
      if (!detected?.available) throw new Error(detected?.reason || 'No Chromium-based browser is available')
      launched = detected.mode === 'external-cdp'
        ? await attachBrowser(detected.cdpUrl, { fetchImpl })
        : await launchBrowser({
            executablePath: detected.executablePath,
            userDataDir,
            fetchImpl,
          })
      if (!launched?.browserWsUrl) {
        return launched
      }
      browserCdp = createCdpClient(launched.browserWsUrl)
      await browserCdp.attach()
      const onExit = launched.onExit?.(() => {
        for (const listener of [...exitListeners]) listener()
      })
      launched.runtimeUnbind = onExit || null
      return launched
    })().catch((error) => {
      startPromise = null
      throw error
    })
    return startPromise
  }

  async function acquireTarget(sessionId, { persistent = false } = {}) {
    if (targets.has(sessionId)) return targets.get(sessionId)
    const runtime = await start()
    let descriptor = null
    let browserContextId = null
    if (sessionId === USER_BROWSER_SESSION_ID && initialTargetAvailable && runtime?.targetId && runtime?.wsUrl) {
      initialTargetAvailable = false
      descriptor = { targetId: runtime.targetId, wsUrl: runtime.wsUrl, close: async () => {} }
    } else if (typeof runtime?.createTarget === 'function' && (browserCdp?.attached || runtime.external)) {
      if (browserCdp?.attached) {
        if (!persistent) browserContextId = (await browserCdp.send('Target.createBrowserContext', {})).browserContextId
        const created = await browserCdp.send('Target.createTarget', {
          url: 'about:blank',
          ...(browserContextId ? { browserContextId } : {}),
        })
        descriptor = await (async () => {
          const deadline = Date.now() + 5_000
          while (Date.now() < deadline) {
            const target = await runtime.getTarget?.(created.targetId)
            if (target?.wsUrl) return target
            await new Promise((resolve) => setTimeout(resolve, 40))
          }
          throw new Error('Could not resolve the created Chromium page target')
        })()
      } else {
        const created = await runtime.createTarget({ browserContextId })
        descriptor = { ...created, browserContextId }
      }
    } else if (runtime?.wsUrl && targets.size === 0) {
      descriptor = { targetId: runtime.targetId || null, wsUrl: runtime.wsUrl, close: async () => {} }
    } else {
      throw new Error('Chromium runtime cannot create an isolated page target')
    }
    const lease = {
      sessionId,
      targetId: descriptor.targetId || null,
      wsUrl: descriptor.wsUrl,
      browserContextId,
      close: async () => {
        if (targets.get(sessionId) !== lease) return
        targets.delete(sessionId)
        if (browserCdp?.attached && lease.targetId) {
          await browserCdp.send('Target.closeTarget', { targetId: lease.targetId }).catch(() => {})
        }
        await descriptor.close?.().catch(() => {})
        if (browserCdp?.attached && browserContextId) {
          await browserCdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
        }
      },
    }
    targets.set(sessionId, lease)
    return lease
  }

  function onExit(listener) {
    exitListeners.add(listener)
    return () => exitListeners.delete(listener)
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    for (const lease of [...targets.values()]) await lease.close().catch(() => {})
    targets.clear()
    launched?.runtimeUnbind?.()
    browserCdp?.detach?.()
    browserCdp = null
    await launched?.close?.().catch(() => {})
    launched = null
    exitListeners.clear()
  }

  return { getAvailability, start, acquireTarget, onExit, dispose, getTargetDescriptor }
}
