import os from 'node:os'
import path from 'node:path'
import { CdpClient, CdpTimeoutError } from './cdp-client.mjs'
import { attachExternalCdp, detectChromiumExecutable, launchChromium } from './chromium-launcher.mjs'
import { ACTION_LABELS, clampNumber, computeEffectiveViewport, DEFAULT_VIEWPORT, forwardInsertText, forwardKeyEvent, forwardMouseEvent, forwardWheelEvent, MAX_ZOOM, MIN_ZOOM, normalizeViewport } from './input-and-viewport.mjs'
import { PageActions } from './page-actions.mjs'
import { CDP_FETCH_INTERCEPT_PATTERNS, normalizeNavigableUrl, resolveAndVerifyPublicHost, shouldBlockSubresource } from './policy.mjs'
import { buildNormalizedUserAgentConfig } from './user-agent.mjs'
import { createHostHistoryTracker } from './host-history-helper.mjs'

const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000
const SCREENCAST_JPEG_QUALITY = 92

function resolveScreencastFormat(configuredFormat, env = process.env) {
  const candidate = String(configuredFormat || env?.QUICKFORGE_BROWSER_SCREENCAST_FORMAT || 'png').trim().toLowerCase()
  return candidate === 'jpeg' ? 'jpeg' : 'png'
}

/**
 * 全栈统一 CDP 浏览器宿主：
 * 懒启动本机 Chromium（或附着外部 CDP），独占维护唯一 CDP 会话、安全网络拦截、
 * Screencast 实时推帧、用户键鼠转发与 Agent 串行工具调用。
 */
export function createBrowserHost({
  userDataDir,
  screenshotDir,
  blockedPorts = [],
  allowLocalhost = true,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  screencastFormat,
  detectBrowser = detectChromiumExecutable,
  launchBrowser = launchChromium,
  attachBrowser = attachExternalCdp,
  createCdpClient = (wsUrl) => new CdpClient(wsUrl),
  resolveHost,
  browserRuntime = null,
  sessionId = 'default',
  onActionRecorded = null,
  onManualNavigation = null,
} = {}) {
  let currentBlockedPorts = Array.isArray(blockedPorts) ? [...blockedPorts] : []
  let currentUserDataDir = userDataDir || path.join(os.homedir(), '.quickforge', 'browser-profile')
  let currentScreenshotDir = screenshotDir || path.join(os.tmpdir(), 'quickforge-browser')
  const activeScreencastFormat = resolveScreencastFormat(screencastFormat)

  let runtime = null
  let targetLease = null
  let unbindRuntimeExit = null
  let cdp = null
  let actions = null
  let launchingPromise = null
  let screencastActive = false
  let lastError = null
  let activeAction = null
  const historyTracker = createHostHistoryTracker({ sessionId, onActionRecorded, onManualNavigation })
  let viewport = { ...DEFAULT_VIEWPORT }
  let zoom = 100
  let queueTail = null
  let idleTimer = null
  let disposed = false
  let lastFrame = null
  const subscribers = new Set()

  function clearIdleTimer() {
    if (!idleTimer) return
    clearTimeout(idleTimer)
    idleTimer = null
  }

  function touchActivity() {
    clearIdleTimer()
    if (disposed || !runtime || subscribers.size > 0 || idleTimeoutMs <= 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (subscribers.size === 0 && !activeAction) void discardSession('Idle timeout')
    }, idleTimeoutMs)
    idleTimer.unref?.()
  }

  function broadcast(message) {
    for (const listener of [...subscribers]) {
      try {
        listener(message)
      } catch {
        continue
      }
    }
  }

  function getAvailability() {
    return browserRuntime?.getAvailability?.() || detectBrowser()
  }

  function getState() {
    const availability = getAvailability()
    const page = actions?.state?.() || {
      url: '',
      title: '',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      generation: 0,
      hasSnapshot: false,
      contentWidth: 0,
    }
    const effective = computeEffectiveViewport(viewport, zoom)
    return {
      available: Boolean(availability?.available),
      mode: availability?.mode || 'unavailable',
      unavailableReason: availability?.available ? null : (availability?.reason || 'No Chromium browser available'),
      running: Boolean(runtime && cdp?.attached),
      ...page,
      zoom,
      viewportWidth: effective.cssWidth,
      viewportHeight: effective.cssHeight,
      activeAction,
      error: lastError,
    }
  }

  function emitState() {
    broadcast({ type: 'state', state: getState() })
  }

  async function applyViewportOverride() {
    if (!cdp?.attached) return
    const effective = computeEffectiveViewport(viewport, zoom)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: effective.cssWidth,
      height: effective.cssHeight,
      deviceScaleFactor: effective.deviceScaleFactor,
      mobile: false,
    })
  }

  async function syncScreencast() {
    if (!cdp?.attached) {
      screencastActive = false
      return
    }
    const shouldRun = subscribers.size > 0
    if (shouldRun === screencastActive) return
    if (shouldRun) {
      const effective = computeEffectiveViewport(viewport, zoom)
      screencastActive = true
      try {
        await cdp.send('Page.bringToFront').catch(() => {})
        await cdp.send('Page.startScreencast', {
          format: activeScreencastFormat,
          ...(activeScreencastFormat === 'jpeg' ? { quality: SCREENCAST_JPEG_QUALITY } : {}),
          maxWidth: effective.maxWidth,
          maxHeight: effective.maxHeight,
          everyNthFrame: 1,
        })
      } catch {
        screencastActive = false
      }
    } else {
      screencastActive = false
      await cdp.send('Page.stopScreencast').catch(() => {})
    }
  }

  async function restartScreencast() {
    if (!cdp?.attached || subscribers.size === 0) return
    screencastActive = false
    await cdp.send('Page.stopScreencast').catch(() => {})
    await syncScreencast()
  }

  async function discardSession(reason = null) {
    clearIdleTimer()
    const currentRuntime = runtime
    const currentLease = targetLease
    const currentCdp = cdp
    const unbind = unbindRuntimeExit
    runtime = null
    targetLease = null
    unbindRuntimeExit = null
    cdp = null
    actions = null
    screencastActive = false
    lastFrame = null
    if (reason && reason !== 'Idle timeout') lastError = reason
    try {
      unbind?.()
    } catch {
      unbindRuntimeExit = null
    }
    try {
      currentCdp?.detach?.()
    } catch {
      cdp = null
    }
    if (currentLease) await currentLease.close?.().catch(() => {})
    if (!browserRuntime && currentRuntime) await currentRuntime.close?.().catch(() => {})
    emitState()
  }

  function bindSessionListeners(sessionCdp, sessionActions) {
    sessionCdp.on('detach', ({ reason }) => {
      if (cdp !== sessionCdp) return
      void discardSession(`Browser session disconnected (${reason || 'unknown'})`)
    })

    sessionCdp.on('Page.screencastFrame', (params) => {
      if (cdp !== sessionCdp) return
      if (Number.isInteger(params?.sessionId)) {
        void sessionCdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
      }
      if (typeof params?.data !== 'string' || !params.data) return
      const frame = { type: 'frame', format: activeScreencastFormat, data: params.data, metadata: params.metadata || {} }
      lastFrame = frame
      broadcast(frame)
    })

    sessionCdp.on('Fetch.requestPaused', (params) => {
      if (cdp !== sessionCdp) return
      const requestId = params?.requestId
      if (!requestId) return
      let decision
      try {
        decision = shouldBlockSubresource(params?.request?.url || '', {
          topLevelUrl: sessionActions.state().url,
          blockedPorts: currentBlockedPorts,
          allowLocalhost,
        })
      } catch {
        decision = { block: true, message: 'Blocked by policy evaluation error' }
      }
      if (decision.block) {
        void sessionCdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {})
        return
      }
      void sessionCdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
    })

    sessionCdp.on('Page.windowOpen', (params) => {
      if (cdp !== sessionCdp) return
      const targetUrl = typeof params?.url === 'string' ? params.url : ''
      if (!targetUrl) return
      const policy = normalizeNavigableUrl(targetUrl, { allowLocalhost, blockedPorts: currentBlockedPorts })
      if (!policy.ok) {
        lastError = policy.message
        emitState()
        return
      }
      void navigateInternal(policy.url, { checkDns: true }).catch(() => {})
    })
  }

  async function ensureSession() {
    if (disposed) throw new Error('Browser host has been disposed')
    if (runtime && cdp?.attached && actions) return { cdp, actions }
    if (launchingPromise) return launchingPromise

    launchingPromise = (async () => {
      const launched = browserRuntime
        ? await browserRuntime.acquireTarget(sessionId, { persistent: sessionId === 'user-browser' })
        : await (async () => {
            const detected = detectBrowser()
            if (!detected?.available) throw new Error(detected?.reason || 'No Chromium-based browser is available')
            return detected.mode === 'external-cdp'
              ? await attachBrowser(detected.cdpUrl)
              : await launchBrowser({
                  executablePath: detected.executablePath,
                  userDataDir: currentUserDataDir,
                  viewportWidth: viewport.width,
                  viewportHeight: viewport.height,
                  deviceScaleFactor: Math.max(2, viewport.deviceScaleFactor),
                })
          })()

      const sessionCdp = createCdpClient(launched.wsUrl)
      targetLease = browserRuntime ? launched : null
      try {
        await sessionCdp.attach()
      } catch (error) {
        if (targetLease) await targetLease.close?.().catch(() => {})
        else if (!browserRuntime) await launched.close?.().catch(() => {})
        targetLease = null
        throw error
      }

      try {
        const sessionActions = new PageActions({
          cdp: sessionCdp,
          screenshotDir: currentScreenshotDir,
          onStateChange: () => emitState(),
          onHighlight: ({ x, y, kind }) => {
            const effective = computeEffectiveViewport(viewport, zoom)
            const payload = {
              x,
              y,
              viewportWidth: effective.cssWidth,
              viewportHeight: effective.cssHeight,
              kind,
            }
            historyTracker.recordHighlight(payload)
            broadcast({
              type: 'highlight',
              ...payload,
            })
          },
        })

        runtime = launched
        cdp = sessionCdp
        actions = sessionActions
        lastError = null
        unbindRuntimeExit = browserRuntime?.onExit?.(() => {
          if (runtime === launched) void discardSession('Chromium process exited unexpectedly')
        }) || launched.onExit?.(() => {
          if (runtime === launched) void discardSession('Chromium process exited unexpectedly')
        }) || null

        bindSessionListeners(sessionCdp, sessionActions)
        await sessionActions.ensureEnabled()
        const versionInfo = await sessionCdp.send('Browser.getVersion').catch((error) => {
          if (error instanceof CdpTimeoutError) throw error
          return null
        })
        const uaOverride = buildNormalizedUserAgentConfig(versionInfo)
        if (uaOverride) {
          await sessionCdp.send('Emulation.setUserAgentOverride', uaOverride).catch((error) => {
            if (error instanceof CdpTimeoutError) throw error
          })
        }
        await sessionCdp.send('Fetch.enable', { patterns: CDP_FETCH_INTERCEPT_PATTERNS })
        await applyViewportOverride()
        await syncScreencast()
        emitState()
        touchActivity()
        return { cdp: sessionCdp, actions: sessionActions }
      } catch (error) {
        await sessionCdp.detach?.()
        await targetLease?.close?.().catch(() => {})
        targetLease = null
        throw error
      }
    })().finally(() => {
      launchingPromise = null
    })

    return launchingPromise
  }

  async function serialize(task) {
    const previous = queueTail
    let release
    const current = new Promise((resolve) => {
      release = resolve
    })
    queueTail = current
    if (previous) await previous
    try {
      return await task()
    } finally {
      if (queueTail === current) queueTail = null
      release()
    }
  }

  async function navigateInternal(rawUrl, { checkDns = true } = {}) {
    const policy = normalizeNavigableUrl(rawUrl, { allowLocalhost, blockedPorts: currentBlockedPorts })
    if (!policy.ok) {
      lastError = policy.message
      emitState()
      return { ok: false, message: policy.message }
    }
    if (checkDns) {
      const dnsCheck = await resolveAndVerifyPublicHost(policy.hostname, { allowLocalhost, lookup: resolveHost })
      if (!dnsCheck.ok) {
        lastError = dnsCheck.message
        emitState()
        return { ok: false, message: dnsCheck.message }
      }
    }
    const { actions: sessionActions } = await ensureSession()
    lastError = null
    const result = await sessionActions.navigate(policy.url)
    if (result?.ok === false && result?.message) lastError = result.message
    emitState()
    touchActivity()
    return result
  }

  async function execute(toolName, args = {}) {
    return serialize(async () => {
      const startedAt = Date.now()
      historyTracker.beginAction()
      const runTool = async () => {
        if (toolName === 'navigate') return navigateInternal(args.url, { checkDns: true })
        const { actions: sessionActions } = await ensureSession()
        switch (toolName) {
          case 'snapshot': return sessionActions.captureSnapshot({ maxChars: args.maxChars })
          case 'click': return sessionActions.click({ ref: args.ref, button: args.button, clickCount: args.clickCount })
          case 'type': return sessionActions.typeText({ ref: args.ref, text: args.text, submit: args.submit })
          case 'press_key': return sessionActions.pressKey({ key: args.key, modifiers: args.modifiers })
          case 'scroll': return sessionActions.scroll({ deltaY: args.deltaY })
          case 'wait_for': return sessionActions.waitFor({ text: args.text, timeoutMs: args.timeoutMs })
          case 'screenshot': return sessionActions.screenshot({ fullPage: args.fullPage })
          case 'evaluate': return sessionActions.evaluate({ expression: args.expression, awaitPromise: args.awaitPromise })
          default: return { ok: false, message: `Unknown browser tool: ${toolName}` }
        }
      }

      activeAction = { tool: toolName, label: ACTION_LABELS[toolName] || toolName }
      emitState()
      let outcome
      try {
        try {
          outcome = await runTool()
        } catch (error) {
          if (error instanceof CdpTimeoutError) {
            await discardSession(`${error.message}; retrying once`)
            outcome = await runTool()
          } else {
            throw error
          }
        }
        if (outcome?.ok !== false) lastError = null
        else if (typeof outcome?.message === 'string') lastError = outcome.message
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        outcome = { ok: false, message: lastError }
      } finally {
        await historyTracker.finishAction({ toolName, args, outcome, startedAt, cdp, actions })
        activeAction = null
        emitState()
        touchActivity()
      }
      return outcome
    })
  }

  async function refreshViewportAfterChange() {
    if (cdp?.attached) {
      await applyViewportOverride().catch(() => {})
      await restartScreencast().catch(() => {})
      if (actions && !actions.isLoading && actions.currentUrl) void actions.measureContentWidth().catch(() => {})
    }
    emitState()
    return getState()
  }

  async function setViewport(nextRect) {
    const normalized = normalizeViewport(nextRect, viewport)
    if (normalized.width === viewport.width && normalized.height === viewport.height && normalized.deviceScaleFactor === viewport.deviceScaleFactor) {
      return getState()
    }
    viewport = normalized
    return refreshViewportAfterChange()
  }

  async function setZoom(nextZoom) {
    const clamped = Math.round(clampNumber(nextZoom, MIN_ZOOM, MAX_ZOOM, zoom))
    if (clamped === zoom) return getState()
    zoom = clamped
    return refreshViewportAfterChange()
  }

  function subscribe(listener) {
    subscribers.add(listener)
    clearIdleTimer()
    try {
      listener({ type: 'state', state: getState() })
      if (lastFrame) listener(lastFrame)
    } catch {
      subscribers.delete(listener)
    }
    if (cdp?.attached) void syncScreencast()
    return () => {
      subscribers.delete(listener)
      if (subscribers.size === 0) {
        void syncScreencast()
        touchActivity()
      }
    }
  }

  function configure({ blockedPorts: nextPorts, userDataDir: nextProfile, screenshotDir: nextShotDir } = {}) {
    if (Array.isArray(nextPorts)) {
      currentBlockedPorts = [...new Set(nextPorts.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))]
    }
    if (typeof nextProfile === 'string' && nextProfile.trim()) currentUserDataDir = nextProfile
    if (typeof nextShotDir === 'string' && nextShotDir.trim()) currentScreenshotDir = nextShotDir
  }

  function runManual(task) {
    return serialize(async () => {
      const result = await task()
      await historyTracker.finishManualNavigation({ result, cdp, actions })
      return result
    })
  }

  return {
    configure,
    getAvailability,
    getState,
    ensureSession,
    execute,
    navigateManual: (url) => runManual(() => navigateInternal(url, { checkDns: true })),
    goBack: () => runManual(async () => (await ensureSession()).actions.goBack()),
    goForward: () => runManual(async () => (await ensureSession()).actions.goForward()),
    reload: () => runManual(async () => (await ensureSession()).actions.reload()),
    stopLoading: async () => (actions && cdp?.attached ? actions.stopLoading() : { ok: true }),
    setViewport,
    setZoom,
    dispatchMouse: async (payload) => { if (await forwardMouseEvent(cdp, payload)) touchActivity() },
    dispatchWheel: async (payload) => { if (await forwardWheelEvent(cdp, payload)) touchActivity() },
    dispatchKey: async (payload) => { if (await forwardKeyEvent(cdp, payload)) touchActivity() },
    insertText: async (text) => { if (await forwardInsertText(cdp, text)) touchActivity() },
    subscribe,
    broadcastEvent: broadcast,
    discardSession,
    dispose: async () => {
      disposed = true
      subscribers.clear()
      await discardSession()
    },
  }
}
