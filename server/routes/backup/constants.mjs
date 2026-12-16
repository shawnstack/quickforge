import { readProjectConfigData } from '../../storage.mjs'

export const BACKUP_VERSION = 1
export const BACKUP_APP = 'quickforge'
export const IMPORT_UPLOAD_MAX_BYTES = Number(process.env.QUICKFORGE_IMPORT_UPLOAD_MAX_BYTES || 1024 * 1024 * 1024)
export const backupScopes = new Set(['all', 'config', 'sessions', 'shares', 'lan-access'])
export const settingsSectionIds = ['settings', 'mcp', 'providerKeys', 'customProviders', 'scheduledTasks', 'bots']
export const exportSectionIds = new Set(settingsSectionIds)
export const restoreSectionIds = new Set([...settingsSectionIds, 'conversations', 'shares', 'lanAccess'])
export const restoreModes = new Set(['replace', 'merge'])

export function normalizeMode(value) {
  const mode = String(value || 'replace')
  if (restoreModes.has(mode)) return mode
  const error = new Error(`Invalid restore mode: ${mode}`)
  error.statusCode = 400
  throw error
}

export function normalizeScope(value) {
  const scope = String(value || 'config')
  return backupScopes.has(scope) ? scope : 'config'
}

export function parseBoolean(value) {
  const text = String(value || '').toLowerCase()
  return text === '1' || text === 'true' || text === 'yes'
}

export function normalizeExportSections(value) {
  if (value === null || value === undefined || value === '') return null
  const items = Array.isArray(value) ? value : String(value).split(',')
  const selected = new Set()
  for (const item of items) {
    const id = String(item).trim()
    if (!exportSectionIds.has(id)) {
      const error = new Error(`Invalid export section: ${id}`)
      error.statusCode = 400
      throw error
    }
    selected.add(id)
  }
  if (selected.size === 0) {
    const error = new Error('No export sections selected')
    error.statusCode = 400
    throw error
  }
  return selected
}

export function assertObjectSection(value, name) {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error(`Invalid backup section: ${name}`)
    error.statusCode = 400
    throw error
  }
  return value
}

export function filterSessionsByMetadata(sessions, metadata) {
  if (!sessions || !metadata) return sessions
  const metadataIds = new Set(Object.keys(metadata))
  return Object.fromEntries(Object.entries(sessions).filter(([sessionId]) => metadataIds.has(sessionId)))
}

export function countKeys(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).length : 0
}

export async function localProjectIds() {
  const config = await readProjectConfigData()
  return new Set(
    (Array.isArray(config?.projects) ? config.projects : [])
      .map((project) => project?.id)
      .filter((id) => typeof id === 'string'),
  )
}

export function scheduledTasksWithMissingProjects(tasks, projectIds) {
  if (!tasks || typeof tasks !== 'object' || Array.isArray(tasks)) return []
  return Object.values(tasks).filter((task) => (
    task && typeof task === 'object' && !Array.isArray(task) &&
    typeof task.projectId === 'string' && task.projectId && !projectIds.has(task.projectId)
  ))
}

export function pauseScheduledTasksWithMissingProjects(tasks, projectIds) {
  if (!tasks || typeof tasks !== 'object' || Array.isArray(tasks)) return tasks
  return Object.fromEntries(Object.entries(tasks).map(([id, task]) => {
    if (
      task && typeof task === 'object' && !Array.isArray(task) &&
      typeof task.projectId === 'string' && task.projectId && !projectIds.has(task.projectId)
    ) {
      return [id, { ...task, status: 'paused' }]
    }
    return [id, task]
  }))
}
