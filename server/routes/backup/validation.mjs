import {
  BACKUP_VERSION,
  assertObjectSection,
  countKeys,
  filterSessionsByMetadata,
  localProjectIds,
  normalizeMode,
  restoreSectionIds,
  scheduledTasksWithMissingProjects,
  settingsSectionIds,
} from './constants.mjs'

function section(data, key, legacyKey) {
  if (!data || typeof data !== 'object') return undefined
  if (Object.prototype.hasOwnProperty.call(data, key)) return data[key]
  if (legacyKey && Object.prototype.hasOwnProperty.call(data, legacyKey)) return data[legacyKey]
  return undefined
}

export function normalizeBackupPayload(payload) {
  const backup = payload?.backup && typeof payload.backup === 'object' ? payload.backup : payload
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    const error = new Error('Invalid backup file')
    error.statusCode = 400
    throw error
  }

  const hasEnvelope = backup.data && typeof backup.data === 'object' && !Array.isArray(backup.data)
  if (hasEnvelope && Number.isInteger(backup.version) && backup.version > BACKUP_VERSION) {
    const error = new Error(`Unsupported backup version: ${backup.version}`)
    error.statusCode = 400
    throw error
  }

  const data = hasEnvelope
    ? backup.data
    : backup

  const sections = {
    settings: section(data, 'settings'),
    mcp: section(data, 'mcp'),
    providerKeys: section(data, 'providerKeys', 'provider-keys'),
    customProviders: section(data, 'customProviders', 'custom-providers'),
    projects: section(data, 'projects'),
    scheduledTasks: section(data, 'scheduledTasks', 'scheduled-tasks'),
    bots: section(data, 'bots'),
    sessions: section(data, 'sessions'),
    sessionsMetadata: section(data, 'sessionsMetadata', 'sessions-metadata'),
    shares: section(data, 'shares'),
    lanAccess: section(data, 'lanAccess'),
  }

  if (
    sections.mcp === undefined &&
    sections.settings && typeof sections.settings === 'object' && !Array.isArray(sections.settings) &&
    Object.prototype.hasOwnProperty.call(sections.settings, 'mcpServers')
  ) {
    const { mcpServers, ...restSettings } = sections.settings
    sections.settings = restSettings
    sections.mcp = { mcpServers: Array.isArray(mcpServers) ? mcpServers : [] }
  }

  if (Object.values(sections).every((value) => value === undefined)) {
    const error = new Error('Backup does not contain any restorable sections')
    error.statusCode = 400
    throw error
  }

  return {
    app: typeof backup.app === 'string' ? backup.app : null,
    version: Number.isInteger(backup.version) ? backup.version : null,
    exportedAt: typeof backup.exportedAt === 'string' ? backup.exportedAt : null,
    scope: typeof backup.scope === 'string' ? backup.scope : null,
    includeSecrets: backup.includeSecrets === true,
    sections,
  }
}

export function validateSettingsImportBackup(payload) {
  const normalized = normalizeBackupPayload(payload)
  const validSections = {}
  const invalidSections = {}
  const ignoredProjects = normalized.sections.projects !== undefined

  for (const id of settingsSectionIds) {
    const value = normalized.sections[id]
    if (value === undefined) continue
    try {
      validSections[id] = assertObjectSection(value, id)
    } catch (error) {
      invalidSections[id] = error instanceof Error ? error.message : `Invalid backup section: ${id}`
    }
  }

  if (Object.keys(validSections).length === 0) {
    const error = new Error('Backup does not contain any valid settings sections')
    error.statusCode = 400
    throw error
  }

  return {
    backup: {
      app: normalized.app,
      version: normalized.version,
      exportedAt: normalized.exportedAt,
      scope: 'config',
      includeSecrets: normalized.includeSecrets,
      data: validSections,
    },
    invalidSections,
    ignoredProjects,
  }
}

export function validateBackupPayload(payload, normalizeSessionMetadata) {
  const backup = normalizeBackupPayload(payload)
  const { sections } = backup

  const sessions = assertObjectSection(sections.sessions, 'sessions')
  const sessionsMetadata = sessions !== undefined
    ? normalizeSessionMetadata(sessions, sections.sessionsMetadata)
    : assertObjectSection(sections.sessionsMetadata, 'sessionsMetadata')

  const validatedSections = {
    settings: assertObjectSection(sections.settings, 'settings'),
    mcp: assertObjectSection(sections.mcp, 'mcp'),
    providerKeys: assertObjectSection(sections.providerKeys, 'providerKeys'),
    customProviders: assertObjectSection(sections.customProviders, 'customProviders'),
    scheduledTasks: assertObjectSection(sections.scheduledTasks, 'scheduledTasks'),
    bots: assertObjectSection(sections.bots, 'bots'),
    sessions,
    sessionsMetadata,
    shares: assertObjectSection(sections.shares, 'shares'),
    lanAccess: assertObjectSection(sections.lanAccess, 'lanAccess'),
  }

  if (Object.values(validatedSections).every((value) => value === undefined)) {
    const error = new Error('Backup does not contain any restorable sections')
    error.statusCode = 400
    throw error
  }

  return {
    ...backup,
    sections: validatedSections,
  }
}

function normalizeRestoreSections(value, sections) {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value)) {
    const error = new Error('Invalid restore sections')
    error.statusCode = 400
    throw error
  }

  const selected = new Set()
  for (const item of value) {
    const id = String(item)
    if (!restoreSectionIds.has(id)) {
      const error = new Error(`Invalid restore section: ${id}`)
      error.statusCode = 400
      throw error
    }
    selected.add(id)
  }

  if (selected.size === 0) {
    const error = new Error('No restore sections selected')
    error.statusCode = 400
    throw error
  }

  const unavailable = [...selected].filter((id) => {
    if (id === 'conversations') return sections.sessions === undefined && sections.sessionsMetadata === undefined
    if (id === 'shares') return sections.shares === undefined
    if (id === 'lanAccess') return sections.lanAccess === undefined
    return sections[id] === undefined
  })
  if (unavailable.length > 0) {
    const error = new Error(`Selected restore section is not available in backup: ${unavailable.join(', ')}`)
    error.statusCode = 400
    throw error
  }

  return selected
}

function filterRestoreSections(sections, selected) {
  if (!selected) return sections
  return {
    settings: selected.has('settings') ? sections.settings : undefined,
    mcp: selected.has('mcp') ? sections.mcp : undefined,
    providerKeys: selected.has('providerKeys') ? sections.providerKeys : undefined,
    customProviders: selected.has('customProviders') ? sections.customProviders : undefined,
    scheduledTasks: selected.has('scheduledTasks') ? sections.scheduledTasks : undefined,
    bots: selected.has('bots') ? sections.bots : undefined,
    sessions: selected.has('conversations') ? sections.sessions : undefined,
    sessionsMetadata: selected.has('conversations') ? sections.sessionsMetadata : undefined,
    shares: selected.has('shares') ? sections.shares : undefined,
    lanAccess: selected.has('lanAccess') ? sections.lanAccess : undefined,
  }
}

function backupWithSelectedSections(backup, selected) {
  return selected ? { ...backup, sections: filterRestoreSections(backup.sections, selected) } : backup
}

export function parseImportPayload(body, normalizeSessionMetadata) {
  const payload = body?.backup && typeof body.backup === 'object' ? body.backup : body
  const normalized = normalizeBackupPayload(payload)
  const requestedSections = body?.backup && typeof body === 'object' ? body.sections : undefined
  const selected = normalizeRestoreSections(requestedSections, normalized.sections)
  const filtered = selected ? backupWithSelectedSections(normalized, selected) : normalized
  const backup = validateBackupPayload({
    app: filtered.app,
    version: filtered.version,
    exportedAt: filtered.exportedAt,
    scope: filtered.scope,
    includeSecrets: filtered.includeSecrets,
    data: filtered.sections,
  }, normalizeSessionMetadata)
  const mode = normalizeMode(body?.mode)
  return { backup, mode }
}

function buildSummary(sections) {
  const summary = {}
  if (sections.settings !== undefined) summary.settings = countKeys(sections.settings)
  if (sections.mcp !== undefined) summary.mcp = Array.isArray(sections.mcp?.mcpServers) ? sections.mcp.mcpServers.length : countKeys(sections.mcp)
  if (sections.providerKeys !== undefined) summary.providerKeys = countKeys(sections.providerKeys)
  if (sections.customProviders !== undefined) summary.customProviders = countKeys(sections.customProviders)
  if (sections.scheduledTasks !== undefined) summary.scheduledTasks = countKeys(sections.scheduledTasks)
  if (sections.bots !== undefined) summary.bots = countKeys(sections.bots)
  if (sections.sessions !== undefined) summary.sessions = countKeys(filterSessionsByMetadata(sections.sessions, sections.sessionsMetadata))
  if (sections.sessionsMetadata !== undefined) summary.sessionsMetadata = countKeys(sections.sessionsMetadata)
  if (sections.shares !== undefined) summary.shares = countKeys(sections.shares)
  if (sections.lanAccess !== undefined) {
    summary.lanAccess = sections.lanAccess && Array.isArray(sections.lanAccess.tokens) ? sections.lanAccess.tokens.length : 0
  }
  return summary
}

export async function inspectBackup(payload, normalizeSessionMetadata) {
  const normalized = normalizeBackupPayload(payload)
  const ignoredProjects = normalized.sections.projects !== undefined
  const backup = validateBackupPayload(payload, normalizeSessionMetadata)
  const summary = buildSummary(backup.sections)
  const warnings = []
  const containsSecrets = countKeys(backup.sections.providerKeys) > 0
  const missingProjectTasks = backup.sections.scheduledTasks === undefined
    ? []
    : scheduledTasksWithMissingProjects(backup.sections.scheduledTasks, await localProjectIds())

  if (containsSecrets) warnings.push('Backup contains API keys.')
  if (ignoredProjects) warnings.push('Project lists and project-specific settings are local machine data and will not be imported.')
  if (backup.sections.sessions !== undefined || backup.sections.sessionsMetadata !== undefined) {
    warnings.push('Importing conversations will replace local conversation data.')
  }
  if (backup.sections.shares !== undefined) {
    warnings.push('Importing shares will replace local share links (only hashes are exported, raw passwords and tokens stay local).')
  }
  if (backup.sections.lanAccess !== undefined) {
    warnings.push('Importing LAN access configuration will replace the local LAN access config (将替换局域网访问配置，包括 enabled 开关). Only hashes are exported; raw passwords and tokens stay local.')
  }
  if (missingProjectTasks.length > 0) {
    warnings.push(`${missingProjectTasks.length} scheduled task(s) reference projects that are not registered locally and will be paused after import.`)
  }

  return {
    ok: true,
    app: backup.app,
    version: backup.version,
    exportedAt: backup.exportedAt,
    scope: backup.scope,
    includeSecrets: containsSecrets || backup.includeSecrets,
    sections: summary,
    warnings,
  }
}
