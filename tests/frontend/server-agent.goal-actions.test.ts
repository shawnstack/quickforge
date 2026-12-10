import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  flushAllAsync,
  latestEventSource,
  sampleGoal,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent goal actions', () => {
  setupServerAgentTestLifecycle()

  it.each([
    ['resume', 'awaiting_confirmation', false],
    ['extend_resume', 'awaiting_confirmation', false],
    ['extend_resume', 'paused', true],
  ] as const)('adopts authoritative %s response %s without assuming execution', async (action, status, planConfirmed) => {
    const { buildGoalCardViewModel } = await import('../../src/components/chat/panel-decoration/goal-card')
    const { runGoalUiAction, getGoalUiState, clearGoalUi } = await import('../../src/lib/goal-ui')
    const initial = { ...sampleGoal, status: 'paused', planConfirmed, usage: { iterations: 99, activeDurationMs: 99_000_000 } }
    const returned = {
      ...initial,
      status,
      revision: initial.revision + 1,
      budget: { maxIterations: 16, maxActiveDurationMs: 3_600_000 },
    }
    const response = (goal: unknown) => ({ ok: true, status: 200, json: async () => ({ goal, isStreaming: false }) })
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: initial })
      const fetchMock = vi.fn()
      if (action === 'extend_resume') fetchMock.mockResolvedValueOnce(response(initial))
      fetchMock.mockResolvedValueOnce(response(returned))
      vi.stubGlobal('fetch', fetchMock)
      const pending = runGoalUiAction('session-1', initial.id, action, async () => {
        const result = await agent.updateGoal(action, undefined, { goalId: initial.id, expectedRevision: initial.revision })
        expect(result).toMatchObject({ status, planConfirmed, revision: returned.revision })
      })
      expect(getGoalUiState('session-1', initial.id).pending).toBe(true)
      expect(agent.state.goal).toMatchObject({ status: 'paused', planConfirmed })
      await pending
      expect(getGoalUiState('session-1', initial.id)).toMatchObject({ pending: false, error: null })
      expect(agent.state.goal).toMatchObject(returned)
      const model = buildGoalCardViewModel(agent.state.goal!)
      expect(model.resumable).toBe(status === 'paused' || status === 'awaiting_confirmation')
      expect(model.pausable).toBe(false)
      expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1)
    } finally { agent.dispose(); clearGoalUi('session-1', initial.id) }
  })

  it('attaches the machine error code to the thrown goal-action HTTP failure', async () => {
    const response = (body: unknown, status: number) => ({ ok: status === 200, status, json: async () => body })
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'x', code: 'GOAL_ACTIVE' }, 409))
      vi.stubGlobal('fetch', fetchMock)
      await expect(agent.updateGoal('pause')).rejects.toMatchObject({ message: 'x', code: 'GOAL_ACTIVE' })
    } finally { agent.dispose() }
  })

  it('keeps the goal-action HTTP failure code-less when the body has no code', async () => {
    const response = (body: unknown, status: number) => ({ ok: status === 200, status, json: async () => body })
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'x' }, 409))
      vi.stubGlobal('fetch', fetchMock)
      const failure = await agent.updateGoal('pause').then(() => null, (error: unknown) => error)
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toBe('x')
      expect('code' in (failure as object)).toBe(false)
    } finally { agent.dispose() }
  })

  describe('extend_resume', () => {
    const exhausted = { ...sampleGoal, status: 'paused', usage: { iterations: 99, activeDurationMs: 99_000_000 } }
    const options = { goalId: exhausted.id, expectedRevision: exhausted.revision }
    const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body })

    it('strictly preflights GET then posts exactly three fields, never objective', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
          .mockResolvedValueOnce(response({ goal: { ...exhausted, revision: exhausted.revision + 1, status: 'running' } }))
        vi.stubGlobal('fetch', fetchMock)
        await agent.updateGoal('extend_resume', 'must not send', options)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock.mock.calls[0][0]).toBe('/api/agents/session-1/state')
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' })
        expect(fetchMock.mock.calls[1][0]).toBe('/api/agents/session-1/goal')
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: 'extend_resume', ...options })
        expect(agent.state.goal?.status).toBe('running')
      } finally { agent.dispose() }
    })

    it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN])('rejects unsafe revision %s before any fetch', async (expectedRevision) => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('extend_resume', undefined, { ...options, expectedRevision })).rejects.toThrow()
        expect(fetchMock).not.toHaveBeenCalled()
      } finally { agent.dispose() }
    })

    it.each([
      { goal: { ...exhausted, revision: exhausted.revision - 1 }, isStreaming: false },
      { goal: { ...exhausted, revision: exhausted.revision + 1 }, isStreaming: false },
      { goal: { ...exhausted, id: 'other' }, isStreaming: false },
      { goal: { ...exhausted, sessionId: 'other' }, isStreaming: false },
      { goal: exhausted },
      { goal: exhausted, isStreaming: true },
      { goal: { ...exhausted, status: 'running' }, isStreaming: false },
      { goal: { ...exhausted, usage: { iterations: 0, activeDurationMs: 0 } }, isStreaming: false },
    ])('refuses unsafe preflight without POST or retries: %j', async (snapshot) => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const fetchMock = vi.fn().mockResolvedValue(response(snapshot))
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(1)
      } finally { agent.dispose() }
    })

    it.each([false, true])('reconciles failed POST once without retry (network=%s)', async (network) => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
        if (network) fetchMock.mockRejectedValueOnce(new Error('offline'))
        else fetchMock.mockResolvedValueOnce(response({ error: 'conflict' }, 409))
        fetchMock.mockResolvedValueOnce(response({ goal: { ...exhausted, revision: exhausted.revision + 1 }, isStreaming: false }))
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow(network ? 'offline' : 'conflict')
        expect(fetchMock).toHaveBeenCalledTimes(3)
        expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1)
        expect(agent.state.goal?.revision).toBe(exhausted.revision + 1)
      } finally { agent.dispose() }
    })

    it.each([false, true])('fails closed on HTTP GET errors (after POST=%s)', async (afterPost) => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const fetchMock = vi.fn()
        if (afterPost) fetchMock.mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
          .mockResolvedValueOnce(response({ error: 'conflict' }, 409))
        fetchMock.mockResolvedValue(response({}, 503))
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow(afterPost ? 'goalBudgetReconcileFailed' : 'HTTP 503')
        expect(fetchMock).toHaveBeenCalledTimes(afterPost ? 3 : 1)
        expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(afterPost ? 1 : 0)
      } finally { agent.dispose() }
    })

    it('cancels during preflight without dispatch even if fetch ignores abort', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        const controller = new AbortController()
        const fetchMock = vi.fn(async () => {
          controller.abort()
          return response({ goal: exhausted, isStreaming: false })
        })
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('extend_resume', undefined, { ...options, signal: controller.signal })).rejects.toThrow()
        expect(fetchMock).toHaveBeenCalledTimes(1)
      } finally { agent.dispose() }
    })

    it('keeps shared pending after closing until an already dispatched POST settles', async () => {
      const { runGoalUiAction, getGoalUiState, clearGoalUi } = await import('../../src/lib/goal-ui')
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
        let finish!: (value: unknown) => void
        const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
          .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
        vi.stubGlobal('fetch', fetchMock)
        const controller = new AbortController()
        const action = runGoalUiAction('session-1', exhausted.id, 'extend_resume', () => agent.updateGoal('extend_resume', undefined, { ...options, signal: controller.signal }))
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
        controller.abort()
        expect(getGoalUiState('session-1', exhausted.id).pending).toBe(true)
        expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false)
        finish(response({ goal: exhausted }))
        await action
        expect(getGoalUiState('session-1', exhausted.id).pending).toBe(false)
      } finally { clearGoalUi('session-1', exhausted.id); agent.dispose() }
    })
  })

  it('posts a goal action and adopts the authoritative response', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 4 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const goal = await agent.updateGoal('pause')
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/goal',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'pause' }) }),
      )
      expect(goal).toMatchObject({ status: 'paused', revision: 4 })
      expect(agent.state.goal).toMatchObject({ status: 'paused', revision: 4 })
    } finally {
      agent.dispose()
    }
  })

  it('sends the revised objective and surfaces HTTP failures without dropping the goal', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      agent.state.goal = normalizeGoalState(sampleGoal)

      const reviseFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, objective: 'New scope', revision: 5 } }),
      }))
      vi.stubGlobal('fetch', reviseFetch)
      await agent.updateGoal('revise', 'New scope')
      expect(reviseFetch).toHaveBeenCalledWith(
        '/api/agents/session-1/goal',
        expect.objectContaining({ body: JSON.stringify({ action: 'revise', objective: 'New scope' }) }),
      )
      expect(agent.state.goal).toMatchObject({ objective: 'New scope', revision: 5 })

      const failingFetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'goal update failed' }) }))
      vi.stubGlobal('fetch', failingFetch)
      await expect(agent.updateGoal('confirm')).rejects.toThrow('goal update failed')
      expect(agent.state.goal).toMatchObject({ objective: 'New scope', revision: 5 })
    } finally {
      agent.dispose()
    }
  })

  it('never lets a stale HTTP action response overwrite a newer goal', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 1 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      latestEventSource().emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...sampleGoal, status: 'running', revision: 5 },
      })
      expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })

      const goal = await agent.updateGoal('pause')
      expect(goal).toMatchObject({ status: 'running', revision: 5 })
      expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })
    } finally {
      agent.dispose()
    }
  })

  it('does not let an in-flight action response overwrite a newer goal identity', async () => {
    let releaseGoal: (() => void) | null = null
    const fetchMock = vi.fn(async () => await new Promise((resolve) => {
      releaseGoal = () => resolve({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 9 } }),
      })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const source = latestEventSource()
      source.emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
      const pending = agent.updateGoal('pause')
      await flushAllAsync()
      expect(releaseGoal).not.toBeNull()

      source.emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...sampleGoal, id: 'goal-2', status: 'running', revision: 1 },
      })
      expect(agent.state.goal).toMatchObject({ id: 'goal-2', status: 'running' })

      releaseGoal?.()
      const goal = await pending
      expect(agent.state.goal).toMatchObject({ id: 'goal-2', status: 'running' })
      expect(goal).toMatchObject({ id: 'goal-2' })
    } finally {
      agent.dispose()
    }
  })

  it('does not let an in-flight action response resurrect a cleared goal', async () => {
    let releaseGoal: (() => void) | null = null
    const fetchMock = vi.fn(async () => await new Promise((resolve) => {
      releaseGoal = () => resolve({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, status: 'cancelled', revision: 9 } }),
      })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const source = latestEventSource()
      source.emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
      const pending = agent.updateGoal('cancel')
      await flushAllAsync()

      source.emit('goal_updated', { sessionId: 'session-1', goal: null })
      expect(agent.state.goal).toBeNull()

      releaseGoal?.()
      const goal = await pending
      expect(agent.state.goal).toBeNull()
      expect(goal).toBeNull()
    } finally {
      agent.dispose()
    }
  })

  it.each([503, 200])('reports a translated save refresh error for HTTP %s', async (status) => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => ({}) })))
      await expect(agent.refreshGoalForSave(sampleGoal.id, new AbortController().signal)).rejects.toThrow(
        status === 503 ? 'Failed to refresh goal state (HTTP 503)' : 'Cannot safely refresh the current goal state',
      )
    } finally {
      agent.dispose()
    }
  })

  it('times out a hung goal action instead of leaving the card pending forever', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }))
      vi.stubGlobal('fetch', fetchMock)
      vi.useFakeTimers()
      const pending = agent.updateGoal('accept')
      const assertion = expect(pending).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(30_000)
      await assertion
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/goal',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'accept' }) }),
      )
    } finally {
      agent.dispose()
    }
  })

  it('preserves the goal when an action response omits the payload', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      agent.state.goal = normalizeGoalState(sampleGoal)
      const goal = await agent.updateGoal('pause')
      expect(goal).toMatchObject({ id: 'goal-1', revision: 2, status: 'awaiting_confirmation' })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
    } finally {
      agent.dispose()
    }
  })
})
