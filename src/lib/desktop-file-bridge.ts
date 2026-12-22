import { isDesktopApp } from '@/lib/desktop-app'

export type DesktopFileBridge = {
  getPathForFile(file: File): string | null
}

declare global {
  interface Window {
    QuickForgeDesktopFiles?: DesktopFileBridge
  }
}

const MULTIMODAL_IMAGE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.avif',
  '.ico',
]

export interface DesktopFilePartition {
  imageFiles: File[]
  desktopPaths: string[]
  fallbackFiles: File[]
}

/** 桌面端是否存在可用的原生文件路径桥接。 */
export function hasDesktopFileBridge(): boolean {
  return typeof window !== 'undefined'
    && isDesktopApp()
    && typeof window.QuickForgeDesktopFiles?.getPathForFile === 'function'
}

/** 判断文件是否为应走多模态图片通道的光栅图片（SVG 按文本/路径处理，避免视觉模型拒收）。 */
export function isDesktopMultimodalImage(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').split(';', 1)[0].trim().toLowerCase()
  if (mime === 'image/svg+xml') return false
  if (mime.startsWith('image/')) return true
  if (mime) return false
  const lower = (file.name || '').toLowerCase()
  return MULTIMODAL_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

/** 桌面端获取 File 的真实磁盘路径；Web/移动端或无路径时返回 null。 */
export function getDesktopFilePath(file: File): string | null {
  if (!hasDesktopFileBridge()) return null
  try {
    const path = window.QuickForgeDesktopFiles!.getPathForFile(file)
    return typeof path === 'string' && path.length > 0 ? path : null
  } catch {
    return null
  }
}

/** 按「多模态图片 / 桌面零拷贝路径 / 回退上传」拆分文件批次。 */
export function partitionDesktopFiles(files: readonly File[]): DesktopFilePartition {
  const imageFiles: File[] = []
  const desktopPaths: string[] = []
  const fallbackFiles: File[] = []
  for (const file of files) {
    if (isDesktopMultimodalImage(file)) {
      imageFiles.push(file)
      continue
    }
    const resolvedPath = getDesktopFilePath(file)
    if (resolvedPath) desktopPaths.push(resolvedPath)
    else fallbackFiles.push(file)
  }
  return { imageFiles, desktopPaths, fallbackFiles }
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
