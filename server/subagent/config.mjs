import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isMcpToolName } from '../mcp/registry.mjs'
import { getAgentProfile } from '../agent-profiles.mjs'
import { agentProfileFromMarkdown } from '../agent-profile-files.mjs'
import {
  MEMORY_READ_TOOL_NAMES,
  applyCapabilityPolicy,
  inferCapabilityPolicy,
  normalizeCapabilityPolicy,
  normalizeModelReference,
  resolveAgentProfileModel,
  resolveAgentProfileThinkingLevel,
  validateAgentProfileTools,
  validateModelReference,
} from '../agent-profile-schema.mjs'
import { ensureStorage, readStore, tempAgentsDir } from '../storage.mjs'
import { isWorkingMemoryEnabled } from '../working-memory.mjs'
import { hasExperiences } from '../experiences.mjs'

export const SUBAGENT_DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000
export const SUBAGENT_MAX_TIMEOUT_MS = 2 * 60 * 60 * 1000

const tempSubagentNameRegex = /^[a-z][a-z0-9_-]{1,39}$/

function frontmatterString(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '\\"')
}

function normalizeTemporarySubagentSpec(input) {
  const spec = input && typeof input === 'object' && !Array.isArray(input) ? input : null
  if (!spec || spec.type !== 'temporary') return null
  const name = String(spec.name || '').trim().toLowerCase()
  if (!tempSubagentNameRegex.test(name)) {
    const error = new Error('Temporary subagent name must start with a letter and contain only lowercase letters, numbers, underscores, or hyphens')
    error.statusCode = 400
    throw error
  }
  const instructions = String(spec.instructions || '').trim()
  if (!instructions) {
    const error = new Error('Temporary subagent instructions are required')
    error.statusCode = 400
    throw error
  }
  const requestedTools = Array.isArray(spec.tools)
    ? [...new Set(spec.tools.map((toolName) => String(toolName || '').trim()).filter(Boolean))]
    : ['read_file', 'grep_files', 'run_command']
  const capabilityPolicy = normalizeCapabilityPolicy(spec.capabilityPolicy || 'readonly-research', requestedTools)
  validateAgentProfileTools(requestedTools, capabilityPolicy)
  const allowedTools = applyCapabilityPolicy(requestedTools, capabilityPolicy)
  const model = validateModelReference(normalizeModelReference(spec.model))
  return {
    name,
    label: String(spec.label || spec.description || name).trim().slice(0, 80) || name,
    description: String(spec.description || '').trim().slice(0, 500),
    systemPrompt: instructions,
    allowedTools,
    capabilityPolicy,
    model,
    maxRuntimeMs: spec.maxRuntimeMs,
    maxToolCalls: spec.maxToolCalls,
    allowMcpTools: spec.allowMcpTools === true,
    allowAgentSkills: spec.allowAgentSkills === true,
  }
}

function safeTempPathSegment(value, fallback) {
  const text = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  return text || fallback
}

function temporarySubagentMarkdown(spec, parentSession, runId, expiresAt) {
  return `---
name: ${spec.name}
label: "${frontmatterString(spec.label)}"
description: "${frontmatterString(spec.description)}"
source: temporary
lifecycle: temporary
createdBy: ai
createdAt: ${new Date().toISOString()}
parentSessionId: ${frontmatterString(parentSession.sessionId)}
runId: ${runId}
expiresAt: ${expiresAt}
enabled-as-subagent: true
capabilityPolicy: ${spec.capabilityPolicy}
tools: ${spec.allowedTools.join(', ')}
model:
  mode: ${spec.model?.mode === 'fixed' ? 'fixed' : 'inherit'}${spec.model?.mode === 'fixed' ? `
  provider: ${frontmatterString(spec.model.provider)}
  modelId: ${frontmatterString(spec.model.modelId)}${spec.model.api ? `
  api: ${frontmatterString(spec.model.api)}` : ''}${spec.model.baseUrl ? `
  baseUrl: ${frontmatterString(spec.model.baseUrl)}` : ''}` : ''}
max-runtime-ms: ${clampSubagentTimeoutMs(spec.maxRuntimeMs)}
max-tool-calls: ${Math.max(1, Math.min(Number(spec.maxToolCalls || 300), 300))}
allow-mcp-tools: ${spec.allowMcpTools === true ? 'true' : 'false'}
allow-agent-skills: ${spec.allowAgentSkills === true ? 'true' : 'false'}
---
${spec.systemPrompt}
`
}

async function createTemporarySubagentProfile(parentSession, spec) {
  await ensureStorage()
  const runId = `run_${Date.now()}_${randomUUID().slice(0, 8)}`
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const dir = path.join(tempAgentsDir, safeTempPathSegment(parentSession.sessionId, 'session'), runId)
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${spec.name}.md`)
  const markdown = temporarySubagentMarkdown(spec, parentSession, runId, expiresAt)
  await fs.writeFile(file, markdown, 'utf8')
  const profile = agentProfileFromMarkdown(file, markdown, {
    source: 'temporary',
    idPrefix: `temporary:${safeTempPathSegment(parentSession.sessionId, 'session')}:${runId}`,
    relativePath: path.relative(tempAgentsDir, file).replace(/\\/g, '/'),
  })
  if (!profile) throw new Error('Failed to create temporary subagent profile')
  profile.readonly = true
  return profile
}

/** 限制 subagent 超时时长在 1s 到全局上限之间。 */
export function clampSubagentTimeoutMs(maxRuntimeMs) {
  return Math.max(1000, Math.min(Number(maxRuntimeMs || SUBAGENT_DEFAULT_TIMEOUT_MS), SUBAGENT_MAX_TIMEOUT_MS))
}

/** 解析 run_subagent 目标定义：临时 spec 落盘生成只读 profile，否则按名称查找。 */
export async function resolveSubagentProfile(parentSession, requestedSubagent) {
  const temporarySpec = normalizeTemporarySubagentSpec(requestedSubagent)
  if (temporarySpec) return createTemporarySubagentProfile(parentSession, temporarySpec)
  return getAgentProfile(requestedSubagent, { workspaceRoot: parentSession.projectContext?.workspaceRoot })
}

/** 按工作流步骤参数解析并浅拷贝目标 profile，避免修改 getAgentProfile 返回的共享对象。 */
export async function resolveWorkflowSubagentDefinition(parentSession, params) {
  const profileName = String(params?.profile || 'general').trim()
  const resolved = await getAgentProfile(profileName, { workspaceRoot: parentSession.projectContext?.workspaceRoot })
  if (!resolved || !resolved.enabledAsSubagent) {
    const error = new Error(`Unknown or disabled subagent: ${profileName}`)
    error.statusCode = 400
    throw error
  }
  const definition = {
    ...resolved,
    allowedTools: Array.isArray(resolved.allowedTools) ? [...resolved.allowedTools] : [],
  }
  if (params?.model !== undefined) definition.model = validateModelReference(normalizeModelReference(params.model))
  if (Number.isFinite(params?.maxRuntimeMs)) definition.maxRuntimeMs = params.maxRuntimeMs
  if (Number.isFinite(params?.maxToolCalls)) definition.maxToolCalls = params.maxToolCalls
  const schemaHint = params?.schema && typeof params.schema === 'object' && !Array.isArray(params.schema)
    ? `Return only a JSON value that satisfies this JSON Schema:\n${JSON.stringify(params.schema)}`
    : undefined
  return { definition, schemaHint }
}

/** 计算 subagent 实际可用工具集：应用能力策略、按需继承父会话 MCP/Skill 工具，并受工作记忆开关门禁。 */
export async function resolveEffectiveSubagentTools(parentSession, definition) {
  definition.capabilityPolicy ||= inferCapabilityPolicy(definition.allowedTools || [])
  definition.allowedTools = applyCapabilityPolicy(definition.allowedTools || [], definition.capabilityPolicy)
  const parentToolNames = new Set(
    (Array.isArray(parentSession.agent?.state?.tools) ? parentSession.agent.state.tools : [])
      .map((tool) => tool?.name)
      .filter((toolName) => typeof toolName === 'string'),
  )
  const inheritedToolNames = [...parentToolNames].filter((toolName) => (
    (definition.allowMcpTools === true && isMcpToolName(toolName))
    || (definition.allowAgentSkills === true && (toolName === 'activate_skill' || toolName === 'read_skill_resource'))
  ))
  const workingMemoryEnabled = await isWorkingMemoryEnabled()
  const memoryReadAvailable = workingMemoryEnabled || await hasExperiences().catch(() => false)
  return [...new Set([...definition.allowedTools, ...inheritedToolNames])]
    .filter((toolName) => memoryReadAvailable || !MEMORY_READ_TOOL_NAMES.includes(toolName))
}

/** 解析 subagent 实际运行的模型、思考等级及供前端运行详情展示的元数据。 */
export async function resolveSubagentRuntimeConfig(parentSession, definition) {
  const { model, info } = await resolveAgentProfileModel(
    definition,
    parentSession.model,
    readStore,
    parentSession.modelAccessContext || {},
  )
  const thinkingLevel = resolveAgentProfileThinkingLevel(definition, parentSession.thinkingLevel, model)
  const runtimeDetails = {
    model: {
      ...info,
      ...(model?.provider ? { provider: model.provider } : {}),
      ...(model?.id ? { id: model.id } : {}),
      ...(model?.name ? { name: model.name } : {}),
    },
    thinkingLevel,
  }
  return { model, thinkingLevel, runtimeDetails }
}
