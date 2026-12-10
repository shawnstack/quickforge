import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  deferred,
  flushAllAsync,
  latestEventSource,
  sampleGoal,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent goal concurrency and version guards', () => {
  setupServerAgentTestLifecycle()

  it('does not let a late /state null clear a newer goal_updated frame', async () => {
    let releaseState: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return await new Promise((resolve) => {
          releaseState = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({ stateVersion: 2, messages: [], goal: null }),
          })
        })
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1', initialState: { stateVersion: 1 } })
    try {
      const pending = agent.syncState()
      await flushAllAsync()
      expect(releaseState).not.toBeNull()

      latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1' })

      releaseState?.()
      await pending
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
    } finally {
      agent.dispose()
    }
  })

  it('prefers a goal_updated frame over a late /state snapshot but still applies its messages', async () => {
    let releaseState: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return await new Promise((resolve) => {
          releaseState = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              stateVersion: 2,
              messages: [
                { role: 'user', content: 'first' },
                { role: 'assistant', content: 'second' },
              ],
              goal: { ...sampleGoal, status: 'running', revision: 1 },
            }),
          })
        })
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-1', initialState: { stateVersion: 1 } })
    try {
      const pending = agent.syncState()
      await flushAllAsync()
      expect(releaseState).not.toBeNull()

      latestEventSource().emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...sampleGoal, status: 'running', revision: 5 },
      })
      expect(agent.state.goal).toMatchObject({ revision: 5 })

      releaseState?.()
      await pending
      expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })
      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second'])
    } finally {
      agent.dispose()
    }
  })

  it('keeps an in-flight message reconcile when a goal frame arrives', async () => {
    let releaseMessages: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/agents/session-1/messages')) {
        return await new Promise((resolve) => {
          releaseMessages = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              after: 2,
              count: 4,
              hasMore: false,
              messages: [
                { role: 'user', content: 'third' },
                { role: 'assistant', content: 'fourth' },
              ],
            }),
          })
        })
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
        ] as AgentMessage[],
        stateVersion: 1,
      },
    })
    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 4 } })
      await flushAllAsync()
      expect(releaseMessages).not.toBeNull()

      source.emit('goal_updated', { sessionId: 'session-1', goal: { ...sampleGoal, revision: 7 } })
      releaseMessages?.()
      await flushAllAsync()

      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third', 'fourth'])
      expect(agent.state.goal).toMatchObject({ revision: 7 })
    } finally {
      agent.dispose()
    }
  })

  it('keeps an in-flight message reconcile when a state frame changes the goal', async () => {
    let releaseMessages: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/agents/session-1/messages')) {
        return await new Promise((resolve) => {
          releaseMessages = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              after: 2,
              count: 4,
              hasMore: false,
              messages: [
                { role: 'user', content: 'third' },
                { role: 'assistant', content: 'fourth' },
              ],
            }),
          })
        })
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
        ] as AgentMessage[],
        stateVersion: 1,
      },
    })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 4 } })
      await flushAllAsync()
      expect(releaseMessages).not.toBeNull()

      source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: sampleGoal })
      expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)

      releaseMessages?.()
      await flushAllAsync()

      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third', 'fourth'])
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('adopts a newer same-goal revision even when SSE already made the messages newest', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const stateSnapshot = deferred<Record<string, unknown>>()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => stateSnapshot.promise,
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
        stateVersion: 1,
        goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
      },
    })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      const pending = agent.syncState()
      await flushAllAsync()

      latestEventSource().emit('state', {
        sessionId: 'session-1',
        stateVersion: 5,
        messages: [
          { role: 'user', content: 'cached' },
          { role: 'assistant', content: 'sse-newest' },
        ],
      })
      expect(agent.state.messages.map((message) => message.content)).toEqual(['cached', 'sse-newest'])

      stateSnapshot.resolve({
        stateVersion: 2,
        messages: [
          { role: 'user', content: 'cached' },
          { role: 'assistant', content: 'stale' },
        ],
        goal: { ...sampleGoal, status: 'paused', revision: 3 },
      })
      await pending

      expect(agent.state.messages.map((message) => message.content)).toEqual(['cached', 'sse-newest'])
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 3 })
      expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('adopts a newer same-goal revision when a local message change supersedes the snapshot', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const stateSnapshot = deferred<Record<string, unknown>>()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => stateSnapshot.promise,
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [] as AgentMessage[],
        stateVersion: 1,
        goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
      },
    })
    const events: Array<Record<string, unknown>> = []
    const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
    try {
      const pending = agent.syncState()
      await flushAllAsync()

      latestEventSource().emit('state', {
        sessionId: 'session-1',
        stateVersion: 5,
        messages: [{ role: 'user', content: 'sse-newest' }],
      })
      expect(agent.state.messages.map((message) => message.content)).toEqual(['sse-newest'])

      stateSnapshot.resolve({
        stateVersion: 5,
        messages: [{ role: 'user', content: 'stale' }],
        goal: { ...sampleGoal, status: 'paused', revision: 3 },
      })
      await pending

      expect(agent.state.messages.map((message) => message.content)).toEqual(['sse-newest'])
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 3 })
      expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('keeps an older revision, a cross-id goal and an explicit null behind the version guard', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const blocked: Array<{ label: string; goal: unknown }> = [
      { label: 'an older revision', goal: { ...sampleGoal, status: 'paused', revision: 1 } },
      { label: 'a cross-id goal', goal: { ...sampleGoal, id: 'goal-2', revision: 9 } },
      { label: 'an explicit null clear', goal: null },
    ]
    for (const { label, goal } of blocked) {
      const stateSnapshot = deferred<Record<string, unknown>>()
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => stateSnapshot.promise,
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({
        sessionId: 'session-1',
        initialState: {
          messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
          stateVersion: 1,
          goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
        },
      })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        const pending = agent.syncState()
        await flushAllAsync()
        latestEventSource().emit('state', {
          sessionId: 'session-1',
          stateVersion: 5,
          messages: [
            { role: 'user', content: 'cached' },
            { role: 'assistant', content: 'sse-newest' },
          ],
        })
        stateSnapshot.resolve({
          stateVersion: 2,
          messages: [{ role: 'user', content: 'stale' }],
          goal,
        })
        await pending

        expect(agent.state.goal, label).toMatchObject({ id: 'goal-1', status: 'running', revision: 2 })
        expect(events.filter((event) => event.type === 'goal_updated'), label).toHaveLength(0)
      } finally {
        unsubscribe()
        agent.dispose()
      }
    }
  })

  it('rejects a deferred snapshot whose goal was superseded by a goal frame mid-flight', async () => {
    const { normalizeGoalState } = await import('../../src/lib/goal')
    const stateSnapshot = deferred<Record<string, unknown>>()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => stateSnapshot.promise,
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
        stateVersion: 1,
        goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
      },
    })
    try {
      const pending = agent.syncState()
      await flushAllAsync()

      latestEventSource().emit('state', {
        sessionId: 'session-1',
        stateVersion: 5,
        messages: [
          { role: 'user', content: 'cached' },
          { role: 'assistant', content: 'sse-newest' },
        ],
      })
      latestEventSource().emit('goal_updated', {
        sessionId: 'session-1',
        goal: { ...sampleGoal, status: 'running', revision: 5 },
      })
      expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 5 })

      stateSnapshot.resolve({
        stateVersion: 2,
        messages: [{ role: 'user', content: 'stale' }],
        goal: { ...sampleGoal, status: 'paused', revision: 6 },
      })
      await pending

      expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'running', revision: 5 })
    } finally {
      agent.dispose()
    }
  })
})
