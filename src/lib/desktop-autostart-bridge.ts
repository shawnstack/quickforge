import { isDesktopApp } from '@/lib/desktop-app'

export type DesktopAutostartState = {
  supported: boolean
  openAtLogin: boolean
}

export const DEFAULT_DESKTOP_AUTOSTART_STATE: DesktopAutostartState = Object.freeze({
  supported: false,
  openAtLogin: false,
})

/**
 * 主进程回包一律过一遍归一化：桥参数来自渲染进程侧的可变对象，形状不可信。
 * 不支持的平台上 openAtLogin 强制为 false —— 别把残留值当真相渲染成「已开启」。
 */
export function normalizeDesktopAutostartState(value: unknown): DesktopAutostartState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_DESKTOP_AUTOSTART_STATE }
  const record = value as { supported?: unknown; openAtLogin?: unknown }
  const supported = record.supported === true
  return { supported, openAtLogin: supported && record.openAtLogin === true }
}

export type DesktopAutostartBridge = {
  getState(): Promise<DesktopAutostartState>
  setEnabled(enabled: boolean): Promise<DesktopAutostartState>
}

declare global {
  interface Window {
    QuickForgeDesktopAutostart?: DesktopAutostartBridge
  }
}

/** 桌面端且主进程桥已就绪时返回包装后的桥，否则返回 null（Web / 移动端一律 null）。 */
export function getDesktopAutostartBridge(): DesktopAutostartBridge | null {
  if (typeof window === 'undefined' || !isDesktopApp()) return null
  const bridge = window.QuickForgeDesktopAutostart
  if (!bridge || typeof bridge.getState !== 'function' || typeof bridge.setEnabled !== 'function') return null
  return {
    getState: async () => normalizeDesktopAutostartState(await bridge.getState()),
    setEnabled: async (enabled) => normalizeDesktopAutostartState(await bridge.setEnabled(Boolean(enabled))),
  }
}
