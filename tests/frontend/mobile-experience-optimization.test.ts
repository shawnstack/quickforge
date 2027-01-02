import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveEditorKeyDown } from '@/components/chat/surface/message-editor-helpers'
import {
  isMobileViewportNow,
  isTouchMobileDevice,
  MOBILE_VIEWPORT_MEDIA_QUERY,
  TOUCH_MOBILE_MEDIA_QUERY,
} from '@/hooks/useMobileViewport'
import { appTranslations } from '@/lib/i18n'

describe('Mobile experience optimization', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps Enter as send on desktop and inserts newline on touch mobile devices', () => {
    const desktopDecision = resolveEditorKeyDown(
      { key: 'Enter', shiftKey: false },
      { isStreaming: false, processingFiles: false, canSend: true },
    )
    expect(desktopDecision).toEqual({ action: 'send', preventDefault: true })

    const mobileDecision = resolveEditorKeyDown(
      { key: 'Enter', shiftKey: false },
      { isStreaming: false, processingFiles: false, canSend: true, enterInsertsNewline: true },
    )
    expect(mobileDecision).toEqual({ action: 'none', preventDefault: false })

    const mobileAbortDecision = resolveEditorKeyDown(
      { key: 'Escape' },
      { isStreaming: true, processingFiles: false, canSend: false, enterInsertsNewline: true },
    )
    expect(mobileAbortDecision).toEqual({ action: 'abort', preventDefault: true })
  })

  it('detects mobile viewport and coarse touch pointer safely via matchMedia', () => {
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: query === MOBILE_VIEWPORT_MEDIA_QUERY || query === TOUCH_MOBILE_MEDIA_QUERY,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
    expect(isMobileViewportNow()).toBe(true)
    expect(isTouchMobileDevice()).toBe(true)

    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
    expect(isMobileViewportNow()).toBe(false)
    expect(isTouchMobileDevice()).toBe(false)
  })

  it('provides both English and Chinese translations for mobile UI keys', () => {
    const keys = [
      'mobileBackToChat',
      'mobileNewChat',
      'mobileDesktopOnlyHint',
    ] as const

    for (const key of keys) {
      expect(appTranslations.en[key]).toBeTruthy()
      expect(appTranslations.zh[key]).toBeTruthy()
    }
  })
})
