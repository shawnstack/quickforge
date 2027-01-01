export type WorkflowRunStatus = 'running' | 'done' | 'error' | 'aborted'
export type WorkflowAgentStatus = 'queued' | 'running' | 'done' | 'error' | 'aborted'

export type WorkflowAgentView = {
  id: string
  seq: number
  label: string
  profile: string
  phase: string
  status: WorkflowAgentStatus
  startedAt?: number
  durationMs: number
  toolCalls: number
  schemaValidated: boolean
  promptPreview: string
  context: string
  expectedOutput: string
  resultPreview: string
  error: string
  subagentRun?: Record<string, unknown>
  subagentRunDeferred: boolean
}

export type WorkflowToolView = {
  id: string
  seq: number
  name: string
  label: string
  phase: string
  status: WorkflowAgentStatus
  startedAt?: number
  durationMs: number
  args?: Record<string, unknown>
  resultPreview: string
  error: string
}

export type WorkflowLogView = {
  at: number
  phase: string
  message: string
  level: 'info' | 'error'
}

export type WorkflowPhaseView = {
  title: string
  startedAt?: number
  agents: WorkflowAgentView[]
  tools: WorkflowToolView[]
  logs: WorkflowLogView[]
}

export type WorkflowPhaseStep =
  | { kind: 'agent'; seq: number; agent: WorkflowAgentView }
  | { kind: 'tools'; seq: number; tools: WorkflowToolView[] }

export type WorkflowRunView = {
  runId: string
  status: WorkflowRunStatus
  durationMs: number
  runStartedAt?: number
  maxAgents: number
  maxTools: number
  concurrency: number
  maxRuntimeMs: number
  resultPreview: string
  error: string
  phases: WorkflowPhaseView[]
  agents: WorkflowAgentView[]
  tools: WorkflowToolView[]
  logs: WorkflowLogView[]
  agentCount: number
  completedAgentCount: number
  failedAgentCount: number
  runningAgentCount: number
  toolCount: number
  failedToolCount: number
  timedOut: boolean
  aborted: boolean
}

export type WorkflowResultLike = {
  isError?: boolean
  details?: unknown
}
