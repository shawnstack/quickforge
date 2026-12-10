import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  flushAllAsync,
  latestEventSource,
  sampleGoal,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent goal state sync and subscribers', () => {
  setupServerAgentTestLifecycle()

  it('adopts the goal from state frames and clears it on an explicit null', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 2, goal: sampleGoal })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'awaiting_confirmation', revision: 2 })

      source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: null })
      expect(agent.state.goal).toBeNull()

      source.emit('state', { sessionId: 'session-1', stateVersion: 4, goal: sampleGoal })
      source.emit('state', { sessionId: 'session-1', stateVersion: 5 })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1' })
    } finally {
      agent.dispose()
    }
  })

  it('applies and forwards goal_updated events', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      latestEventSource().emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...sampleGoal, status: 'running', revision: 3 },
      })
      expect(agent.state.goal).toMatchObject({ status: 'running', revision: 3 })
      expect(events.at(-1)).toMatchObject({ type: 'goal_updated' })
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('picks up the goal through a /state refresh', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ stateVersion: 2, messages: [{ role: 'user', content: 'first' }], goal: sampleGoal }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })
    try {
      await agent.syncState()
      expect(agent.state.goal).toMatchObject({ id: 'goal-1' })
    } finally {
      agent.dispose()
    }
  })

  it('exposes the authoritative session source and tracks it from state frames', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1', initialState: { source: 'acp' } })
    try {
      expect(agent.sessionSource).toBe('acp')
      latestEventSource().emit('state', { sessionId: 'session-1', stateVersion: 1, source: 'acp' })
      expect(agent.sessionSource).toBe('acp')
    } finally {
      agent.dispose()
    }
  })

  it('notifies goal subscribers when a goal-only state frame changes the goal', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    const goalEvents = () => events.filter((event) => event.type === 'goal_updated')
    try {
      const source = latestEventSource()
      expect(goalEvents()).toHaveLength(0)

      source.emit('state', { sessionId: 'session-1', stateVersion: 2, goal: sampleGoal })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
      expect(goalEvents()).toHaveLength(1)
      expect(goalEvents()[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', revision: 2 } })

      source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: { ...sampleGoal } })
      source.emit('state', { sessionId: 'session-1', stateVersion: 4, goal: { ...sampleGoal, revision: 1 } })
      expect(agent.state.goal).toMatchObject({ revision: 2 })
      expect(goalEvents()).toHaveLength(1)

      source.emit('state', { sessionId: 'session-1', stateVersion: 5, goal: { ...sampleGoal, status: 'running', revision: 3 } })
      expect(goalEvents()).toHaveLength(2)
      expect(goalEvents()[1]).toMatchObject({ type: 'goal_updated', goal: { status: 'running', revision: 3 } })

      source.emit('state', { sessionId: 'session-1', stateVersion: 6, goal: null })
      expect(agent.state.goal).toBeNull()
      expect(goalEvents()).toHaveLength(3)
      expect(goalEvents()[2]).toMatchObject({ type: 'goal_updated', goal: null })

      source.emit('state', { sessionId: 'session-1', stateVersion: 7, goal: null })
      expect(goalEvents()).toHaveLength(3)
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('notifies goal subscribers for an HTTP goal action without any SSE frame', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 4 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1' })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      await agent.updateGoal('pause')
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 4 })
      const goalEvents = events.filter((event) => event.type === 'goal_updated')
      expect(goalEvents).toHaveLength(1)
      expect(goalEvents[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', status: 'paused', revision: 4 } })
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('notifies goal subscribers when a /state refresh changes the goal', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ stateVersion: 2, messages: [{ role: 'user', content: 'first' }], goal: sampleGoal }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      await agent.syncState()
      const goalEvents = () => events.filter((event) => event.type === 'goal_updated')
      expect(goalEvents()).toHaveLength(1)
      expect(goalEvents()[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', revision: 2 } })

      await agent.syncState()
      expect(goalEvents()).toHaveLength(1)
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('does not notify goal subscribers for a superseded HTTP goal response', async () => {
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
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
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
      releaseGoal?.()
      const goal = await pending
      expect(goal).toMatchObject({ id: 'goal-2' })

      const goalEvents = events.filter((event) => event.type === 'goal_updated')
      expect(goalEvents).toHaveLength(2)
      expect(goalEvents.at(-1)).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-2' } })
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('forwards same-revision v2 activation and runtime transitions without dropping them', async () => {
    const agent = await createServerAgent({ sessionId: 'session-1' })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    const goalEvents = () => events.filter((event) => event.type === 'goal_updated')
    const baseV2 = {
      ...sampleGoal,
      id: 'goal-v2',
      revision: 2,
      phase: 'active' as const,
      activation: 'armed' as const,
      runtime: 'executing' as const,
      status: 'running' as const,
    }
    try {
      const source = latestEventSource()
      source.emit('goal_updated', { sessionId: 'session-1', goal: baseV2 })
      expect(goalEvents()).toHaveLength(1)

      source.emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...baseV2, activation: 'disarmed', status: 'paused' },
      })
      expect(agent.state.goal).toMatchObject({ id: 'goal-v2', revision: 2, activation: 'disarmed', status: 'paused' })
      expect(goalEvents()).toHaveLength(2)

      source.emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...baseV2, activation: 'armed', runtime: 'waiting_approval', status: 'awaiting_approval' },
      })
      expect(agent.state.goal).toMatchObject({ id: 'goal-v2', revision: 2, runtime: 'waiting_approval', status: 'awaiting_approval' })
      expect(goalEvents()).toHaveLength(3)

      source.emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...baseV2, activation: 'armed', runtime: 'waiting_approval', status: 'awaiting_approval' },
      })
      expect(goalEvents()).toHaveLength(3)
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('rejects a stale /state response after a same-revision SSE disarm landed', async () => {
    const armedV2 = {
      ...sampleGoal,
      id: 'goal-v2-race',
      revision: 2,
      phase: 'active' as const,
      activation: 'armed' as const,
      runtime: 'executing' as const,
      status: 'running' as const,
    }
    const disarmedV2 = {
      ...armedV2,
      activation: 'disarmed' as const,
      status: 'paused' as const,
    }
    let releaseState: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return await new Promise((resolve) => {
          releaseState = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              stateVersion: 2,
              messages: [{ role: 'user', content: 'first' }],
              goal: armedV2,
            }),
          })
        })
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })
    try {
      const source = latestEventSource()
      source.emit('goal_updated', { sessionId: 'session-1', goal: armedV2 })
      expect(agent.state.goal).toMatchObject({ activation: 'armed', status: 'running' })

      const pendingSync = agent.syncState()
      await flushAllAsync()
      expect(releaseState).not.toBeNull()

      source.emit('goal_updated', { sessionId: 'session-1', goal: disarmedV2 })
      expect(agent.state.goal).toMatchObject({ activation: 'disarmed', status: 'paused' })

      releaseState?.()
      await pendingSync
      expect(agent.state.goal).toMatchObject({ id: 'goal-v2-race', revision: 2, activation: 'disarmed', status: 'paused' })
    } finally {
      agent.dispose()
    }
  })
})
