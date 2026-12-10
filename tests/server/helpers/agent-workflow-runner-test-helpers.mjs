import { vi } from 'vitest'

vi.mock('../../../server/agent-subagent-runner.mjs', () => ({
  runWorkflowSubagent: vi.fn(async () => ({ content: 'mock subagent', details: {} })),
}))
vi.mock('../../../server/agent-workflow-tools.mjs', () => ({
  createWorkflowToolset: vi.fn(async () => new Map()),
  runWorkflowTool: vi.fn(async (_session, _toolset, _toolCallId, request) => ({ content: `tool:${request.name}` })),
}))

const { parseStructuredAgentResult, runWorkflow } = await import('../../../server/agent-workflow-runner.mjs')

export { parseStructuredAgentResult, runWorkflow }

export const parentSession = {
  sessionId: 'workflow-session',
  projectContext: { workspaceRoot: process.cwd() },
  model: { provider: 'test', id: 'test-model' },
}

export function runWorkflowScript(script, { args, options, runAgent, runTool, createToolset, signal, onUpdate, session } = {}) {
  return runWorkflow(
    session ? { ...parentSession, ...session } : parentSession,
    'tool-call-1',
    { script, args, options },
    signal,
    onUpdate,
    { runAgent, runTool, createToolset },
  )
}

export function echoAgent() {
  return vi.fn(async (_session, _toolCallId, params) => ({ content: `echo:${params.prompt}` }))
}

export async function readResultJson(result) {
  return JSON.parse(result.details.resultPreview)
}
