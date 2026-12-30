import { promises as fs } from 'node:fs'
import path from 'node:path'

export const LOAD_TIMEOUT_MS = 20_000
export const TYPE_SETTLE_MS = 40
export const MAX_EVALUATE_CHARS = 8_000
export const CONSOLE_ERROR_BUFFER = 5
export const MAX_SAVED_SCREENSHOTS = 50

export const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
export const MOUSE_BUTTON_BITS = { left: 1, right: 2, middle: 4 }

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

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function resolveKeySpec(key) {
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

export function quadCenter(quads) {
  const quad = Array.isArray(quads) ? quads[0] : null
  if (!Array.isArray(quad) || quad.length < 8) return null
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  return {
    x: xs.reduce((sum, value) => sum + value, 0) / xs.length,
    y: ys.reduce((sum, value) => sum + value, 0) / ys.length,
  }
}

export function truncate(value, max = MAX_EVALUATE_CHARS) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}\n… [truncated ${text.length - max} characters]` : text
}

export async function pruneOldScreenshots(dir, maxFiles = MAX_SAVED_SCREENSHOTS) {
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
