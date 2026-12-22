export const DEFAULT_VIEWPORT = { width: 1024, height: 768, deviceScaleFactor: 2 }
export const MIN_ZOOM = 50
export const MAX_ZOOM = 200

const MIN_VIEWPORT_WIDTH = 320
const MAX_VIEWPORT_WIDTH = 2560
const MIN_VIEWPORT_HEIGHT = 200
const MAX_VIEWPORT_HEIGHT = 1600
const MAX_SCREENCAST_WIDTH = 3840
const MAX_SCREENCAST_HEIGHT = 2400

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

export async function forwardKeyEvent(cdp, payload = {}) {
  if (!cdp?.attached) return false
  const type = payload.type
  if (!['keyDown', 'rawKeyDown', 'keyUp', 'char'].includes(type)) return false
  const params = {
    type,
    key: typeof payload.key === 'string' ? payload.key : '',
    code: typeof payload.code === 'string' ? payload.code : '',
    modifiers: Number.isInteger(payload.modifiers) ? payload.modifiers : 0,
    ...(Number.isInteger(payload.windowsVirtualKeyCode) ? { windowsVirtualKeyCode: payload.windowsVirtualKeyCode } : {}),
    ...(Number.isInteger(payload.nativeVirtualKeyCode) ? { nativeVirtualKeyCode: payload.nativeVirtualKeyCode } : {}),
    ...(typeof payload.text === 'string' && payload.text ? { text: payload.text, unmodifiedText: payload.text } : {}),
  }
  await cdp.send('Input.dispatchKeyEvent', params).catch(() => {})
  return true
}

export async function forwardInsertText(cdp, text) {
  if (!cdp?.attached || typeof text !== 'string' || !text) return false
  await cdp.send('Input.insertText', { text }).catch(() => {})
  return true
}
