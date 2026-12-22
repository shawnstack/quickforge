// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getDesktopPastedFilePaths,
  isDesktopMultimodalImage,
  partitionDesktopFiles,
} from '../../src/lib/desktop-file-bridge'
import { formatPastedFilePaths, insertPastedText } from '../../src/components/chat/surface/MessageEditor'

function fileItem(file: File | null): DataTransferItem {
  return { kind: 'file', type: file?.type ?? 'application/octet-stream', getAsFile: () => file } as unknown as DataTransferItem
}

describe('desktop pasted file paths', () => {
  beforeEach(() => {
    document.body.classList.add('quickforge-desktop-app')
    Object.defineProperty(window, 'QuickForgeDesktopFiles', {
      configurable: true,
      value: { getPathForFile: (file: File) => `/workspace/${file.name}` },
    })
  })

  afterEach(() => {
    document.body.classList.remove('quickforge-desktop-app')
    vi.unstubAllGlobals()
  })

  it('gets every file path in clipboard order', () => {
    const first = new File([''], 'first.txt')
    const second = new File([''], 'second.txt')

    expect(getDesktopPastedFilePaths([fileItem(first), fileItem(second)])).toEqual([
      '/workspace/first.txt',
      '/workspace/second.txt',
    ])
  })

  it('returns null when a path cannot be resolved', () => {
    const file = new File([''], 'missing.txt')
    window.QuickForgeDesktopFiles!.getPathForFile = () => null

    expect(getDesktopPastedFilePaths([fileItem(file)])).toBeNull()
    expect(getDesktopPastedFilePaths([{ kind: 'string', type: 'text/plain' } as DataTransferItem])).toBeNull()
  })

  it('quotes paths containing whitespace and separates files with one space', () => {
    expect(formatPastedFilePaths(['/workspace/My File.txt', '/workspace/readme.md']))
      .toBe('"/workspace/My File.txt" /workspace/readme.md')
  })

  it('inserts paths at the current selection and moves the caret after them', () => {
    const textarea = document.createElement('textarea')
    textarea.value = 'hello world'
    textarea.setSelectionRange(6, 11)

    expect(insertPastedText(textarea, '/tmp/file.txt')).toBe('hello /tmp/file.txt')
    expect(textarea.selectionStart).toBe(19)
    expect(textarea.selectionEnd).toBe(19)
  })

  it('classifies raster images as multimodal and keeps svg/non-images for zero-copy path reference', () => {
    expect(isDesktopMultimodalImage(new File([''], 'photo.png', { type: 'image/png' }))).toBe(true)
    expect(isDesktopMultimodalImage(new File([''], 'photo.webp', { type: '' }))).toBe(true)
    expect(isDesktopMultimodalImage(new File([''], 'diagram.svg', { type: 'image/svg+xml' }))).toBe(false)
    expect(isDesktopMultimodalImage(new File([''], 'diagram.svg', { type: '' }))).toBe(false)
    expect(isDesktopMultimodalImage(new File([''], 'script.py', { type: 'text/x-python' }))).toBe(false)
    expect(isDesktopMultimodalImage(new File([''], 'archive.zip', { type: 'application/zip' }))).toBe(false)
  })

  it('partitions mixed batches into multimodal images, desktop paths, and fallback uploads', () => {
    const png = new File(['img'], 'screen.png', { type: 'image/png' })
    const svg = new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' })
    const py = new File(['print(1)'], 'app.py', { type: '' })
    const virtualDoc = new File(['hello'], 'virtual.txt', { type: 'text/plain' })
    window.QuickForgeDesktopFiles!.getPathForFile = (file: File) => (
      file === virtualDoc ? null : `/workspace/${file.name}`
    )

    const result = partitionDesktopFiles([png, svg, py, virtualDoc])
    expect(result.imageFiles).toEqual([png])
    expect(result.desktopPaths).toEqual(['/workspace/icon.svg', '/workspace/app.py'])
    expect(result.fallbackFiles).toEqual([virtualDoc])
  })
})
