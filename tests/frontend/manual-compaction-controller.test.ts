import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupManualCompaction, type ManualCompactionDeps } from '../../src/components/chat/panel-wiring/manual-compaction'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }), { virtual: true })

function createHarness(overrides: Partial<ManualCompactionDeps> = {}) {
  let streaming = false
  const send = vi.fn(async () => true)
  const addToast = vi.fn()
  const onChange = vi.fn()
  const controller = setupManualCompaction({
    sessionId: 'session-1',
    isStreaming: () => streaming,
    canWrite: () => true,
    send,
    addToast,
    onChange,
    startTimeoutMs: 1_000,
    ...overrides,
  })
  return {
    controller,
    send,
    addToast,
    onChange,
    setStreaming: (value: boolean) => { streaming = value },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  controllerCleanup?.()
  controllerCleanup = undefined
  vi.useRealTimers()
})

let controllerCleanup: (() => void) | undefined

describe('manual compaction controller', () => {
  it('sends /compact through the composer send bridge and reports compacting until agent_end', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    const pending = harness.controller.trigger()
    expect(harness.controller.isCompacting()).toBe(true)
    await pending

    expect(harness.send).toHaveBeenCalledWith('/compact')
    expect(harness.onChange).toHaveBeenCalled()
    harness.controller.handleEvent({ type: 'agent_start' })
    harness.controller.handleEvent({ type: 'auto_compact_completed' })
    harness.controller.handleEvent({ type: 'messages_replaced' })
    expect(harness.controller.isCompacting()).toBe(true)

    harness.controller.handleEvent({ type: 'agent_end', status: 'idle' })

    expect(harness.controller.isCompacting()).toBe(false)
    expect(harness.addToast).toHaveBeenCalledTimes(1)
    expect(harness.addToast).toHaveBeenCalledWith({ sessionId: 'session-1', title: 'contextUsageCompactDone', status: 'idle' })
  })

  it('does not toast when the run ended without a completed compaction (not enough history)', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup
    await harness.controller.trigger()

    harness.controller.handleEvent({ type: 'agent_start' })
    harness.controller.handleEvent({ type: 'message_end' })
    harness.controller.handleEvent({ type: 'agent_end', status: 'idle' })

    expect(harness.controller.isCompacting()).toBe(false)
    expect(harness.addToast).not.toHaveBeenCalled()
  })

  it('toasts a failure when agent_end carries an error', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup
    await harness.controller.trigger()

    harness.controller.handleEvent({ type: 'auto_compact_completed' })
    harness.controller.handleEvent({ type: 'agent_end', status: 'error', errorMessage: 'summary model exploded' })

    expect(harness.controller.isCompacting()).toBe(false)
    expect(harness.addToast).toHaveBeenCalledTimes(1)
    expect(harness.addToast).toHaveBeenCalledWith({
      sessionId: 'session-1',
      title: 'contextUsageCompactFailed',
      status: 'error',
      message: 'summary model exploded',
    })
  })

  it('ignores completed events from runs the button did not start', () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    harness.controller.handleEvent({ type: 'auto_compact_completed' })
    harness.controller.handleEvent({ type: 'agent_end', status: 'idle' })

    expect(harness.addToast).not.toHaveBeenCalled()
    expect(harness.send).not.toHaveBeenCalled()
  })

  it('refuses to trigger while streaming or without write access', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    harness.setStreaming(true)
    await harness.controller.trigger()
    harness.setStreaming(false)

    const readOnly = createHarness({ canWrite: () => false })
    await readOnly.controller.trigger()

    expect(harness.send).not.toHaveBeenCalled()
    expect(readOnly.send).not.toHaveBeenCalled()
    expect(harness.addToast).not.toHaveBeenCalled()
  })

  it('does not fire twice while a compaction is in flight', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()
    await harness.controller.trigger()

    expect(harness.send).toHaveBeenCalledTimes(1)
  })

  it('resets and toasts when the composer bridge is unavailable', async () => {
    const harness = createHarness({ send: vi.fn(async () => false) })
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()

    expect(harness.controller.isCompacting()).toBe(false)
    expect(harness.addToast).toHaveBeenCalledTimes(1)
    expect(harness.addToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'contextUsageCompactFailed', status: 'error' }))
  })

  it('resets via the watchdog when the send is silently dropped before any agent_start', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()
    expect(harness.controller.isCompacting()).toBe(true)

    vi.advanceTimersByTime(1_001)

    expect(harness.controller.isCompacting()).toBe(false)
    expect(harness.addToast).not.toHaveBeenCalled()
  })

  it('keeps compacting past the watchdog once agent_start arrived (long summaries are legitimate)', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()
    harness.controller.handleEvent({ type: 'agent_start' })
    vi.advanceTimersByTime(60_000)

    expect(harness.controller.isCompacting()).toBe(true)
    expect(harness.addToast).not.toHaveBeenCalled()
  })

  it('does not reset via the watchdog while a run is streaming', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()
    harness.setStreaming(true)
    vi.advanceTimersByTime(1_001)

    expect(harness.controller.isCompacting()).toBe(true)
  })

  it('drops a late auto_compact_completed from a previous run after the button was re-armed', async () => {
    const harness = createHarness()
    controllerCleanup = harness.controller.cleanup

    await harness.controller.trigger()
    harness.controller.handleEvent({ type: 'agent_end', status: 'idle' })
    expect(harness.addToast).not.toHaveBeenCalled()

    await harness.controller.trigger()
    harness.controller.handleEvent({ type: 'agent_end', status: 'idle' })

    expect(harness.addToast).not.toHaveBeenCalled()
  })

  it('cleanup clears the watchdog and the compacting flag', async () => {
    const harness = createHarness()
    await harness.controller.trigger()

    harness.controller.cleanup()
    vi.advanceTimersByTime(5_000)

    expect(harness.controller.isCompacting()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
