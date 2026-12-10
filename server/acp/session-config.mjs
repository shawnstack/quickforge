import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  getSessionState,
  updateSessionModel,
  updateSessionThinkingLevel,
} from '../agent-manager.mjs'
import {
  getActiveProject,
  getDefaultWorkspaceRoot,
  readProjectConfig,
  setActiveProjectPath,
  sameProjectPath,
} from '../project-config.mjs'
import { readStore } from '../storage.mjs'
import { listModelCatalog, resolveImplicitModelPreference, resolveModelBinding } from '../model-catalog.mjs'

const DEFAULT_MODE_ID = 'default'
export const MODEL_CONFIG_ID = 'quickforge.model'
export const THINKING_LEVEL_CONFIG_ID = 'quickforge.thinkingLevel'
const THINKING_LEVELS = [
  { value: 'off', name: 'Off' },
  { value: 'low', name: 'Low' },
  { value: 'medium', name: 'Medium' },
  { value: 'high', name: 'High' },
  { value: 'xhigh', name: 'Extra High' },
]
const DANGEROUS_WORKSPACE_ROOTS = new Set([
  path.parse(process.cwd()).root,
  os.homedir(),
].map((item) => path.resolve(item).toLowerCase()))

export function sessionModes() {
  return {
    currentModeId: DEFAULT_MODE_ID,
    availableModes: [{
      id: DEFAULT_MODE_ID,
      name: 'Default',
      description: 'QuickForge default agent mode',
    }],
  }
}

function parseStoredJson(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return null }
}

function sameBaseUrl(a, b) {
  return String(a || '').trim().replace(/\/$/, '') === String(b || '').trim().replace(/\/$/, '')
}

function sameModel(a, b) {
  return Boolean(a && b && a.id === b.id && a.provider === b.provider && a.api === b.api && sameBaseUrl(a.baseUrl, b.baseUrl))
}

function modelValueId(model) {
  const payload = JSON.stringify({
    id: model.id,
    provider: model.provider,
    api: model.api,
    baseUrl: model.baseUrl,
  })
  return Buffer.from(payload, 'utf8').toString('base64url')
}

function modelDisplayName(model) {
  return `${model.provider} / ${model.id}`
}

function isThinkingLevel(value) {
  return THINKING_LEVELS.some((level) => level.value === value)
}

function thinkingLevelConfigOption(currentModel = null, currentThinkingLevel = 'off') {
  const supportsThinking = currentModel?.reasoning === true
  const options = supportsThinking ? THINKING_LEVELS : THINKING_LEVELS.slice(0, 1)
  const currentValue = supportsThinking && isThinkingLevel(currentThinkingLevel) ? currentThinkingLevel : 'off'
  return {
    id: THINKING_LEVEL_CONFIG_ID,
    name: 'Thinking Level',
    description: supportsThinking
      ? 'Select the reasoning/thinking level for this ACP session.'
      : 'The selected model does not support reasoning, so thinking is disabled.',
    category: 'thought_level',
    type: 'select',
    currentValue,
    options,
  }
}

async function readConfiguredModels() {
  return listModelCatalog({ context: { source: 'acp' } })
}

async function readSelectableConfiguredModels() {
  return readConfiguredModels()
}

async function readActiveModel() {
  const settings = await readStore('settings').catch(() => ({}))
  return resolveImplicitModelPreference(settings?.['active-model'], { source: 'acp' })
}

export async function resolveInitialModel() {
  return readActiveModel()
}

// Resolve the initial thinking level for a new ACP session, mirroring the web UI
// (src/lib/pi-chat.ts resolveNewSessionThinkingLevel): use the level the user last
// picked (`active-thinking-level`), falling back to 'high' for reasoning models and
// 'off' otherwise.
export async function resolveInitialThinkingLevel(model) {
  const settings = await readStore('settings').catch(() => ({}))
  const raw = settings?.['active-thinking-level']
  const saved = isThinkingLevel(raw) ? raw : parseStoredJson(raw)
  if (model?.reasoning !== true) return 'off'
  if (isThinkingLevel(saved)) return saved
  return 'high'
}

export async function sessionConfigOptions(currentModel = null, currentThinkingLevel = 'off') {
  const configuredModels = await readSelectableConfiguredModels()
  const models = [...configuredModels]
  const options = []
  if (currentModel && !models.some((model) => sameModel(model, currentModel))) models.unshift(currentModel)

  if (models.length > 0) {
    const selectedModel = currentModel || models[0]
    const groups = []
    for (const model of models) {
      const groupId = model.provider || 'custom'
      let group = groups.find((item) => item.group === groupId)
      if (!group) {
        group = { group: groupId, name: model.provider || 'Custom', options: [] }
        groups.push(group)
      }
      group.options.push({
        value: modelValueId(model),
        name: modelDisplayName(model),
        description: modelDisplayName(model),
        _meta: { quickforgeModel: model },
      })
    }

    options.push({
      id: MODEL_CONFIG_ID,
      name: 'Model',
      description: 'Select the QuickForge model used by this ACP session.',
      category: 'model',
      type: 'select',
      currentValue: modelValueId(selectedModel),
      options: groups,
    })
  }

  options.push(thinkingLevelConfigOption(currentModel, currentThinkingLevel))
  return options
}

export async function sessionConfigOptionsForSession(sessionId) {
  const state = getSessionState(sessionId)
  if (!state) throw new Error('Session not found')
  return sessionConfigOptions(state.model, state.thinkingLevel)
}

export async function selectSessionModel(sessionId, value) {
  const state = getSessionState(sessionId)
  if (!state) throw new Error('Session not found')
  const models = await readSelectableConfiguredModels()
  if (state.model && !models.some((model) => sameModel(model, state.model))) models.unshift(state.model)
  const selected = models.find((candidate) => modelValueId(candidate) === value)
  if (!selected) throw new Error('Selected model is not configured in QuickForge.')
  const binding = await resolveModelBinding(
    { modelRef: selected.quickforgeModelRef, model: selected },
    {
      context: { source: 'acp' },
      currentModel: state.model,
      allowCurrentHidden: true,
      legacySnapshot: selected,
    },
  )
  const model = binding.model
  await updateSessionModel(sessionId, model, binding.modelRef)
  const thinkingLevel = model.reasoning === true ? state.thinkingLevel : 'off'
  if (thinkingLevel !== state.thinkingLevel) await updateSessionThinkingLevel(sessionId, thinkingLevel)
  return { configOptions: await sessionConfigOptions(model, thinkingLevel) }
}

export async function selectSessionThinkingLevel(sessionId, value) {
  const state = getSessionState(sessionId)
  if (!state) throw new Error('Session not found')
  if (!isThinkingLevel(value)) throw new Error(`Unknown thinking level: ${value}`)
  if (value !== 'off' && state.model?.reasoning !== true) throw new Error('The selected model does not support reasoning.')
  await updateSessionThinkingLevel(sessionId, value)
  return { configOptions: await sessionConfigOptions(state.model, value) }
}

export async function assertSafeAcpCwd(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) {
    throw new Error('ACP session cwd is required.')
  }
  if (!path.isAbsolute(cwd)) {
    throw new Error('ACP session cwd must be an absolute path.')
  }

  const resolved = path.resolve(cwd)
  const stat = await fs.stat(resolved).catch(() => null)
  if (!stat?.isDirectory()) {
    throw new Error(`ACP session cwd is not a directory: ${resolved}`)
  }

  const real = await fs.realpath(resolved)
  const normalized = path.resolve(real).toLowerCase()
  if (DANGEROUS_WORKSPACE_ROOTS.has(normalized)) {
    throw new Error(`Refusing to use unsafe ACP workspace root: ${real}`)
  }
  return real
}

export async function assertSafeAcpAdditionalDirectories(additionalDirectories = []) {
  if (!Array.isArray(additionalDirectories)) return []
  const result = []
  const seen = new Set()
  for (const dir of additionalDirectories) {
    const safeDir = await assertSafeAcpCwd(dir)
    const key = safeDir.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      result.push(safeDir)
    }
  }
  return result
}

/**
 * Checks whether a realpath-resolved cwd matches the configured default workspace root,
 * resolving symlinks on the configured side so aliases like /var vs /private/var match.
 */
async function isDefaultWorkspaceCwd(cwd) {
  const defaultWorkspaceRoot = getDefaultWorkspaceRoot()
  if (!defaultWorkspaceRoot) return false
  if (sameProjectPath(cwd, defaultWorkspaceRoot)) return true
  const resolvedRoot = await fs.realpath(defaultWorkspaceRoot).catch(() => null)
  return resolvedRoot ? sameProjectPath(cwd, resolvedRoot) : false
}

/**
 * Checks whether a realpath-resolved cwd points at a configured project path,
 * resolving symlinks on the project side when the path exists on disk.
 */
async function cwdMatchesProjectPath(cwd, projectPath) {
  if (sameProjectPath(cwd, projectPath)) return true
  const resolved = await fs.realpath(projectPath).catch(() => null)
  return resolved ? sameProjectPath(cwd, resolved) : false
}

export async function resolveProjectForCwd(cwd) {
  const resolvedCwd = await assertSafeAcpCwd(cwd)
  if (await isDefaultWorkspaceCwd(resolvedCwd)) return null
  const config = await readProjectConfig()
  let project = null
  for (const item of config.projects) {
    if (await cwdMatchesProjectPath(resolvedCwd, item.path)) {
      project = item
      break
    }
  }
  if (!project) {
    const updated = await setActiveProjectPath(resolvedCwd)
    project = updated.project
  }
  return project || getActiveProject(config)
}
