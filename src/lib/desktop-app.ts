export type DesktopRuntimeInfo = {
  readonly isDesktop: boolean
  readonly platform?: string
}

declare global {
  interface Window {
    QuickForgeDesktop?: DesktopRuntimeInfo
    __quickforgeDesktopApp?: boolean
  }
}

/**
 * 「当前是否运行在 QuickForge 桌面端」的唯一判定入口。
 *
 * 优先读取 preload 同步暴露的 `window.QuickForgeDesktop.isDesktop`（消除首屏与
 * `dom-ready` 异步脚本注入之间的竞态），同时兼容历史注入的
 * `window.__quickforgeDesktopApp` 与 `body.quickforge-desktop-app`。
 */
export function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false
  if (window.QuickForgeDesktop?.isDesktop === true) return true
  if (window.__quickforgeDesktopApp === true) return true
  if (typeof document === 'undefined') return false
  return document.body?.classList.contains('quickforge-desktop-app') === true
}

/** 读取桌面端 preload 暴露的操作系统平台；非桌面端返回 null。 */
export function getDesktopPlatform(): string | null {
  if (typeof window === 'undefined') return null
  const platform = window.QuickForgeDesktop?.platform
  return typeof platform === 'string' && platform.length > 0 ? platform : null
}
