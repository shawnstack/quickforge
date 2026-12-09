import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { emitSessionEvent, stripSplitSessionState } from '../../server/agent-session-events.mjs'
import { appendAssistantErrorMessageOnce } from '../../server/agent-manager.mjs'
import { createConnectionProjector, projectSessionSnapshot } from '../../server/message-log.mjs'

describe('agent session events', () => {
  it('does not append a duplicate assistant error message', () => {
    const existing = [{ role: 'assistant', stopReason: 'error', errorMessage: 'failed' }]
    expect(appendAssistantErrorMessageOnce(existing, 'failed', null)).toBe(existing)
    expect(appendAssistantErrorMessageOnce([], 'failed', null)).toEqual([
      expect.objectContaining({ role: 'assistant', stopReason: 'error', errorMessage: 'failed' }),
    ])
  })
})

describe('split final-answer delivery', () => {
  it('emits the full event and lets each connection crop by its own cursor', () => {
    const messages = [
      { role: 'user', content: 'go' },
      { role: 'toolResult', toolCallId: 'tool-1' },
      { role: 'assistant', content: [{ type: 'text', text: 'final summary' }] },
    ]
    const session = {
      sessionId: 's1',
      persistedMessageStorage: 'split',
      persistedMessageCount: messages.length,
      stateVersion: 3,
      eventBus: new EventEmitter(),
    }
    let frame
    session.eventBus.on('agent_event', (event) => { frame = event })

    emitSessionEvent(session, { type: 'agent_end', messages })

    expect(frame.messages).toHaveLength(3)
    expect(frame.logVersion).toBe(1)

    const fresh = createConnectionProjector({ limit: 200 })
    const forFresh = fresh.project('s1', frame)
    expect(forFresh.messagesAfter).toBe(0)
    expect(forFresh.messages).toHaveLength(3)
    expect(forFresh.messages[2].content).toEqual([{ type: 'text', text: 'final summary' }])

    const synced = createConnectionProjector({ limit: 200 })
    synced.seed('s1', 3, 0)
    const forSynced = synced.project('s1', frame)
    expect(forSynced.messages).toBeUndefined()
    expect(forSynced.messagesSummary).toEqual({ count: 3, logVersion: 1 })
  })

  it('advances the message log version only when the message list changes', () => {
    const session = { sessionId: 's1', stateVersion: 0, eventBus: new EventEmitter() }
    const frames = []
    session.eventBus.on('agent_event', (event) => { frames.push(event) })
    const messages = [{ role: 'user', content: 'hi' }]

    emitSessionEvent(session, { type: 'agent_start', messages })
    emitSessionEvent(session, { type: 'message_update', messages })
    expect(frames.map((frame) => frame.logVersion)).toEqual([1, 1])

    emitSessionEvent(session, { type: 'message_end', messages: [...messages, { role: 'assistant', content: 'yo' }] })
    expect(frames[2].logVersion).toBe(2)
    expect(frames.map((frame) => frame.stateVersion)).toEqual([1, 2, 3])
  })
})

describe('split goal iteration metadata snapshots', () => {
  it.each(['planning', 'execution', undefined])('ships sparse %s markers with absolute seq', (kind) => {
    const marker = { goalId: 'g1', ...(kind ? { kind } : {}), iteration: 1, outcome: 'completed', finishedAt: 500 }
    const messages = [
      { role: 'user', timestamp: 100, content: 'PRIVATE HISTORY' },
      { id: 'a1', role: 'assistant', timestamp: 200, content: 'PRIVATE ANSWER', details: { privateDetail: 'PRIVATE DETAIL', quickforgeGoalIteration: marker } },
    ]
    const state = { messageStorage: 'split', stateVersion: 4, messages }
    const expected = [{ seq: 1, index: 1, id: 'a1', role: 'assistant', timestamp: 200, quickforgeGoalIteration: marker }]
    const wire = stripSplitSessionState(state)

    expect(wire.goalIterationMarkers).toEqual(expected)
    expect(wire.messagesSummary).toEqual({ count: 2, logVersion: 0 })
    expect(wire.messagesAfter).toBe(0)
    expect(wire.messages).toEqual(messages)
    expect(JSON.stringify(wire.goalIterationMarkers)).not.toContain('PRIVATE DETAIL')
    expect(JSON.stringify(wire.goalIterationMarkers)).not.toContain('PRIVATE HISTORY')
  })

  it('never leaks history beyond the requested window', () => {
    const messages = [
      { role: 'user', timestamp: 100, content: 'PRIVATE HISTORY' },
      { role: 'assistant', timestamp: 200, content: 'recent answer' },
    ]
    const wire = projectSessionSnapshot({ messages }, { limit: 1 })
    expect(wire.messagesAfter).toBe(1)
    expect(JSON.stringify(wire.messages)).not.toContain('PRIVATE HISTORY')

    const session = { sessionId: 's1', persistedMessageStorage: 'split', stateVersion: 3, eventBus: new EventEmitter() }
    let frame
    session.eventBus.on('agent_event', (event) => { frame = event })
    emitSessionEvent(session, { type: 'state', messages })
    expect(frame.goalIterationMarkers).toEqual([])

    const synced = createConnectionProjector({ limit: 1 })
    synced.seed('s1', 2, frame.logVersion)
    expect(synced.project('s1', frame).messages).toBeUndefined()
  })
})
