// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WebPreviewContent } from '@/components/preview/WebPreviewContent'
import { t } from '@/lib/i18n'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mockOkCheckResponse(contentType: string) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({ ok: true, contentType }),
  } as Response
}

function dispatchImageLoad(img: HTMLImageElement, naturalWidth: number, naturalHeight: number) {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: naturalWidth })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: naturalHeight })
  img.dispatchEvent(new Event('load'))
}

describe('WebPreviewContent image preview', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  async function flushMicrotasks() {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('工作区图片默认走 <img> 适应窗口展示，而非 <iframe> 原尺寸直载', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(mockOkCheckResponse('image/png'))

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/banner.png',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })
    await flushMicrotasks()

    expect(container.querySelector('iframe')).toBeNull()
    const viewport = container.querySelector<HTMLElement>('[data-preview-mode="image-fit"]')
    expect(viewport).not.toBeNull()

    const img = container.querySelector<HTMLImageElement>('img')
    expect(img).not.toBeNull()
    expect(img?.className).toContain('max-h-full')
    expect(img?.className).toContain('max-w-full')
    expect(img?.className).toContain('object-contain')
    expect(img?.getAttribute('alt')).toBe('banner.png')

    const backButton = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('back')}"]`)
    expect(backButton?.disabled).toBe(true)
  })

  it('大图支持在适应窗口与实际尺寸间切换，并支持 25%-400% 按自然像素缩放', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(mockOkCheckResponse('image/png'))

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/wide-chart.png',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })
    await flushMicrotasks()

    const img = container.querySelector<HTMLImageElement>('img')!
    await act(async () => {
      dispatchImageLoad(img, 3200, 1800)
    })

    await act(async () => {
      img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const manualViewport = container.querySelector<HTMLElement>('[data-preview-mode="image-manual"]')
    expect(manualViewport).not.toBeNull()
    expect(manualViewport?.className).toContain('overflow-auto')
    expect(img.style.width).toBe('3200px')
    expect(img.style.height).toBe('1800px')
    expect(img.style.maxWidth).toBe('none')

    const moreButton = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('more')}"]`)!
    await act(async () => {
      moreButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.textContent).toContain('3200 × 1800')

    const zoomOutButton = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('zoomOut')}"]`)!
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        zoomOutButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    }
    expect(img.style.width).toBe('800px')
    expect(img.style.height).toBe('450px')
    expect(zoomOutButton.disabled).toBe(true)

    const zoomInButton = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('zoomIn')}"]`)!
    for (let i = 0; i < 16; i += 1) {
      await act(async () => {
        zoomInButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    }
    expect(img.style.width).toBe('12800px')
    expect(img.style.height).toBe('7200px')
    expect(zoomInButton.disabled).toBe(true)

    const fitButton = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menu"] button'))
      .find((btn) => btn.textContent === t('fitToWindow'))!
    await act(async () => {
      fitButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[data-preview-mode="image-fit"]')).not.toBeNull()
    expect(img.style.width).toBe('')
  })

  it('切换图片时重置为适应窗口，且晚到的旧预检响应不会覆盖新图片状态', async () => {
    const firstCheck = createDeferred<Response>()
    const secondCheck = createDeferred<Response>()
    let callCount = 0
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callCount += 1
      return callCount === 1 ? firstCheck.promise : secondCheck.promise
    })

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/first.png',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/second.png',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })

    secondCheck.resolve(mockOkCheckResponse('image/png'))
    await flushMicrotasks()

    const imgAfterSecond = container.querySelector<HTMLImageElement>('img')!
    expect(imgAfterSecond.getAttribute('alt')).toBe('second.png')
    await act(async () => {
      dispatchImageLoad(imgAfterSecond, 2000, 1000)
      imgAfterSecond.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[data-preview-mode="image-manual"]')).not.toBeNull()

    firstCheck.resolve({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: async () => ({ code: 'PREVIEW_FILE_NOT_FOUND', error: 'Not found' }),
    } as Response)
    await flushMicrotasks()

    expect(container.querySelector<HTMLImageElement>('img')?.getAttribute('alt')).toBe('second.png')

    globalThis.fetch = vi.fn().mockResolvedValue(mockOkCheckResponse('image/webp'))
    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/third.webp',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })
    await flushMicrotasks()

    expect(container.querySelector('[data-preview-mode="image-fit"]')).not.toBeNull()
    expect(container.querySelector<HTMLImageElement>('img')?.getAttribute('alt')).toBe('third.webp')
  })

  it('HTML 工作区预览继续使用 <iframe>，图片加载失败时展示错误态并支持带刷新参数重试', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(mockOkCheckResponse('text/html; charset=utf-8'))

    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/index.html',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })
    await flushMicrotasks()

    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()

    globalThis.fetch = vi.fn().mockResolvedValue(mockOkCheckResponse('image/png'))
    await act(async () => {
      root.render(createElement(WebPreviewContent, {
        url: 'D:/quickforge/docs/broken.png',
        projectId: 'proj-1',
        onUrlChange: vi.fn(),
      }))
    })
    await flushMicrotasks()

    const brokenImg = container.querySelector<HTMLImageElement>('img')!
    await act(async () => {
      brokenImg.dispatchEvent(new Event('error'))
    })
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('Failed to load image preview')

    const retryButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((btn) => btn.textContent?.includes(t('retry')))!
    await act(async () => {
      retryButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flushMicrotasks()

    const retriedImg = container.querySelector<HTMLImageElement>('img')!
    expect(retriedImg.getAttribute('src')).toContain('_qf_r=1-0')
  })
})
