import type { AppTextKey } from '@/lib/i18n'
import type { QuickForgeToolTiming } from '@/lib/tool-execution-events'
import { isRecord } from './guards'

export type SubagentRunStatus = 'running' | 'done' | 'error' | 'called'

export type SubagentToolDisplayMode = 'concise' | 'compact' | 'detailed'

export type SubagentRunI18n = (key: AppTextKey, params?: Record<string, string | number>) => string

export type SubagentRunErrorSource = 'trace' | 'output' | 'details' | 'fallback'

export type SubagentRunModel = {
  mode: 'inherit' | 'fixed'
  inherited?: boolean
  provider?: string
  id?: string
  name?: string
  providerId?: string
  catalogId?: string
  modelId?: string
}

export type SubagentRunThinkingLevel = 'off' | 'low' | 'medium' | 'high' | 'xhigh'

export type SubagentRunPayload = {
  runId: string
  canonicalToolCallId?: string
  name: string
  label: string
  task: string
  context: string
  expectedOutput: string
  status: SubagentRunStatus
  statusLabel: string
  timing?: QuickForgeToolTiming
  toolCalls?: number
  allowedTools: string[]
  traceMessages: unknown[]
  tools: unknown[]
  pendingToolCalls: string[]
  input: string
  details: string
  output: string
  errorMessage: string
  errorSource?: SubagentRunErrorSource
  model?: SubagentRunModel
  thinkingLevel?: SubagentRunThinkingLevel
  detailed: boolean
  fingerprint: string
}

export type SubagentRunOpenRequest = {
  runId: string
  payload?: SubagentRunPayload
}

export const OPEN_SUBAGENT_RUN_EVENT = 'quickforge:open-subagent-run'

export type SubagentRunListener = (payload: SubagentRunPayload) => void

export const MAX_SUBAGENT_RUN_SNAPSHOTS = 100

export const MAX_TERMINAL_SUBAGENT_RUNS = 100

const SUBAGENT_THINKING_LEVELS: readonly SubagentRunThinkingLevel[] = ['off', 'low', 'medium', 'high', 'xhigh']

export function subagentRunModelFromDetails(value: unknown): SubagentRunModel | undefined {
  if (!isRecord(value)) return undefined
  const mode = value.mode === 'fixed' ? 'fixed' : value.mode === 'inherit' ? 'inherit' : undefined
  if (!mode) return undefined
  return {
    mode,
    ...(typeof value.inherited === 'boolean' ? { inherited: value.inherited } : {}),
    ...(typeof value.provider === 'string' && value.provider ? { provider: value.provider } : {}),
    ...(typeof value.id === 'string' && value.id ? { id: value.id } : {}),
    ...(typeof value.name === 'string' && value.name ? { name: value.name } : {}),
    ...(typeof value.providerId === 'string' && value.providerId ? { providerId: value.providerId } : {}),
    ...(typeof value.catalogId === 'string' && value.catalogId ? { catalogId: value.catalogId } : {}),
    ...(typeof value.modelId === 'string' && value.modelId ? { modelId: value.modelId } : {}),
  }
}

export function subagentRunThinkingLevelFromDetails(value: unknown): SubagentRunThinkingLevel | undefined {
  return typeof value === 'string' && (SUBAGENT_THINKING_LEVELS as readonly string[]).includes(value)
    ? value as SubagentRunThinkingLevel
    : undefined
}
