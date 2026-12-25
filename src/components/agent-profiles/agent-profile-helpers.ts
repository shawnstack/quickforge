import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { modelMatchesReference } from '@/lib/model-identity'
import { modelReferenceFromModel, type ModelReference } from '@/lib/model-reference'
import {
  DEFAULT_MAX_RUNTIME_MINUTES,
  isMaxRuntimeMinutesValid,
  maxRuntimeMinutesToMs,
  maxRuntimeMsToMinutes,
} from './agent-runtime'

export type RiskLevel = 'safe' | 'dangerous'

export type AgentModelRef =
  | { mode: 'inherit' }
  | ({ mode: 'fixed' } & (
      | { source: 'custom'; providerId: string; modelId: string }
      | { source?: 'legacy-custom'; provider: string; modelId: string; api?: string; baseUrl?: string }
    ))

export type AgentThinkingLevel = 'inherit' | ThinkingLevel

export type AgentProfile = {
  id: string
  name: string
  label: string
  description: string
  systemPrompt: string
  allowedTools: string[]
  maxRuntimeMs?: number
  maxToolCalls?: number
  enabledAsSubagent: boolean
  builtin?: boolean
  readonly?: boolean
  source?: string
  model?: AgentModelRef
  thinkingLevel?: AgentThinkingLevel
  allowMcpTools?: boolean
  allowAgentSkills?: boolean
  capabilityPolicy?: string
  relativePath?: string
  updatedAt?: string
}

export type AvailableTool = {
  name: string
  label: string
  description: string
  riskLevel: RiskLevel
}

export type AgentFormState = {
  name: string
  label: string
  description: string
  systemPrompt: string
  allowedTools: string[]
  maxRuntimeMinutes: string
  maxToolCalls: string
  enabledAsSubagent: boolean
  modelMode: 'inherit' | 'fixed'
  fixedModelValue: string
  thinkingLevel: AgentThinkingLevel
  allowMcpTools: boolean
  allowAgentSkills: boolean
}

export type GeneratedAgentFields = Pick<AgentFormState, 'name' | 'label' | 'description' | 'systemPrompt'>
export type AnyModel = Model<Api>
export type AgentMenuPosition = { left: number; top: number }

const agentMenuWidth = 144
const agentMenuHeight = 82
const agentMenuGap = 4
const agentMenuMargin = 8

export function modelOptionValue(model: AnyModel) {
  return JSON.stringify(modelReferenceFromModel(model))
}

export function modelRefFromOption(value: string): AgentModelRef {
  if (!value) return { mode: 'inherit' }
  try {
    const parsed = JSON.parse(value) as ModelReference
    return { mode: 'fixed', ...parsed } as AgentModelRef
  } catch {
    return { mode: 'inherit' }
  }
}

export function modelRefToOption(model?: AgentModelRef) {
  if (!model || model.mode !== 'fixed') return ''
  if (model.source === 'custom') return JSON.stringify({ version: 1, source: 'custom', providerId: model.providerId, modelId: model.modelId })
  return JSON.stringify({
    version: 1,
    source: 'legacy-custom',
    provider: model.provider,
    modelId: model.modelId,
    ...(model.api ? { api: model.api } : {}),
    ...(model.baseUrl ? { baseUrl: model.baseUrl } : {}),
  })
}

export function findSelectedFixedModel(fixedModelValue: string, configuredModels: AnyModel[]): AnyModel | undefined {
  const reference = modelRefFromOption(fixedModelValue)
  if (reference.mode !== 'fixed') return undefined
  const serialized = modelRefToOption(reference)
  return configuredModels.find((model) => modelOptionValue(model) === serialized)
    ?? ('provider' in reference
      ? configuredModels.find((model) => modelMatchesReference(model, reference))
      : undefined)
}

export function defaultAgentForm(): AgentFormState {
  return {
    name: '',
    label: '',
    description: '',
    systemPrompt: '',
    allowedTools: ['read_file', 'grep_files'],
    maxRuntimeMinutes: String(DEFAULT_MAX_RUNTIME_MINUTES),
    maxToolCalls: '300',
    enabledAsSubagent: true,
    modelMode: 'inherit',
    fixedModelValue: '',
    thinkingLevel: 'inherit',
    allowMcpTools: false,
    allowAgentSkills: false,
  }
}

export function agentFormFromProfile(agent: AgentProfile): AgentFormState {
  return {
    name: agent.name,
    label: agent.label,
    description: agent.description ?? '',
    systemPrompt: agent.systemPrompt ?? '',
    allowedTools: agent.allowedTools ?? [],
    maxRuntimeMinutes: maxRuntimeMsToMinutes(agent.maxRuntimeMs),
    maxToolCalls: String(agent.maxToolCalls ?? 300),
    enabledAsSubagent: agent.enabledAsSubagent,
    modelMode: agent.model?.mode === 'fixed' ? 'fixed' : 'inherit',
    fixedModelValue: modelRefToOption(agent.model),
    thinkingLevel: agent.thinkingLevel ?? 'inherit',
    allowMcpTools: agent.allowMcpTools === true,
    allowAgentSkills: agent.allowAgentSkills === true,
  }
}

export function buildAgentPayload(form: AgentFormState) {
  return {
    name: form.name.trim().toLowerCase(),
    label: form.label.trim(),
    description: form.description.trim(),
    systemPrompt: form.systemPrompt.trim(),
    allowedTools: form.allowedTools,
    maxRuntimeMs: maxRuntimeMinutesToMs(form.maxRuntimeMinutes),
    maxToolCalls: Number(form.maxToolCalls || 300),
    enabledAsSubagent: form.enabledAsSubagent,
    model: form.modelMode === 'fixed' ? modelRefFromOption(form.fixedModelValue) : { mode: 'inherit' },
    thinkingLevel: form.thinkingLevel,
    allowMcpTools: form.allowMcpTools,
    allowAgentSkills: form.allowAgentSkills,
  }
}

export type AgentFormValidationErrorKey =
  | 'agentNameRequired'
  | 'agentNameInvalid'
  | 'agentLabelRequired'
  | 'agentToolsRequired'
  | 'agentMaxRuntimeInvalid'
  | 'agentMaxToolCallsInvalid'
  | 'agentFixedModelRequired'

const agentNameRegex = /^[a-z][a-z0-9_-]{1,39}$/

export function validateAgentForm(
  form: AgentFormState,
  options?: { builtin?: boolean },
): AgentFormValidationErrorKey | null {
  if (!options?.builtin) {
    const normalizedName = form.name.trim().toLowerCase()
    if (!normalizedName) return 'agentNameRequired'
    if (!agentNameRegex.test(normalizedName)) return 'agentNameInvalid'
    if (!form.label.trim()) return 'agentLabelRequired'
    if (form.allowedTools.length === 0) return 'agentToolsRequired'
    if (!isMaxRuntimeMinutesValid(form.maxRuntimeMinutes)) return 'agentMaxRuntimeInvalid'
    const rawMaxToolCalls = form.maxToolCalls.trim()
    if (rawMaxToolCalls) {
      const parsedToolCalls = Number(rawMaxToolCalls)
      if (!Number.isInteger(parsedToolCalls) || parsedToolCalls <= 0 || parsedToolCalls > 300) {
        return 'agentMaxToolCallsInvalid'
      }
    }
  }
  if (form.modelMode === 'fixed' && !form.fixedModelValue) return 'agentFixedModelRequired'
  return null
}

export function agentFormIsValid(form: AgentFormState) {
  return validateAgentForm(form) === null
}

export function computeAgentMenuPosition(rect: DOMRect, viewportWidth: number, viewportHeight: number): AgentMenuPosition {
  const left = Math.max(
    agentMenuMargin,
    Math.min(rect.right - agentMenuWidth, viewportWidth - agentMenuWidth - agentMenuMargin),
  )
  const below = rect.bottom + agentMenuGap
  const above = rect.top - agentMenuGap - agentMenuHeight
  const top = below + agentMenuHeight <= viewportHeight - agentMenuMargin
    ? below
    : Math.max(agentMenuMargin, above)
  return { left, top }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...init?.headers,
    },
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new Error(payload?.error || '请求失败')
  return payload as T
}
