import { describe, expect, it } from 'vitest'
import {
  MAX_SUBAGENT_TOOL_SUMMARY_RUNS,
  MAX_TERMINAL_SUBAGENT_RUNS,
  SubagentToolSummaryMemory,
  currentSubagentToolSummaries,
  currentSubagentToolSummariesWithMemory,
  extractLatestTerminalSubagentRuns,
  extractRunningSubagentRuns,
} from '../../src/lib/subagent-run-detail'
import {
  createTestSubagentRunPayload as testPayload,
  subagentRunTestI18n as t,
} from './helpers/subagent-run-detail-test-helpers'

describe('terminal subagent run extraction', () => {
  const call = (id: string, task: string, name = 'explore') => ({
    role: 'assistant',
    content: [{ type: 'toolCall', id, name: 'run_subagent', arguments: { subagent: name, task } }],
  })
  const result = (id: string, options: { timestamp?: number; isError?: boolean; canonicalId?: string } = {}) => ({
    role: 'toolResult',
    toolName: 'run_subagent',
    toolCallId: id,
    timestamp: options.timestamp,
    isError: options.isError,
    content: [{ type: 'text', text: options.isError ? 'failed' : 'done' }],
    details: options.canonicalId ? { toolCallId: options.canonicalId } : {},
  })

  it('pairs calls/results, ignores pending, malformed, and non-run messages, and keeps done/error', () => {
    const runs = extractLatestTerminalSubagentRuns([
      call('done-1', 'Done task'),
      result('done-1'),
      call('error-1', 'Error task', 'general'),
      result('error-1', { isError: true }),
      call('pending-1', 'Pending task'),
      result('pending-1'),
      { role: 'assistant', content: [{ type: 'toolCall', name: 'run_subagent', arguments: {} }] },
      { role: 'toolResult', toolName: 'read_file', toolCallId: 'done-1', content: [] },
    ], new Set(['pending-1']), 'compact', t)

    expect(runs.map((run) => [run.runId, run.status])).toEqual([
      ['error-1', 'error'],
      ['done-1', 'done'],
    ])
  })

  it('sorts timestamps before message-index fallbacks and deduplicates canonical ids', () => {
    const runs = extractLatestTerminalSubagentRuns([
      call('old', 'Old'),
      result('old'),
      call('new', 'New'),
      result('new', { timestamp: 200 }),
      result('new', { timestamp: 100 }),
    ], [], 'compact', t, 5)

    expect(runs.map((run) => run.task)).toEqual(['New', 'Old'])
  })

  it('clamps limit to 1..MAX_TERMINAL_SUBAGENT_RUNS and follows the current rollback message array', () => {
    expect(MAX_TERMINAL_SUBAGENT_RUNS).toBe(100)
    const messages = Array.from({ length: 7 }, (_, index) => [
      call(`id-${index}`, `Task ${index}`),
      result(`id-${index}`, { timestamp: index }),
    ]).flat()
    expect(extractLatestTerminalSubagentRuns(messages, [], 'compact', t, 99)).toHaveLength(7)
    expect(extractLatestTerminalSubagentRuns(messages, [], 'compact', t, 0)).toHaveLength(1)

    const overflow = Array.from({ length: 105 }, (_, index) => [
      call(`overflow-${index}`, `Task ${index}`),
      result(`overflow-${index}`, { timestamp: index }),
    ]).flat()
    expect(extractLatestTerminalSubagentRuns(overflow, [], 'compact', t, MAX_TERMINAL_SUBAGENT_RUNS + 50)).toHaveLength(MAX_TERMINAL_SUBAGENT_RUNS)

    const rolledBack = messages.slice(0, 4)
    expect(extractLatestTerminalSubagentRuns(rolledBack, [], 'compact', t).map((run) => run.task)).toEqual(['Task 1', 'Task 0'])
  })

  it('returns lightweight payloads while keeping identity, status, timing and output', () => {
    const runs = extractLatestTerminalSubagentRuns([
      call('done-1', 'Find the entry point'),
      {
        role: 'toolResult',
        toolName: 'run_subagent',
        toolCallId: 'done-1',
        timestamp: 100,
        content: [{ type: 'text', text: 'Found the entry' }],
        details: {
          label: 'Explore',
          messages: [
            { role: 'assistant', content: [{ type: 'text', text: 'Plan' }] },
            { role: 'toolResult', toolCallId: 'missing', content: [] },
          ],
          quickforgeTiming: { durationMs: 1200 },
        },
      },
      call('error-1', 'Summarize', 'general'),
      {
        role: 'toolResult',
        toolName: 'run_subagent',
        toolCallId: 'error-1',
        timestamp: 200,
        isError: true,
        content: [{ type: 'text', text: 'build failed' }],
      },
    ], [], 'compact', t)

    expect(runs.map((run) => run.runId)).toEqual(['error-1', 'done-1'])

    const done = runs[1]
    expect(done.canonicalToolCallId).toBe('done-1')
    expect(done.name).toBe('explore')
    expect(done.label).toBe('Explore')
    expect(done.task).toBe('Find the entry point')
    expect(done.status).toBe('done')
    expect(done.statusLabel).toBe('Explore completed')
    expect(done.timing?.durationMs).toBe(1200)
    expect(done.output).toBe('Found the entry')

    const error = runs[0]
    expect(error.status).toBe('error')
    expect(error.errorMessage).toBe('build failed')

    for (const run of runs) {
      expect(run.traceMessages).toEqual([])
      expect(run.input).toBe('')
      expect(run.details).toBe('')
    }
  })
})

describe('running subagent run extraction', () => {
  const call = (id: string, task: string, subagent: unknown = 'explore') => ({
    role: 'assistant',
    content: [{ type: 'toolCall', id, name: 'run_subagent', arguments: { subagent, task } }],
  })

  it('collects only pending run_subagent calls as running payloads keyed by toolCallId', () => {
    const runs = extractRunningSubagentRuns([
      call('run-1', 'Investigate the server architecture'),
      call('done-1', 'Done task'),
      { role: 'toolResult', toolName: 'run_subagent', toolCallId: 'done-1', content: [{ type: 'text', text: 'done' }] },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'other-1', name: 'read_file', arguments: { path: 'a.ts' } }] },
    ], new Set(['run-1', 'other-1']), 'compact', t)

    expect(runs).toHaveLength(1)
    expect(runs[0].runId).toBe('run-1')
    expect(runs[0].canonicalToolCallId).toBe('run-1')
    expect(runs[0].status).toBe('running')
    expect(runs[0].task).toBe('Investigate the server architecture')
    expect(runs[0].label).toBe('Explore')
  })

  it('falls back through params subagent name/label like the shared payload builder', () => {
    const runs = extractRunningSubagentRuns([
      call('general-1', 'General task', 'general'),
      call('custom-1', 'Custom task', { name: 'reviewer', label: 'Reviewer' }),
    ], new Set(['general-1', 'custom-1']), 'compact', t)

    expect(runs.map((run) => [run.runId, run.name, run.label])).toEqual([
      ['general-1', 'general', 'General'],
      ['custom-1', 'reviewer', 'Reviewer'],
    ])
  })

  it('returns nothing without pending tool calls and deduplicates repeated call blocks by id', () => {
    expect(extractRunningSubagentRuns([call('run-1', 'Task')], undefined, 'compact', t)).toEqual([])
    expect(extractRunningSubagentRuns([call('run-1', 'Task')], new Set(), 'compact', t)).toEqual([])

    const runs = extractRunningSubagentRuns([
      call('run-1', 'First task'),
      call('run-2', 'Second task'),
      call('run-1', 'First task retried'),
    ], new Set(['run-1', 'run-2']), 'compact', t)

    expect(runs.map((run) => run.runId)).toEqual(['run-1', 'run-2'])
    expect(runs.map((run) => run.task)).toEqual(['First task retried', 'Second task'])
  })
})

describe('currentSubagentToolSummaries', () => {
  const traceWithToolCall = (id: string, name: string, args: unknown) => ({
    role: 'assistant',
    content: [
      { type: 'text', text: 'thinking' },
      { type: 'toolCall', id, name, arguments: args },
    ],
  })

  it('derives running tool summaries from pending ids in trace order', () => {
    const payload = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-2', 't-1'],
      traceMessages: [
        traceWithToolCall('t-1', 'read_file', { path: 'src/lib/a.ts' }),
        { role: 'toolResult', toolCallId: 't-1', content: [] },
        traceWithToolCall('t-2', 'run_command', { command: 'npm run test' }),
      ],
    })
    expect(currentSubagentToolSummaries(payload)).toEqual([
      'read_file · src/lib/a.ts',
      'run_command · npm run test',
    ])
  })

  it('normalizes JSON string arguments', () => {
    const payload = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [traceWithToolCall('t-1', 'run_command', '{"command":"npm test"}')],
    })
    expect(currentSubagentToolSummaries(payload)).toEqual(['run_command · npm test'])
  })

  it('prefers the run_command description over the raw command', () => {
    const payload = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [traceWithToolCall('t-1', 'run_command', { command: 'npm test', description: '跑测试' })],
    })
    expect(currentSubagentToolSummaries(payload)).toEqual(['run_command · 跑测试'])
  })

  it('falls back to the bare tool name when no summary is derivable', () => {
    const payload = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [traceWithToolCall('t-1', 'custom_tool', { mystery: true })],
    })
    expect(currentSubagentToolSummaries(payload)).toEqual(['custom_tool'])
  })

  it('keeps long summaries intact instead of appending an ellipsis', () => {
    const command = 'a'.repeat(200)
    const payload = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [traceWithToolCall('t-1', 'run_command', { command })],
    })
    expect(currentSubagentToolSummaries(payload)).toEqual([`run_command · ${command}`])
  })

  it('returns an empty list without pending calls or matching chunks', () => {
    expect(currentSubagentToolSummaries(testPayload('run-1', 'running'))).toEqual([])
    expect(currentSubagentToolSummaries(testPayload('run-1', 'running', {
      pendingToolCalls: ['missing'],
      traceMessages: [traceWithToolCall('t-1', 'read_file', { path: 'a.ts' })],
    }))).toEqual([])
    expect(currentSubagentToolSummaries(testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [{ role: 'assistant', content: [{ type: 'toolCall', id: 't-1' }] }],
    }))).toEqual([])
  })
})

describe('currentSubagentToolSummariesWithMemory', () => {
  const traceWithToolCall = (id: string, name: string, args: unknown) => ({
    role: 'assistant',
    content: [{ type: 'toolCall', id, name, arguments: args }],
  })

  it('recalls the last non-empty summaries during running gaps until the next tool appears', () => {
    const memory = new SubagentToolSummaryMemory()
    const runningTool = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-1'],
      traceMessages: [traceWithToolCall('t-1', 'read_file', { path: 'src/a.ts' })],
    })
    expect(currentSubagentToolSummariesWithMemory(runningTool, memory)).toEqual(['read_file · src/a.ts'])
    const gap = testPayload('run-1', 'running')
    expect(currentSubagentToolSummariesWithMemory(gap, memory)).toEqual(['read_file · src/a.ts'])
    const nextTool = testPayload('run-1', 'running', {
      pendingToolCalls: ['t-2'],
      traceMessages: [
        traceWithToolCall('t-1', 'read_file', { path: 'src/a.ts' }),
        traceWithToolCall('t-2', 'run_command', { command: 'npm test' }),
      ],
    })
    expect(currentSubagentToolSummariesWithMemory(nextTool, memory)).toEqual(['run_command · npm test'])
    expect(currentSubagentToolSummariesWithMemory(gap, memory)).toEqual(['run_command · npm test'])
  })

  it('returns an empty list for terminal payloads regardless of memory', () => {
    const memory = new SubagentToolSummaryMemory()
    memory.remember('run-1', ['read_file · a.ts'])
    expect(currentSubagentToolSummariesWithMemory(testPayload('run-1', 'done'), memory)).toEqual([])
    expect(currentSubagentToolSummariesWithMemory(testPayload('run-1', 'error'), memory)).toEqual([])
    expect(currentSubagentToolSummariesWithMemory(testPayload('run-1', 'running'), memory)).toEqual(['read_file · a.ts'])
  })

  it('isolates memories per run id', () => {
    const memory = new SubagentToolSummaryMemory()
    memory.remember('run-1', ['read_file · a.ts'])
    expect(currentSubagentToolSummariesWithMemory(testPayload('run-2', 'running'), memory)).toEqual([])
    expect(currentSubagentToolSummariesWithMemory(testPayload('run-1', 'running'), memory)).toEqual(['read_file · a.ts'])
  })

  it('remember ignores empty run ids or summaries and clear empties the memory', () => {
    const memory = new SubagentToolSummaryMemory()
    memory.remember('', ['read_file · a.ts'])
    memory.remember('run-1', [])
    expect(memory.recall('')).toEqual([])
    expect(memory.recall('run-1')).toEqual([])
    memory.remember('run-1', ['read_file · a.ts'])
    memory.clear()
    expect(memory.recall('run-1')).toEqual([])
  })

  it('evicts the oldest run when exceeding the bounded size', () => {
    const memory = new SubagentToolSummaryMemory()
    for (let index = 0; index < MAX_SUBAGENT_TOOL_SUMMARY_RUNS; index += 1) {
      memory.remember(`run-${index}`, [`tool-${index}`])
    }
    memory.remember('run-new', ['tool-new'])
    expect(memory.recall('run-0')).toEqual([])
    expect(memory.recall('run-1')).toEqual(['tool-1'])
    expect(memory.recall('run-new')).toEqual(['tool-new'])
    memory.remember('run-1', ['tool-1-updated'])
    memory.remember('run-extra', ['tool-extra'])
    expect(memory.recall('run-1')).toEqual([])
    expect(memory.recall('run-2')).toEqual(['tool-2'])
  })
})
