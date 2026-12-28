import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { CdpTimeoutError } from './cdp-client.mjs'
import { buildSnapshot, resolveRef } from './page-snapshot.mjs'

const LOAD_TIMEOUT_MS = 20_000
const TYPE_SETTLE_MS = 40
const MAX_EVALUATE_CHARS = 8_000
const CONSOLE_ERROR_BUFFER = 5
const MAX_SAVED_SCREENSHOTS = 50

const KEY_TABLE = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
}

const PUNCTUATION_KEY_CODES = {
  '-': { code: 'Minus', keyCode: 189 },
  '=': { code: 'Equal', keyCode: 187 },
  '[': { code: 'BracketLeft', keyCode: 219 },
  ']': { code: 'BracketRight', keyCode: 221 },
  '\\': { code: 'Backslash', keyCode: 220 },
  ';': { code: 'Semicolon', keyCode: 186 },
  "'": { code: 'Quote', keyCode: 222 },
  ',': { code: 'Comma', keyCode: 188 },
  '.': { code: 'Period', keyCode: 190 },
  '/': { code: 'Slash', keyCode: 191 },
  '`': { code: 'Backquote', keyCode: 192 },
}

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
const MOUSE_BUTTON_BITS = { left: 1, right: 2, middle: 4 }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function rethrowIfCdpTimeout(error) {
  if (error instanceof CdpTimeoutError) throw error
}

function resolveKeySpec(key) {
  if (typeof key !== 'string' || !key) return null
  if (KEY_TABLE[key]) return KEY_TABLE[key]
  if (key.length !== 1) return null
  if (/^[a-z]$/i.test(key)) {
    const upper = key.toUpperCase()
    return { key, code: `Key${upper}`, keyCode: upper.charCodeAt(0), text: key }
  }
  if (/^[0-9]$/.test(key)) {
    return { key, code: `Digit${key}`, keyCode: key.charCodeAt(0), text: key }
  }
  const punct = PUNCTUATION_KEY_CODES[key]
  if (punct) {
    return { key, code: punct.code, keyCode: punct.keyCode, text: key }
  }
  return { key, code: key, keyCode: key.toUpperCase().charCodeAt(0), text: key }
}

function quadCenter(quads) {
  const quad = Array.isArray(quads) ? quads[0] : null
  if (!Array.isArray(quad) || quad.length < 8) return null
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  return {
    x: xs.reduce((sum, value) => sum + value, 0) / xs.length,
    y: ys.reduce((sum, value) => sum + value, 0) / ys.length,
  }
}

function truncate(value, max = MAX_EVALUATE_CHARS) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}\n… [truncated ${text.length - max} characters]` : text
}

async function pruneOldScreenshots(dir, maxFiles = MAX_SAVED_SCREENSHOTS) {
  try {
    const entries = await fs.readdir(dir)
    const shotNames = entries.filter((name) => name.startsWith('browser-') && name.endsWith('.png'))
    if (shotNames.length <= maxFiles) return
    const stats = await Promise.all(
      shotNames.map(async (name) => {
        const fullPath = path.join(dir, name)
        try {
          const stat = await fs.stat(fullPath)
          return { fullPath, mtimeMs: stat.mtimeMs }
        } catch {
          return null
        }
      }),
    )
    const sorted = stats.filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs)
    const stale = sorted.slice(maxFiles)
    await Promise.all(stale.map((item) => fs.unlink(item.fullPath).catch(() => {})))
  } catch {
    return
  }
}

/** 纯 CDP 页面动作层：不依赖 Electron webContents，统一服务于桌面端与 npm/Web 端。 */
export class PageActions {
  constructor({ cdp, screenshotDir, onStateChange, onHighlight } = {}) {
    this.cdp = cdp
    this.screenshotDir = screenshotDir
    this.onStateChange = onStateChange
    this.onHighlight = onHighlight
    this.snapshot = null
    this.generation = 0
    this.enabled = false
    this.enablingPromise = null
    this.consoleErrors = []
    this.currentUrl = ''
    this.currentTitle = ''
    this.isLoading = false
    this.canGoBack = false
    this.canGoForward = false
    this.mainFrameId = null
    this.bindEvents()
  }

  notifyStateChange() {
    if (typeof this.onStateChange !== 'function') return
    try {
      this.onStateChange(this.state())
    } catch {
      return
    }
  }

  bindEvents() {
    this.cdp.on('Page.frameStartedLoading', (params) => {
      if (this.mainFrameId && params?.frameId && params.frameId !== this.mainFrameId) return
      this.isLoading = true
      this.notifyStateChange()
    })
    this.cdp.on('Page.frameStoppedLoading', (params) => {
      if (this.mainFrameId && params?.frameId && params.frameId !== this.mainFrameId) return
      this.isLoading = false
      void this.syncNavigationState().catch(() => {})
    })
    this.cdp.on('Page.frameNavigated', (params) => {
      if (params?.frame?.parentId) return
      if (params?.frame?.id) this.mainFrameId = params.frame.id
      if (typeof params?.frame?.url === 'string' && params.frame.url !== 'about:blank') {
        this.currentUrl = params.frame.url
      }
      this.invalidateSnapshot()
      void this.syncNavigationState().catch(() => {})
    })
    this.cdp.on('Page.navigatedWithinDocument', (params) => {
      if (this.mainFrameId && params?.frameId && params.frameId !== this.mainFrameId) return
      if (typeof params?.url === 'string') this.currentUrl = params.url
      this.invalidateSnapshot()
      void this.syncNavigationState().catch(() => {})
    })
    this.cdp.on('Runtime.executionContextsCleared', () => {
      this.invalidateSnapshot()
      this.notifyStateChange()
    })
    this.cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params?.type !== 'error' && params?.type !== 'assert') return
      const text = (params.args || [])
        .map((arg) => arg?.value ?? arg?.description ?? '')
        .filter(Boolean)
        .join(' ')
      if (!text) return
      this.consoleErrors.push(truncate(text, 400))
      if (this.consoleErrors.length > CONSOLE_ERROR_BUFFER) this.consoleErrors.shift()
    })
  }

  invalidateSnapshot() {
    this.generation += 1
    this.snapshot = null
  }

  async ensureEnabled() {
    if (this.enabled) return
    if (this.enablingPromise) return this.enablingPromise
    this.enablingPromise = (async () => {
      await this.cdp.send('Page.enable')
      await this.cdp.send('Runtime.enable')
      await this.cdp.send('DOM.enable')
      await this.cdp.send('Accessibility.enable').catch(() => {})
      this.enabled = true
    })().finally(() => {
      this.enablingPromise = null
    })
    return this.enablingPromise
  }

  recentConsoleErrors() {
    return [...this.consoleErrors]
  }

  state() {
    return {
      url: this.currentUrl,
      title: this.currentTitle,
      isLoading: this.isLoading,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      generation: this.generation,
      hasSnapshot: Boolean(this.snapshot),
    }
  }

  async syncNavigationState() {
    if (!this.cdp?.attached) return this.state()
    try {
      const history = await this.cdp.send('Page.getNavigationHistory')
      const entries = Array.isArray(history?.entries) ? history.entries : []
      const currentIndex = Number.isInteger(history?.currentIndex) ? history.currentIndex : -1
      const current = currentIndex >= 0 ? entries[currentIndex] : null
      if (current && typeof current.url === 'string') {
        this.currentUrl = current.url === 'about:blank' ? '' : current.url
      }
      if (current && typeof current.title === 'string') {
        this.currentTitle = current.title
      }
      this.canGoBack = currentIndex > 0 && entries[currentIndex - 1]?.url !== 'about:blank'
      this.canGoForward = currentIndex >= 0 && currentIndex < entries.length - 1
    } catch (error) {
      rethrowIfCdpTimeout(error)
    }
    this.notifyStateChange()
    return this.state()
  }

  async docInfo() {
    const info = await this.evaluateRaw('({ url: location.href, title: document.title, readyState: document.readyState })')
    if (info && typeof info === 'object') {
      if (typeof info.url === 'string' && info.url !== 'about:blank') this.currentUrl = info.url
      if (typeof info.title === 'string') this.currentTitle = info.title
      return info
    }
    return { url: this.currentUrl, title: this.currentTitle, readyState: 'unknown' }
  }

  async evaluateRaw(expression, { awaitPromise = false } = {}) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: false,
    })
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed'
      throw new Error(truncate(detail, 800))
    }
    return result?.result?.value
  }

  async navigate(url) {
    await this.ensureEnabled()
    this.isLoading = true
    this.currentUrl = url
    this.notifyStateChange()
    const loaded = this.cdp.waitForEvent('Page.loadEventFired', { timeoutMs: LOAD_TIMEOUT_MS })
    let result
    try {
      result = await this.cdp.send('Page.navigate', { url })
    } catch (error) {
      loaded?.cancel?.()
      this.isLoading = false
      this.notifyStateChange()
      throw error
    }
    if (result?.frameId && !this.mainFrameId) this.mainFrameId = result.frameId
    if (result?.errorText) {
      loaded?.cancel?.()
      this.isLoading = false
      this.notifyStateChange()
      return { ok: false, message: `Navigation failed: ${result.errorText}` }
    }
    const event = await loaded
    this.isLoading = false
    this.invalidateSnapshot()
    const info = await this.docInfo().catch((error) => {
      rethrowIfCdpTimeout(error)
      return { url, title: '', readyState: 'unknown' }
    })
    await this.syncNavigationState().catch((error) => {
      rethrowIfCdpTimeout(error)
    })
    return {
      ok: true,
      url: info?.url || this.currentUrl || url,
      title: info?.title || this.currentTitle || '',
      readyState: info?.readyState || 'unknown',
      loadTimedOut: event === null,
    }
  }

  async goBack() {
    await this.ensureEnabled()
    const history = await this.cdp.send('Page.getNavigationHistory')
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const currentIndex = Number.isInteger(history?.currentIndex) ? history.currentIndex : -1
    const target = currentIndex > 0 ? entries[currentIndex - 1] : null
    if (!target || target.url === 'about:blank') {
      return { ok: false, message: 'No previous page in history.' }
    }
    const loaded = this.cdp.waitForEvent('Page.loadEventFired', { timeoutMs: LOAD_TIMEOUT_MS })
    try {
      await this.cdp.send('Page.navigateToHistoryEntry', { entryId: target.id })
    } catch (error) {
      loaded?.cancel?.()
      throw error
    }
    await loaded
    this.invalidateSnapshot()
    await this.syncNavigationState().catch((error) => rethrowIfCdpTimeout(error))
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async goForward() {
    await this.ensureEnabled()
    const history = await this.cdp.send('Page.getNavigationHistory')
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const currentIndex = Number.isInteger(history?.currentIndex) ? history.currentIndex : -1
    const target = currentIndex >= 0 && currentIndex < entries.length - 1 ? entries[currentIndex + 1] : null
    if (!target) {
      return { ok: false, message: 'No forward page in history.' }
    }
    const loaded = this.cdp.waitForEvent('Page.loadEventFired', { timeoutMs: LOAD_TIMEOUT_MS })
    try {
      await this.cdp.send('Page.navigateToHistoryEntry', { entryId: target.id })
    } catch (error) {
      loaded?.cancel?.()
      throw error
    }
    await loaded
    this.invalidateSnapshot()
    await this.syncNavigationState().catch((error) => rethrowIfCdpTimeout(error))
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async reload() {
    await this.ensureEnabled()
    this.isLoading = true
    this.notifyStateChange()
    const loaded = this.cdp.waitForEvent('Page.loadEventFired', { timeoutMs: LOAD_TIMEOUT_MS })
    try {
      await this.cdp.send('Page.reload', { ignoreCache: false })
    } catch (error) {
      loaded?.cancel?.()
      this.isLoading = false
      this.notifyStateChange()
      throw error
    }
    await loaded
    this.isLoading = false
    this.invalidateSnapshot()
    await this.syncNavigationState().catch((error) => rethrowIfCdpTimeout(error))
    return { ok: true, url: this.currentUrl, title: this.currentTitle }
  }

  async stopLoading() {
    await this.ensureEnabled()
    await this.cdp.send('Page.stopLoading')
    this.isLoading = false
    this.notifyStateChange()
    return { ok: true }
  }

  async captureSnapshot({ maxChars } = {}) {
    await this.ensureEnabled()
    const tree = await this.cdp.send('Accessibility.getFullAXTree')
    this.generation += 1
    const snapshot = buildSnapshot(tree?.nodes || [], { generation: this.generation, maxChars })
    this.snapshot = snapshot
    return snapshot
  }

  async resolveClickPoint(ref) {
    const resolved = resolveRef(ref, this.snapshot)
    if (!resolved.ok) return resolved
    const backendNodeId = resolved.backendNodeId
    try {
      await this.cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId })
    } catch (error) {
      rethrowIfCdpTimeout(error)
    }
    const quads = await this.cdp.send('DOM.getContentQuads', { backendNodeId })
      .then((result) => result?.quads || [])
      .catch((error) => {
        rethrowIfCdpTimeout(error)
        return []
      })
    const center = quadCenter(quads)
    if (!center) {
      return { ok: false, message: `Ref ${ref} is not visible on the page (no layout box). Take a new snapshot.` }
    }
    return { ok: true, point: center }
  }

  async click({ ref, button = 'left', clickCount = 1 }) {
    await this.ensureEnabled()
    const target = await this.resolveClickPoint(ref)
    if (!target.ok) return target
    const { x, y } = target.point
    this.onHighlight?.({ x, y, kind: 'click' })
    const buttons = MOUSE_BUTTON_BITS[button] ?? MOUSE_BUTTON_BITS.left
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount })
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount })
    await sleep(TYPE_SETTLE_MS)
    return { ok: true, message: `Clicked ${ref} (${button}) at ${Math.round(x)},${Math.round(y)}.` }
  }

  async typeText({ ref, text, submit = false }) {
    await this.ensureEnabled()
    if (ref) {
      const target = await this.resolveClickPoint(ref)
      if (!target.ok) return target
      const { x, y } = target.point
      this.onHighlight?.({ x, y, kind: 'type' })
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(TYPE_SETTLE_MS)
    }
    const value = typeof text === 'string' ? text : ''
    if (value) await this.cdp.send('Input.insertText', { text: value })
    await sleep(TYPE_SETTLE_MS)
    if (submit) await this.pressKey({ key: 'Enter' })
    return { ok: true, message: `Typed ${value.length} characters${submit ? ' and pressed Enter' : ''}.` }
  }

  async pressKey({ key, modifiers = [] }) {
    await this.ensureEnabled()
    const spec = resolveKeySpec(key)
    if (!spec) return { ok: false, message: `Unsupported key: ${key}` }
    const bits = (Array.isArray(modifiers) ? modifiers : [])
      .map((name) => MODIFIER_BITS[name])
      .filter((value) => Number.isInteger(value))
      .reduce((acc, value) => acc | value, 0)
    const base = {
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers: bits,
    }
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: spec.text && !bits ? 'keyDown' : 'rawKeyDown',
      ...base,
      ...(spec.text && !bits ? { text: spec.text, unmodifiedText: spec.text } : {}),
    })
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    await sleep(TYPE_SETTLE_MS)
    return { ok: true, message: `Pressed ${modifiers.length ? `${modifiers.join('+')}+` : ''}${key}.` }
  }

  async scroll({ deltaY = 600 }) {
    await this.ensureEnabled()
    const metrics = await this.cdp.send('Page.getLayoutMetrics')
    const viewport = metrics?.cssVisualViewport || metrics?.layoutViewport || { clientWidth: 800, clientHeight: 600 }
    const x = Math.max(1, Math.floor((viewport.clientWidth || 800) / 2))
    const y = Math.max(1, Math.floor((viewport.clientHeight || 600) / 2))
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    await sleep(120)
    const offset = await this.evaluateRaw('({ x: window.scrollX, y: window.scrollY })').catch((error) => {
      rethrowIfCdpTimeout(error)
      return null
    })
    return { ok: true, message: `Scrolled ${deltaY}px.`, scrollY: offset?.y ?? null }
  }

  async waitFor({ text, timeoutMs = 10_000 }) {
    await this.ensureEnabled()
    const needle = typeof text === 'string' ? text.trim() : ''
    if (!needle) return { ok: false, message: 'wait_for requires non-empty text' }
    const deadline = Date.now() + Math.min(Math.max(timeoutMs, 250), 60_000)
    const expression = `(() => { const body = document.body ? document.body.innerText : ''; return body.includes(${JSON.stringify(needle)}); })()`
    while (Date.now() < deadline) {
      const found = await this.evaluateRaw(expression).catch((error) => {
        rethrowIfCdpTimeout(error)
        return false
      })
      if (found === true) return { ok: true, message: `Found "${needle}" on the page.` }
      await sleep(250)
    }
    return { ok: false, message: `Timed out after ${timeoutMs}ms waiting for "${needle}".` }
  }

  async screenshot({ fullPage = false } = {}) {
    await this.ensureEnabled()
    const shot = await this.cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: Boolean(fullPage),
    })
    const data = shot?.data
    if (typeof data !== 'string' || !data) {
      return { ok: false, message: 'Screenshot capture returned no data.' }
    }
    await fs.mkdir(this.screenshotDir, { recursive: true })
    const filePath = path.join(this.screenshotDir, `browser-${Date.now()}-${randomUUID().slice(0, 8)}.png`)
    const buffer = Buffer.from(data, 'base64')
    await fs.writeFile(filePath, buffer)
    void pruneOldScreenshots(this.screenshotDir)
    return { ok: true, message: `Saved screenshot (${buffer.length} bytes).`, path: filePath, buffer }
  }

  /** 捕获当前视口的轻量 JPEG 快照，用于持久化会话最后状态与操作步骤缩略图。 */
  async capturePreviewSnapshot({ quality = 72 } = {}) {
    await this.ensureEnabled()
    const shot = await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false })
    return typeof shot?.data === 'string' && shot.data ? Buffer.from(shot.data, 'base64') : null
  }

  async evaluate({ expression, awaitPromise = false }) {
    await this.ensureEnabled()
    const value = await this.evaluateRaw(expression, { awaitPromise })
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    return { ok: true, message: truncate(serialized ?? String(value)) }
  }
}
