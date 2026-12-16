import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readScheduledTasksForBackup } from '../../scheduled-runs-backup.mjs'
import { exportBotsForBackup } from '../../bots-backup.mjs'
import { isSessionStateAuthoritative } from '../../session-state-service.mjs'
import { exportSessionStateForBackup } from '../../session-state-backup.mjs'
import { exportShareStateForBackup } from '../../share-backup.mjs'
import { exportLanAccessStateForBackup } from '../../lan-access-backup.mjs'
import { readStore, readProjectConfigData, storageDir } from '../../storage.mjs'
import {
  BACKUP_APP,
  BACKUP_VERSION,
  normalizeExportSections,
  normalizeScope,
  settingsSectionIds,
} from './constants.mjs'

function backupTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-')
}

export async function buildBackup(scope = 'all', options = {}) {
  const normalizedScope = normalizeScope(scope)
  const selected = normalizeExportSections(options.sections)
  const includeConfig = selected ? true : normalizedScope === 'all' || normalizedScope === 'config'
  const includeSessions = selected ? false : normalizedScope === 'all' || normalizedScope === 'sessions'
  const includeShares = selected ? false : normalizedScope === 'all' || normalizedScope === 'shares'
  const includeLanAccess = selected ? false : normalizedScope === 'all' || normalizedScope === 'lan-access'
  const includeSecrets = selected ? selected.has('providerKeys') : Boolean(options.includeSecrets && includeConfig)
  const data = {}
  let sessionState = null
  let shareState = null
  let lanAccessState = null

  if (includeConfig) {
    const shouldInclude = (id) => !selected || selected.has(id)
    const entries = await Promise.all([
      shouldInclude('settings') ? readStore('settings').then((value) => ['settings', value]) : null,
      shouldInclude('mcp') ? readStore('mcp').then((value) => ['mcp', value]) : null,
      shouldInclude('providerKeys') ? readStore('provider-keys').then((value) => ['providerKeys', value]) : null,
      shouldInclude('customProviders') ? readStore('custom-providers').then((value) => ['customProviders', value]) : null,
      shouldInclude('scheduledTasks') ? readScheduledTasksForBackup().then((value) => ['scheduledTasks', value]) : null,
      shouldInclude('bots') ? exportBotsForBackup().then((value) => ['bots', value]) : null,
      options.includeLocalProjects ? readProjectConfigData().then((value) => ['projects', value]) : null,
    ])
    for (const entry of entries) {
      if (entry) data[entry[0]] = entry[1]
    }
  }

  if (includeSessions) {
    if (isSessionStateAuthoritative()) {
      const snapshot = await exportSessionStateForBackup()
      Object.assign(data, {
        sessions: snapshot.sessions,
        sessionsMetadata: snapshot.sessionsMetadata,
      })
      sessionState = { phase: snapshot.phase, count: snapshot.count, digest: snapshot.digest }
    } else {
      const [sessions, sessionsMetadata] = await Promise.all([
        readStore('sessions'),
        readStore('sessions-metadata'),
      ])
      Object.assign(data, {
        sessions,
        sessionsMetadata,
      })
    }
  }

  if (includeShares) {
    const snapshot = await exportShareStateForBackup()
    Object.assign(data, { shares: snapshot.shares })
    shareState = { count: snapshot.count, digest: snapshot.digest }
  }

  if (includeLanAccess) {
    const snapshot = await exportLanAccessStateForBackup()
    Object.assign(data, { lanAccess: snapshot.lanAccess })
    lanAccessState = { count: snapshot.count, digest: snapshot.digest }
  }

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    scope: selected ? 'config' : normalizedScope,
    exportedSections: selected ? settingsSectionIds.filter((id) => selected.has(id)) : undefined,
    includeSecrets,
    ...(sessionState ? { sessionState } : {}),
    ...(shareState ? { shareState } : {}),
    ...(lanAccessState ? { lanAccessState } : {}),
    data,
  }
}

export async function writeSafetyBackup(scope = 'config') {
  const backup = await buildBackup(scope, { includeSecrets: true, includeLocalProjects: true })
  const dir = path.join(storageDir, 'backups')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, `quickforge-before-restore-${backupTimestamp()}.json`)
  await fs.writeFile(file, `${JSON.stringify(backup, null, 2)}\n`, 'utf8')
  return file
}
