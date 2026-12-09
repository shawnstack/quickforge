import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle, deferred, flushPromises, reactMockWithRuntime } from './helpers/hook-lifecycle'

vi.mock('react', async (importOriginal) => reactMockWithRuntime(await importOriginal<typeof import('react')>()))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const bridge = vi.hoisted(() => ({ getState: vi.fn(), setEnabled: vi.fn() }))

vi.mock('@/lib/desktop-autostart-bridge', () => ({
  DEFAULT_DESKTOP_AUTOSTART_STATE: { supported: false, openAtLogin: false },
  getDesktopAutostartBridge: () => ({ getState: bridge.getState, setEnabled: bridge.setEnabled }),
}))

import { useDesktopAutostart } from '../../src/hooks/useDesktopAutostart'

let lifecycle = new HookLifecycle()

afterEach(() => {
  lifecycle.unmount()
  lifecycle = new HookLifecycle()
  vi.clearAllMocks()
})

function render(options: { active?: boolean } = {}) {
  return lifecycle.render(() => useDesktopAutostart(options))
}

describe('useDesktopAutostart', () => {
  it('mirrors the system login item state instead of keeping its own copy', async () => {
    const state = deferred<{ supported: boolean; openAtLogin: boolean }>()
    bridge.getState.mockReturnValue(state.promise)

    let controller = render()
    expect(controller.loading).toBe(true)
    expect(controller.state).toEqual({ supported: false, openAtLogin: false })
    expect(controller.failed).toBe(false)

    state.resolve({ supported: true, openAtLogin: true })
    await flushPromises()
    controller = render()

    expect(controller.state).toEqual({ supported: true, openAtLogin: true })
    expect(controller.loading).toBe(false)
  })

  it('does not read the login item while the settings tab is inactive', () => {
    render({ active: false })
    expect(bridge.getState).not.toHaveBeenCalled()
  })

  it('drops a late response from an older toggle instead of overwriting the newer value', async () => {
    bridge.getState.mockResolvedValue({ supported: true, openAtLogin: false })
    render()
    await flushPromises()
    let controller = render()

    const enableResponse = deferred<{ supported: boolean; openAtLogin: boolean }>()
    const disableResponse = deferred<{ supported: boolean; openAtLogin: boolean }>()
    bridge.setEnabled
      .mockReturnValueOnce(enableResponse.promise)
      .mockReturnValueOnce(disableResponse.promise)

    const enabling = controller.setEnabled(true)
    const disabling = controller.setEnabled(false)

    disableResponse.resolve({ supported: true, openAtLogin: false })
    await flushPromises()
    controller = render()
    expect(controller.state.openAtLogin).toBe(false)
    expect(controller.saving).toBe(false)

    enableResponse.resolve({ supported: true, openAtLogin: true })
    await flushPromises()
    controller = render()
    expect(controller.state.openAtLogin).toBe(false)
    expect(controller.saving).toBe(false)

    await Promise.all([enabling, disabling])
  })

  it('reports a failure without pretending the switch flipped', async () => {
    bridge.getState.mockResolvedValue({ supported: true, openAtLogin: false })
    bridge.setEnabled.mockRejectedValue(new Error('denied'))
    render()
    await flushPromises()
    let controller = render()

    await controller.setEnabled(true)
    controller = render()

    expect(controller.state.openAtLogin).toBe(false)
    expect(controller.failed).toBe(true)
    expect(controller.saving).toBe(false)
  })

  it('keeps the failure as a flag instead of a translated string', async () => {
    bridge.getState.mockResolvedValue({ supported: true, openAtLogin: false })
    bridge.setEnabled.mockRejectedValue(new Error('denied'))
    render()
    await flushPromises()
    let controller = render()

    await controller.setEnabled(true)
    controller = render()

    expect(controller.failed).toBe(true)
    expect(JSON.stringify(controller)).not.toContain('launchAtStartupFailed')
  })

  it('clears the failure flag after a later successful toggle', async () => {
    bridge.getState.mockResolvedValue({ supported: true, openAtLogin: false })
    bridge.setEnabled.mockRejectedValueOnce(new Error('denied'))
    render()
    await flushPromises()
    let controller = render()

    await controller.setEnabled(true)
    controller = render()
    expect(controller.failed).toBe(true)

    bridge.setEnabled.mockResolvedValue({ supported: true, openAtLogin: true })
    await controller.setEnabled(true)
    controller = render()

    expect(controller.failed).toBe(false)
    expect(controller.state.openAtLogin).toBe(true)
  })

  it('ignores a late rejection from an older toggle', async () => {
    bridge.getState.mockResolvedValue({ supported: true, openAtLogin: false })
    render()
    await flushPromises()
    let controller = render()

    const enableRejection = deferred<void>()
    const disableResponse = deferred<{ supported: boolean; openAtLogin: boolean }>()
    bridge.setEnabled
      .mockReturnValueOnce(enableRejection.promise)
      .mockReturnValueOnce(disableResponse.promise)

    const enabling = controller.setEnabled(true)
    const disabling = controller.setEnabled(false)

    disableResponse.resolve({ supported: true, openAtLogin: false })
    await flushPromises()
    controller = render()
    expect(controller.failed).toBe(false)
    expect(controller.saving).toBe(false)

    enableRejection.reject(new Error('denied'))
    await flushPromises()
    controller = render()
    expect(controller.failed).toBe(false)
    expect(controller.saving).toBe(false)

    await Promise.all([enabling, disabling])
  })
})
