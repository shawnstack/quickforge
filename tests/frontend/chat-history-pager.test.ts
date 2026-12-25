import { describe, expect, it, vi } from 'vitest'
import { createHistoryPager } from '../../src/components/chat/panel-host/helpers'
import { handleCoreAgentLifecycleEvent } from '../../src/components/chat/panel-host/agent-event-handler'
import { deferred } from './helpers/server-agent-test-helpers'

describe('chat history pager', () => {
  it('prefers local pages and never locks scrolling while waiting for a missing prefix', async () => {
    const pending = deferred<boolean>()
    const release = vi.fn()
    const begin = vi.fn(() => release)
    const agent = { messageOffset: 20, hydrateFullHistory: vi.fn(async (before: () => void) => {
      const success = await pending.promise
      if (success) before()
      return success
    }) }
    const surface = { getWindowStart: vi.fn(() => 2), loadMoreMessages: vi.fn(), captureScrollAnchor: vi.fn() }
    const load = createHistoryPager(agent as never, () => surface as never, begin)
    await load()
    expect(surface.loadMoreMessages).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledOnce()
    expect(agent.hydrateFullHistory).not.toHaveBeenCalled()
    surface.getWindowStart.mockReturnValue(0)
    const first = load()
    const second = load()
    expect(begin).toHaveBeenCalledOnce()
    expect(agent.hydrateFullHistory).toHaveBeenCalledOnce()
    expect(surface.captureScrollAnchor).not.toHaveBeenCalled()
    pending.resolve(true)
    await Promise.all([first, second])
    expect(surface.captureScrollAnchor).toHaveBeenCalledOnce()
    agent.messageOffset = 0
    await load()
    expect(agent.hydrateFullHistory).toHaveBeenCalledOnce()
  })

  it('allows a new gesture after failure and never captures a different session after disposal', async () => {
    const captureScrollAnchor = vi.fn()
    let mounted = true
    const agent = { messageOffset: 50, hydrateFullHistory: vi.fn().mockResolvedValueOnce(false)
      .mockImplementationOnce(async (before) => { await Promise.resolve(); before(); return true }) }
    const load = createHistoryPager(agent as never, () => mounted ? { getWindowStart: () => 0, captureScrollAnchor } as never : null, vi.fn())
    await load()
    const retry = load()
    mounted = false
    await retry
    expect(agent.hydrateFullHistory).toHaveBeenCalledTimes(2)
    expect(captureScrollAnchor).not.toHaveBeenCalled()
  })

  it('does not take over the viewport when a stream start is replayed during reading', () => {
    const scrollSync = { enable: vi.fn(), scheduleScrollToBottom: vi.fn(), isEnabled: false }
    handleCoreAgentLifecycleEvent({ type: 'agent_start' }, {
      decoratePipeline: { resetProcessHandoff: vi.fn() }, setReplyWaiting: vi.fn(),
      syncProcessStreamingState: vi.fn(), scheduleDecorateRef: {}, scrollSync,
    } as never)
    expect(scrollSync.enable).not.toHaveBeenCalled()
    expect(scrollSync.scheduleScrollToBottom).not.toHaveBeenCalled()
  })
})
