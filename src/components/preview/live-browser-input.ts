import type React from 'react'
import type { BrowserStreamClient } from '@/lib/browser-stream-client'

type SendKeyPayload = Parameters<BrowserStreamClient['sendKey']>[0]

const ASCII_PRINTABLE_RE = /^[\x20-\x7e]$/

export const MOUSE_BUTTON_NAMES: Record<number, 'left' | 'middle' | 'right'> = {
  0: 'left',
  1: 'middle',
  2: 'right',
}

export function modifierBitmask(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  return (event.altKey ? 1 : 0)
    | (event.ctrlKey ? 2 : 0)
    | (event.metaKey ? 4 : 0)
    | (event.shiftKey ? 8 : 0)
}

export function mapCanvasPoint(
  event: { clientX: number; clientY: number },
  element: HTMLElement | null,
  logicalWidth: number,
  logicalHeight: number,
) {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const ratioX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const ratioY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
  return {
    x: Math.round(ratioX * logicalWidth),
    y: Math.round(ratioY * logicalHeight),
  }
}

/** 将隐藏 IME 代理输入框定位在视口内上次点击附近，避免离屏聚焦与候选框偏移。 */
export function positionInputProxy(
  proxy: HTMLTextAreaElement,
  container: HTMLElement | null,
  anchor?: { clientX: number; clientY: number },
) {
  if (!anchor || !container) return
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const left = Math.max(0, Math.min(Math.max(0, rect.width - 4), Math.round(anchor.clientX - rect.left)))
  const top = Math.max(0, Math.min(Math.max(0, rect.height - 4), Math.round(anchor.clientY - rect.top)))
  proxy.style.left = `${left}px`
  proxy.style.top = `${top}px`
}

function isDirectAsciiKey(event: React.KeyboardEvent<HTMLTextAreaElement>) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  if (event.keyCode === 229) return false
  return ASCII_PRINTABLE_RE.test(event.key)
}

function shouldDeferToInputProxy(event: React.KeyboardEvent<HTMLTextAreaElement>, composing: boolean) {
  if (composing || event.nativeEvent.isComposing || event.key === 'Process' || event.key === 'Dead' || event.keyCode === 229) {
    return true
  }
  // 非 ASCII 单字符（如中文标点直出）与 Windows AltGr (Ctrl+Alt) 字符交给 textarea onChange -> insertText
  if (event.key.length === 1 && !ASCII_PRINTABLE_RE.test(event.key) && !event.metaKey && (!event.ctrlKey || event.altKey)) {
    return true
  }
  if (event.ctrlKey && event.altKey && !event.metaKey && event.key.length === 1) {
    return true
  }
  return false
}

/** 构造 keyDown 转发负载；返回 null 表示放行给原生 textarea（IME、非 ASCII 字符或粘贴）。 */
export function buildLiveKeyDownPayload(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  composing: boolean,
): SendKeyPayload | null {
  if (shouldDeferToInputProxy(event, composing)) return null
  const lowerKey = event.key.toLowerCase()
  if ((event.ctrlKey || event.metaKey) && !event.altKey && lowerKey === 'v') return null
  const modifiers = modifierBitmask(event)
  if (isDirectAsciiKey(event)) {
    return {
      eventType: 'keyDown',
      key: event.key,
      code: event.code,
      text: event.key,
      modifiers,
      windowsVirtualKeyCode: event.keyCode,
      nativeVirtualKeyCode: event.keyCode,
    }
  }
  const isSelectAll = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && lowerKey === 'a'
  return {
    eventType: event.key === 'Enter' ? 'keyDown' : 'rawKeyDown',
    key: event.key,
    code: event.code,
    text: event.key === 'Enter' ? '\r' : undefined,
    modifiers,
    windowsVirtualKeyCode: event.keyCode,
    nativeVirtualKeyCode: event.keyCode,
    ...(isSelectAll ? { commands: ['selectAll'] } : {}),
  }
}

/** 构造 keyUp 转发负载；返回 null 表示与 keyDown 对称放行。 */
export function buildLiveKeyUpPayload(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  composing: boolean,
): SendKeyPayload | null {
  if (shouldDeferToInputProxy(event, composing)) return null
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'v') return null
  return {
    eventType: 'keyUp',
    key: event.key,
    code: event.code,
    modifiers: modifierBitmask(event),
    windowsVirtualKeyCode: event.keyCode,
    nativeVirtualKeyCode: event.keyCode,
  }
}
