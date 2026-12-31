export const DEFAULT_VIEWPORT = { width: 1024, height: 768, deviceScaleFactor: 2 }
export const MIN_ZOOM = 30
export const MAX_ZOOM = 200

const MIN_VIEWPORT_WIDTH = 320
const MAX_VIEWPORT_WIDTH = 2560
const MIN_VIEWPORT_HEIGHT = 200
const MAX_VIEWPORT_HEIGHT = 2400
const MAX_SCREENCAST_WIDTH = 3840
const MAX_SCREENCAST_HEIGHT = 2880

export const ACTION_LABELS = {
  navigate: 'Navigating',
  snapshot: 'Reading page',
  click: 'Clicking element',
  type: 'Typing text',
  press_key: 'Pressing key',
  scroll: 'Scrolling page',
  wait_for: 'Waiting for text',
  screenshot: 'Capturing screenshot',
  evaluate: 'Running script',
}

export function clampNumber(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, num))
}

export function normalizeViewport(rect, previous = DEFAULT_VIEWPORT) {
  return {
    width: Math.round(clampNumber(rect?.width, MIN_VIEWPORT_WIDTH, MAX_VIEWPORT_WIDTH, previous.width)),
    height: Math.round(clampNumber(rect?.height, MIN_VIEWPORT_HEIGHT, MAX_VIEWPORT_HEIGHT, previous.height)),
    deviceScaleFactor: clampNumber(rect?.deviceScaleFactor, 1, 2, previous.deviceScaleFactor),
  }
}

export function computeEffectiveViewport(viewport, zoom) {
  const scale = zoom / 100
  return {
    cssWidth: Math.max(200, Math.round(viewport.width / scale)),
    cssHeight: Math.max(150, Math.round(viewport.height / scale)),
    deviceScaleFactor: Number((viewport.deviceScaleFactor * scale).toFixed(3)),
    maxWidth: Math.min(MAX_SCREENCAST_WIDTH, Math.round(viewport.width * viewport.deviceScaleFactor)),
    maxHeight: Math.min(MAX_SCREENCAST_HEIGHT, Math.round(viewport.height * viewport.deviceScaleFactor)),
  }
}

export async function forwardMouseEvent(cdp, payload = {}) {
  if (!cdp?.attached) return false
  const type = payload.type
  if (!['mouseMoved', 'mousePressed', 'mouseReleased'].includes(type)) return false
  const x = Number(payload.x)
  const y = Number(payload.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  const button = ['left', 'right', 'middle', 'none'].includes(payload.button) ? payload.button : 'none'
  const buttons = Number.isInteger(payload.buttons) ? payload.buttons : 0
  const clickCount = Number.isInteger(payload.clickCount) ? payload.clickCount : (type === 'mouseMoved' ? 0 : 1)
  const modifiers = Number.isInteger(payload.modifiers) ? payload.modifiers : 0
  await cdp.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount, modifiers }).catch(() => {})
  return true
}

export async function forwardWheelEvent(cdp, payload = {}) {
  if (!cdp?.attached) return false
  const x = Number(payload.x)
  const y = Number(payload.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  const deltaX = Number(payload.deltaX) || 0
  const deltaY = Number(payload.deltaY) || 0
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY }).catch(() => {})
  return true
}

const ALLOWED_KEY_COMMANDS = new Set(['selectAll', 'undo', 'redo', 'copy', 'cut', 'paste'])

export async function forwardKeyEvent(cdp, payload = {}) {
  if (!cdp?.attached) return false
  const type = payload.type
  if (!['keyDown', 'rawKeyDown', 'keyUp', 'char'].includes(type)) return false
  const commands = Array.isArray(payload.commands)
    ? payload.commands.filter((cmd) => typeof cmd === 'string' && ALLOWED_KEY_COMMANDS.has(cmd))
    : []
  const params = {
    type,
    key: typeof payload.key === 'string' ? payload.key : '',
    code: typeof payload.code === 'string' ? payload.code : '',
    modifiers: Number.isInteger(payload.modifiers) ? payload.modifiers : 0,
    ...(Number.isInteger(payload.windowsVirtualKeyCode) ? { windowsVirtualKeyCode: payload.windowsVirtualKeyCode } : {}),
    ...(Number.isInteger(payload.nativeVirtualKeyCode) ? { nativeVirtualKeyCode: payload.nativeVirtualKeyCode } : {}),
    ...(typeof payload.text === 'string' && payload.text ? { text: payload.text, unmodifiedText: payload.text } : {}),
    ...(commands.length > 0 ? { commands } : {}),
  }
  await cdp.send('Input.dispatchKeyEvent', params).catch(() => {})
  return true
}

export async function forwardInsertText(cdp, text) {
  if (!cdp?.attached || typeof text !== 'string' || !text) return false
  await cdp.send('Input.insertText', { text }).catch(() => {})
  return true
}

// 跨多标签/多会话共享同一 Chromium 进程时，追踪当前处于前台激活态的 CDP 目标以按需恢复输入焦点
let activeFrontCdp = null

export function markFrontCdp(cdp) {
  activeFrontCdp = cdp || null
}

export function clearFrontCdp(cdp) {
  if (activeFrontCdp === cdp) activeFrontCdp = null
}

/** 为单会话用户键鼠/文本输入建立 FIFO 串行转发器，并在点击或跨目标切回时恢复前台焦点。 */
export function createInputDispatcher({ getCdp, touchActivity }) {
  let inputQueueTail = null

  function serializeInput(task) {
    const previous = inputQueueTail
    let release
    const current = new Promise((resolve) => {
      release = resolve
    })
    inputQueueTail = current
    return (async () => {
      if (previous) await previous
      try {
        return await task()
      } finally {
        if (inputQueueTail === current) inputQueueTail = null
        release()
      }
    })()
  }

  async function ensureFrontForInput(force = false) {
    const cdp = getCdp()
    if (!cdp?.attached) return false
    if (!force && activeFrontCdp === cdp) return true
    await cdp.send('Page.bringToFront').catch(() => {})
    activeFrontCdp = cdp
    return true
  }

  return {
    dispatchMouse: (payload) => serializeInput(async () => {
      if (payload?.type === 'mousePressed') await ensureFrontForInput(true)
      if (await forwardMouseEvent(getCdp(), payload)) touchActivity()
    }),
    dispatchWheel: (payload) => serializeInput(async () => {
      if (await forwardWheelEvent(getCdp(), payload)) touchActivity()
    }),
    dispatchKey: (payload) => serializeInput(async () => {
      await ensureFrontForInput(false)
      if (await forwardKeyEvent(getCdp(), payload)) touchActivity()
    }),
    insertText: (text) => serializeInput(async () => {
      await ensureFrontForInput(false)
      if (await forwardInsertText(getCdp(), text)) touchActivity()
    }),
  }
}
