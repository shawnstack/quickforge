import { readFileSync } from 'node:fs'
import { appCss } from '../../helpers/app-css'

/** 读取 src/ 下的源码文本，供契约与样式断言复用。 */
export function readWorkflowSource(relativeToSrc: string): string {
  return readFileSync(new URL(`../../../src/${relativeToSrc}`, import.meta.url), 'utf8')
}

export const workflowCss = appCss

export const runningDetails = {
  workflow: true,
  runId: 'tool-1',
  status: 'running',
  startedAt: 1_000,
  durationMs: 4200,
  maxAgents: 8,
  maxTools: 64,
  concurrency: 2,
  maxRuntimeMs: 3_600_000,
  phases: [
    { title: 'Scan', startedAt: 1 },
    { title: 'Fix', startedAt: 2 },
  ],
  agents: [
    { id: 'agent-1', seq: 1, label: 'Scan src', profile: 'explore', phase: 'Scan', status: 'done', startedAt: 1_000, durationMs: 1200, toolCalls: 3, promptPreview: 'scan the source', resultPreview: 'found 2 files' },
    { id: 'agent-2', seq: 3, label: 'Fix bug', profile: 'general', phase: 'Fix', status: 'running', startedAt: 2_200, durationMs: 3000, toolCalls: 1, promptPreview: 'fix the bug' },
    { id: 'agent-3', seq: 5, label: 'Review', profile: 'explore', phase: 'Fix', status: 'queued', promptPreview: 'review the fix' },
  ],
  tools: [
    { id: 'tool-1', seq: 2, name: 'read_file', label: 'read src', phase: 'Scan', status: 'done', startedAt: 1_200, durationMs: 500, args: { path: 'src/a.ts' }, resultPreview: 'file content' },
    { id: 'tool-2', seq: 4, name: 'write_file', label: 'write fix', phase: 'Fix', status: 'running', startedAt: 2_600, durationMs: 2000, args: { path: 'src/b.ts' }, resultPreview: '' },
  ],
  logs: [
    { at: 1, phase: 'Scan', message: 'scanning files', level: 'info' },
    { at: 2, phase: 'Fix', message: 'first attempt failed', level: 'error' },
  ],
}

export const serialDetails = {
  workflow: true,
  runId: 'serial-1',
  status: 'done',
  startedAt: 5_000,
  durationMs: 3_000,
  phases: [{ title: 'Only' }],
  agents: [
    { id: 'a1', seq: 1, label: 'first', profile: 'general', phase: 'Only', status: 'done', startedAt: 5_000, durationMs: 1_000 },
    { id: 'a2', seq: 2, label: 'second', profile: 'general', phase: 'Only', status: 'done', startedAt: 6_000, durationMs: 2_000 },
  ],
  tools: [],
  logs: [],
}

export const parallelDetails = {
  workflow: true,
  runId: 'parallel-1',
  status: 'done',
  startedAt: 9_000,
  durationMs: 2_000,
  phases: [{ title: 'Fan' }],
  agents: [
    { id: 'p1', seq: 1, label: 'left', profile: 'general', phase: 'Fan', status: 'done', startedAt: 9_000, durationMs: 2_000 },
    { id: 'p2', seq: 2, label: 'right', profile: 'general', phase: 'Fan', status: 'done', startedAt: 9_000, durationMs: 1_000 },
  ],
  tools: [],
  logs: [],
}
