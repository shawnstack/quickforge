import { describe, expect, it, vi } from 'vitest'
import { createWindowThemeController } from '../../desktop/lib/window-theme.mjs'

describe('desktop title bar overlay', () => {
  it.each([
    ['win32', '#00000000', '#00000000'],
    ['linux', '#f3f4f6', '#18181b'],
  ])('keeps the window opaque and uses the right control background on %s', (platform, light, dark) => {
    const win = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn() }
    const controller = createWindowThemeController({ getMainWindow: () => win, platform })
    const initial = controller.getTitleBarTheme()
    expect(initial.color).toBe('#f3f4f6')
    expect(initial.overlay).toEqual({ color: light, symbolColor: '#111827', height: 32 })

    controller.applyTheme('dark')
    expect(win.setBackgroundColor).toHaveBeenLastCalledWith('#18181b')
    expect(win.setTitleBarOverlay).toHaveBeenLastCalledWith({ color: dark, symbolColor: '#f4f4f5', height: 32 })
    expect(controller.getTitleBarTheme().overlay).toEqual({ color: dark, symbolColor: '#f4f4f5', height: 32 })

    controller.applyTheme('light')
    expect(win.setBackgroundColor).toHaveBeenLastCalledWith('#f3f4f6')
    expect(win.setTitleBarOverlay).toHaveBeenLastCalledWith(initial.overlay)
  })
})
