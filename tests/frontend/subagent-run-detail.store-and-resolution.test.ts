import { describe, expect, it } from 'vitest'
import type { SubagentRunPayload, SubagentRunStatus } from '../../src/lib/subagent-run-detail'
import {
  MAX_SUBAGENT_RUN_SNAPSHOTS,
  SubagentRunStore,
  normalizeOpenSubagentRunRequest,
  resolveSubagentRunPayloadForOpen,
  shouldPublishSubagentRunPayload,
  subagentRunFingerprint,
} from '../../src/lib/subagent-run-detail'
import { createTestSubagentRunPayload as testPayload } from './helpers/subagent-run-detail-test-helpers'

describe('subagent run event normalization', () => {
  it('accepts a valid open request', () => {
    const request = normalizeOpenSubagentRunRequest({ runId: 'run-1', payload: { runId: 'run-1' } })
    expect(request?.runId).toBe('run-1')
    expect(request?.payload?.runId).toBe('run-1')
  })

  it('rejects invalid or missing run ids', () => {
    expect(normalizeOpenSubagentRunRequest(undefined)).toBeUndefined()
    expect(normalizeOpenSubagentRunRequest('run-1')).toBeUndefined()
    expect(normalizeOpenSubagentRunRequest({ runId: '  ' })).toBeUndefined()
    expect(normalizeOpenSubagentRunRequest({})).toBeUndefined()
  })
})

describe('subagent run open/publish resolution', () => {
  it('uses the latest matching canonical store snapshot when opening', () => {
    const renderer = testPayload('call-1', 'running', { canonicalToolCallId: 'call-1', output: 'renderer' })
    const latest = testPayload('call-1', 'done', { canonicalToolCallId: 'call-1', output: 'latest' })
    expect(resolveSubagentRunPayloadForOpen(renderer, latest)).toBe(latest)
  })

  it('keeps each same-name/task historical payload independent from the store', () => {
    const first = testPayload('explore:Find', 'done', { output: 'first' })
    const second = testPayload('explore:Find', 'done', { output: 'second' })
    expect(resolveSubagentRunPayloadForOpen(first, second)).toBe(first)
    expect(resolveSubagentRunPayloadForOpen(second, first)).toBe(second)
  })

  it('publishes canonical recovery terminal states over existing non-terminal snapshots', () => {
    const done = testPayload('call-1', 'done', { canonicalToolCallId: 'call-1' })
    const error = testPayload('call-1', 'error', { canonicalToolCallId: 'call-1' })
    expect(shouldPublishSubagentRunPayload(done, testPayload('call-1', 'called', { canonicalToolCallId: 'call-1' }))).toBe(true)
    expect(shouldPublishSubagentRunPayload(error, testPayload('call-1', 'running', { canonicalToolCallId: 'call-1' }))).toBe(true)
  })

  it('does not let renderer overwrite a terminal snapshot with older running data', () => {
    const running = testPayload('call-1', 'running', { canonicalToolCallId: 'call-1' })
    expect(shouldPublishSubagentRunPayload(running, testPayload('call-1', 'done', { canonicalToolCallId: 'call-1' }))).toBe(false)
    expect(shouldPublishSubagentRunPayload(running, testPayload('call-1', 'error', { canonicalToolCallId: 'call-1' }))).toBe(false)
  })

  it('only publishes a first snapshot when it is canonical and otherwise leaves existing SSE snapshots authoritative', () => {
    const running = testPayload('call-1', 'running', { canonicalToolCallId: 'call-1' })
    const done = testPayload('call-1', 'done', { canonicalToolCallId: 'call-1' })
    expect(shouldPublishSubagentRunPayload(running)).toBe(true)
    expect(shouldPublishSubagentRunPayload(testPayload('explore:Find', 'done'))).toBe(false)
    expect(shouldPublishSubagentRunPayload(running, running)).toBe(false)
    expect(shouldPublishSubagentRunPayload(done, done)).toBe(false)
  })
})

describe('SubagentRunStore', () => {
  function storePayload(runId: string, status: SubagentRunStatus = 'running', overrides: Partial<SubagentRunPayload> = {}): SubagentRunPayload {
    const merged = {
      runId,
      name: 'explore',
      label: 'Explore',
      task: 'T',
      context: '',
      expectedOutput: '',
      status,
      statusLabel: 'Explore running',
      timing: { durationMs: 1 },
      toolCalls: 1,
      allowedTools: [] as string[],
      traceMessages: [] as unknown[],
      tools: [] as unknown[],
      pendingToolCalls: [] as string[],
      input: '',
      details: '',
      output: '',
      detailed: false,
      ...overrides,
    }
    return { ...merged, fingerprint: subagentRunFingerprint(merged) }
  }

  it('deduplicates identical fingerprints and notifies listeners only on change', () => {
    const store = new SubagentRunStore()
    const seen: string[] = []
    store.subscribe((next) => seen.push(next.fingerprint))
    expect(store.publish(storePayload('run-1'))).toBe(true)
    expect(store.publish(storePayload('run-1'))).toBe(false)
    expect(seen.length).toBe(1)
    expect(store.publish(storePayload('run-1', 'done'))).toBe(true)
    expect(seen.length).toBe(2)
    expect(store.get('run-1')?.status).toBe('done')
  })

  it('rejects payloads without a run id', () => {
    const store = new SubagentRunStore()
    expect(store.publish({ ...storePayload('run-1'), runId: '' })).toBe(false)
    expect(store.size).toBe(0)
  })

  it('unsubscribes without affecting other listeners', () => {
    const store = new SubagentRunStore()
    const a: string[] = []
    const b: string[] = []
    const unsubscribeA = store.subscribe((next) => a.push(next.runId))
    store.subscribe((next) => b.push(next.runId))
    unsubscribeA()
    store.publish(storePayload('run-1'))
    expect(a).toEqual([])
    expect(b).toEqual(['run-1'])
  })

  it('isolates listener exceptions from the publish chain', () => {
    const store = new SubagentRunStore()
    const after: string[] = []
    store.subscribe(() => { throw new Error('boom') })
    store.subscribe((next) => after.push(next.runId))
    expect(() => store.publish(storePayload('run-1'))).not.toThrow()
    expect(after).toEqual(['run-1'])
    store.publish(storePayload('run-2'))
    expect(after).toEqual(['run-1', 'run-2'])
  })

  it('evicts the oldest snapshot beyond the capacity cap', () => {
    const store = new SubagentRunStore()
    for (let i = 0; i < MAX_SUBAGENT_RUN_SNAPSHOTS; i++) {
      store.publish(storePayload(`run-${i}`))
    }
    expect(store.get('run-0')).toBeDefined()
    store.publish(storePayload('overflow'))
    expect(store.get('run-0')).toBeUndefined()
    expect(store.get('run-1')).toBeDefined()
    expect(store.get('overflow')).toBeDefined()
    expect(store.size).toBe(MAX_SUBAGENT_RUN_SNAPSHOTS)
  })

  it('does not refresh insertion order when re-publishing an existing key', () => {
    const store = new SubagentRunStore()
    store.publish(storePayload('run-1'))
    store.publish(storePayload('run-2'))
    store.publish(storePayload('run-1', 'done'))
    store.publish(storePayload('run-3'))
    for (let i = 4; i <= MAX_SUBAGENT_RUN_SNAPSHOTS + 1; i++) {
      store.publish(storePayload(`run-${i}`))
    }
    expect(store.get('run-1')).toBeUndefined()
    expect(store.get('run-2')).toBeDefined()
  })

  it('clear() drops snapshots but keeps subscriptions', () => {
    const store = new SubagentRunStore()
    const seen: string[] = []
    store.subscribe((next) => seen.push(next.runId))
    store.publish(storePayload('run-1'))
    store.clear()
    expect(store.get('run-1')).toBeUndefined()
    expect(store.size).toBe(0)
    store.publish(storePayload('run-2'))
    expect(seen).toEqual(['run-1', 'run-2'])
  })
})
