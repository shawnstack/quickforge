// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ToolResultMessage } from '@earendil-works/pi-ai'
import { registerToolRenderer } from '../../src/lib/tool-renderer-registry'
import { LocalWorkspaceToolRenderer } from '../../src/lib/tool-renderers/local-workspace-tool-renderer'
import { ProcessGroupView } from '../../src/components/chat/surface/ProcessGroup'
import { clearProcessScopeState, readProcessExpandedState } from '../../src/components/chat/surface/process-expanded-store'
import {
  computeProcessFilterSummary,
  groupSectionTimelineEntries,
  isKeyProcessTimelineItem,
  markHealedToolErrors,
  processToolKindOf,
} from '../../src/components/chat/surface/process-timeline-grouping'
import type { AssistantMessage, ProcessTimelineItem, TurnProcessGroupPlan } from '../../src/components/chat/surface/process-turn-model'

function makeAssistantMessage(): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: {
      input: 10,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 30,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
    },
    stopReason: 'stop',
    timestamp: 1000,
  } as unknown as AssistantMessage
}

function makeToolItem(
  id: string,
  name: string,
  args: Record<string, unknown>,
  options: {
    isError?: boolean
    pending?: boolean
    aborted?: boolean
    durationMs?: number
    details?: Record<string, unknown>
  } = {},
): ProcessTimelineItem {
  const result: ToolResultMessage | undefined = options.pending || options.aborted
    ? undefined
    : {
        role: 'toolResult',
        toolCallId: id,
        toolName: name,
        content: [{ type: 'text', text: options.isError ? 'failed' : 'ok' }],
        isError: options.isError === true,
        timestamp: 2000,
        details: {
          ...(options.durationMs !== undefined ? { quickforgeTiming: { startedAt: 1000, finishedAt: 1000 + options.durationMs, durationMs: options.durationMs } } : {}),
          ...options.details,
        },
      }
  return {
    itemKey: `row:${id}`,
    part: {
      kind: 'toolCall',
      key: `tool:${id}`,
      index: 0,
      call: { type: 'toolCall', id, name, arguments: args },
    },
    assistantIndex: 0,
    assistantMessage: makeAssistantMessage(),
    isStreaming: Boolean(options.pending),
    isLiveThinking: false,
    toolResult: result,
    toolPending: Boolean(options.pending),
    toolAborted: Boolean(options.aborted),
  }
}

describe('process timeline grouping & healed error detection', () => {
  it('classifies tool kinds accurately', () => {
    expect(processToolKindOf('read_file')).toBe('read')
    expect(processToolKindOf('grep_files')).toBe('read')
    expect(processToolKindOf('edit_file')).toBe('write')
    expect(processToolKindOf('write_file')).toBe('write')
    expect(processToolKindOf('run_command')).toBe('command')
    expect(processToolKindOf('run_subagent')).toBe('other')
  })

  it('folds consecutive error-free read-only tools into a batch without folding writes, commands, or errors', () => {
    const items: ProcessTimelineItem[] = [
      makeToolItem('r1', 'grep_files', { query: 'ProcessGroup' }, { durationMs: 200 }),
      makeToolItem('r2', 'read_file', { path: 'src/components/chat/surface/ProcessGroup.tsx' }, { durationMs: 300 }),
      makeToolItem('r3', 'read_file', { path: 'src/styles/chat/process.css' }, { durationMs: 400 }),
      makeToolItem('w1', 'edit_file', { path: 'src/components/chat/surface/ProcessGroup.tsx' }, { durationMs: 500 }),
      makeToolItem('r4', 'read_file', { path: 'DESIGN_LANGUAGE.md' }, { durationMs: 100 }),
      makeToolItem('r5', 'read_file', { path: 'missing.ts' }, { isError: true }),
      makeToolItem('c1', 'run_command', { command: 'npx vitest run' }, { durationMs: 1200 }),
    ]

    const entries = groupSectionTimelineEntries(items, new Set())
    expect(entries.map((entry) => entry.kind)).toEqual(['read-batch', 'item', 'item', 'item', 'item'])

    const batch = entries[0]
    expect(batch.kind).toBe('read-batch')
    if (batch.kind === 'read-batch') {
      expect(batch.items).toHaveLength(3)
      expect(batch.iconKind).toBe('search')
      expect(batch.preview).toContain('ProcessGroup')
      expect(batch.preview).toContain('ProcessGroup.tsx')
      expect(batch.preview).toContain('process.css')
      expect(batch.durationText).toBe('900ms')
      expect(batch.isRunning).toBe(false)
    }
  })

  it('marks read-only batch as running when a trailing read call is still pending', () => {
    const items = [
      makeToolItem('r1', 'read_file', { path: 'a.ts' }, { durationMs: 200 }),
      makeToolItem('r2', 'read_file', { path: 'b.ts' }, { pending: true }),
    ]
    const entries = groupSectionTimelineEntries(items, new Set())
    expect(entries).toHaveLength(1)
    expect(entries[0].kind).toBe('read-batch')
    if (entries[0].kind === 'read-batch') {
      expect(entries[0].isRunning).toBe(true)
      expect(entries[0].iconKind).toBe('file')
      expect(entries[0].durationText).toBe('')
    }
  })

  it('identifies healed errors only when a matching later tool call succeeds in the same turn', () => {
    const items = [
      makeToolItem('c1', 'run_command', { command: 'npx vitest run tests/a.test.ts' }, { isError: true }),
      makeToolItem('e1', 'edit_file', { path: 'src/foo.ts' }, { isError: true }),
      makeToolItem('e2', 'edit_file', { path: 'src/bar.ts' }, { isError: true }),
      makeToolItem('e3', 'edit_file', { path: 'src/foo.ts' }, { isError: false }),
      makeToolItem('c2', 'run_command', { command: 'npx vitest run tests/a.test.ts --bail' }, { isError: false }),
      makeToolItem('c3', 'run_command', { command: 'npm run lint' }, { aborted: true }),
    ]

    const healed = markHealedToolErrors(items)
    expect(healed.has('row:c1')).toBe(true)
    expect(healed.has('row:e1')).toBe(true)
    expect(healed.has('row:e2')).toBe(false)
    expect(healed.has('row:c3')).toBe(false)
    expect(isKeyProcessTimelineItem(items[2], healed)).toBe(true)
  })
})

describe('ProcessGroupView read batching, filter bar, and healed error rendering', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    clearProcessScopeState()
    registerToolRenderer('read_file', new LocalWorkspaceToolRenderer('read_file', 'readFile'))
    registerToolRenderer('grep_files', new LocalWorkspaceToolRenderer('grep_files', 'searchFiles'))
    registerToolRenderer('edit_file', new LocalWorkspaceToolRenderer('edit_file', 'editFile'))
    registerToolRenderer('run_command', new LocalWorkspaceToolRenderer('run_command', 'runCommand'))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('renders folded read batch, persists manual expand state, toggles key-only filter, and marks healed errors', () => {
    const items: ProcessTimelineItem[] = [
      makeToolItem('r1', 'grep_files', { query: 'quickforge' }, { durationMs: 200 }),
      makeToolItem('r2', 'read_file', { path: 'src/a.ts' }, { durationMs: 250 }),
      makeToolItem('r3', 'read_file', { path: 'src/b.ts' }, { durationMs: 300 }),
      makeToolItem('w1', 'edit_file', { path: 'src/a.ts' }, {
        durationMs: 400,
        details: { diff: { addedLines: 12, removedLines: 3, text: '+a\n-b' } },
      }),
      makeToolItem('c1', 'run_command', { command: 'npx vitest run' }, { isError: true, durationMs: 900 }),
      makeToolItem('c2', 'run_command', { command: 'npx vitest run' }, { isError: false, durationMs: 800 }),
    ]

    const plan: TurnProcessGroupPlan = {
      turnKey: 'turn-batch-1',
      turnIndex: 0,
      isStreaming: false,
      defaultExpanded: true,
      placement: 'top',
      label: 'Executed · 3s',
      itemCount: items.length,
      sections: [
        {
          kind: 'stage',
          stageIndex: 0,
          items,
          needsStageWrapper: true,
          stageSummary: { toolCallCount: items.length, commandCount: 2, editedFileCount: 1, errorCount: 1 },
          isStreaming: false,
        },
      ],
    }

    const summary = computeProcessFilterSummary(plan.sections, markHealedToolErrors(items))
    expect(summary.showFilter).toBe(true)
    expect(summary.foldedReadCount).toBe(3)
    expect(summary.keyToolCalls).toBe(3)

    act(() => {
      root.render(createElement(ProcessGroupView, { scopeKey: 'scope-batch', plan }))
    })

    const batch = container.querySelector<HTMLElement>('.quickforge-process-read-batch')
    expect(batch).not.toBeNull()
    expect(batch!.dataset.expanded).toBe('false')
    expect(batch!.dataset.batchCount).toBe('3')

    const batchToggle = batch!.querySelector<HTMLButtonElement>('.quickforge-process-read-batch-summary')!
    const batchTitle = batchToggle.querySelector<HTMLElement>('.quickforge-process-read-batch-title')
    expect(batchTitle).not.toBeNull()
    expect(Array.from(batchTitle!.children).map((el) => el.className)).toEqual([
      'quickforge-process-read-batch-main',
      'quickforge-process-read-batch-chevron',
      'quickforge-process-read-batch-duration',
    ])

    act(() => { batchToggle.click() })
    expect(batch!.dataset.expanded).toBe('true')
    expect(readProcessExpandedState('scope-batch', 'turn-batch-1:read-batch:row:r1', false)).toBe(true)

    const writeTool = container.querySelector<HTMLElement>('.qf-tool-message[data-quickforge-tool-kind="write"]')
    expect(writeTool).not.toBeNull()

    const healedTool = container.querySelector<HTMLElement>('.qf-tool-message[data-quickforge-tool-healed="true"]')
    expect(healedTool).not.toBeNull()
    expect(healedTool!.querySelector('.quickforge-tool-healed-badge')).not.toBeNull()

    const filterButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.quickforge-process-filter-pill'))
    expect(filterButtons).toHaveLength(2)
    expect(filterButtons[0].getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.quickforge-process-filter-hint')).toBeNull()

    act(() => { filterButtons[1].click() })
    expect(filterButtons[1].getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.quickforge-process-filter-hint')).toBeNull()
    expect(container.querySelector('.quickforge-process-read-batch')).toBeNull()
    expect(container.querySelectorAll('.qf-tool-message')).toHaveLength(3)

    act(() => { filterButtons[0].click() })
    expect(container.querySelector('.quickforge-process-read-batch')).not.toBeNull()
  })

  it('keeps stage body within container width and reveals read-batch duration only on hover or focus', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/chat/process.css'), 'utf8')
    expect(css).toMatch(/\.quickforge-process-stage-body\s*\{[^}]*width:\s*auto;/s)
    expect(css).toMatch(/\.quickforge-process-read-batch-duration\s*\{[^}]*visibility:\s*hidden;[^}]*opacity:\s*0;/s)
    expect(css).toMatch(/\.quickforge-process-read-batch-summary:hover\s+\.quickforge-process-read-batch-duration[\s\S]*?visibility:\s*visible;[^}]*opacity:\s*1;/s)
  })
})
