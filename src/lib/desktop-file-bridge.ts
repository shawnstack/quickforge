import { isDesktopApp } from '@/lib/desktop-app'

export type DesktopFileBridge = {
  getPathForFile(file: File): string | null
}

declare global {
  interface Window {
    QuickForgeDesktopFiles?: DesktopFileBridge
  }
}

/** 桌面端获取剪贴板 File 的真实路径；Web/移动端没有路径时返回 null。 */
export function getDesktopFilePath(file: File): string | null {
  if (typeof window === 'undefined' || !isDesktopApp()) return null
  const bridge = window.QuickForgeDesktopFiles
  if (!bridge || typeof bridge.getPathForFile !== 'function') return null
  try {
    const path = bridge.getPathForFile(file)
    return typeof path === 'string' && path.length > 0 ? path : null
  } catch {
    return null
  }
}

/** 只有整批文件都能拿到真实路径时，才把粘贴转换为正文。 */
export function getDesktopPastedFilePaths(items: DataTransferItemList | null | undefined): string[] | null {
  const fileItems = [...(items ?? [])].filter((item) => item.kind === 'file')
  if (fileItems.length === 0) return null
  const files = fileItems.map((item) => item.getAsFile())
  if (files.some((file): file is null => file === null)) return null
  const paths = files.map((file) => getDesktopFilePath(file as File))
  return paths.every((path): path is string => path !== null) ? paths : null
}
