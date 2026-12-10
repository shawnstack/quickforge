import { isAuthenticatedAppClient } from '../access-policy.mjs'
import { isScheduledRunsMaintenanceActive } from '../scheduled-runs-maintenance.mjs'
import { isSessionStateAuthoritative } from '../session-state-service.mjs'
import { isSessionStateMaintenanceActive } from '../session-state-maintenance.mjs'
import { restoreSessionStateSnapshot } from '../session-state-backup.mjs'
import { isShareMaintenanceActive } from '../share-maintenance.mjs'
import { isLanAccessMaintenanceActive } from '../lan-access-maintenance.mjs'
import { destroyAgent, listSessions } from '../agent-manager.mjs'
import { logger } from '../utils/logger.mjs'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { ensureStorage, readStore, writeStore } from '../storage.mjs'
import {
  assertObjectSection,
  countKeys,
  filterSessionsByMetadata,
  normalizeExportSections,
  parseBoolean,
} from './backup/constants.mjs'
import { buildBackup, writeSafetyBackup } from './backup/export-builder.mjs'
import {
  deletePendingImportBackup,
  extractSettingsBackupFromText,
  readPendingImportBackup,
  readTextBody,
  writePendingImportBackup,
} from './backup/import-files.mjs'
import { inspectBackup, parseImportPayload, validateSettingsImportBackup } from './backup/validation.mjs'
import { mergeRecordStore, restoreSettingsSections, restoreShareAndLanSections } from './backup/restore.mjs'

const INTERNAL_BACKUP_CAPABILITY = Symbol('quickforge.internalBackupCapability')

export function createInternalBackupContext() {
  return Object.freeze({ [INTERNAL_BACKUP_CAPABILITY]: true })
}

function hasInternalBackupCapability(context) {
  return context?.[INTERNAL_BACKUP_CAPABILITY] === true
}

function assertPublicBackupBoundary(context, operation, { scope, sections } = {}) {
  if (hasInternalBackupCapability(context)) return
  if (operation === 'export') {
    if (scope && scope !== 'config') {
      const error = new Error('HTTP backup export is limited to settings sections')
      error.statusCode = 403
      error.errorCode = 'backup_scope_forbidden'
      throw error
    }
    if (sections !== undefined && sections !== null && sections !== '') {
      normalizeExportSections(sections)
    }
    return
  }
  if (operation === 'import') {
    const requested = Array.isArray(sections) ? sections : []
    const forbidden = requested.filter((id) => ['conversations', 'sessions', 'sessionsMetadata', 'shares', 'lanAccess'].includes(String(id)))
    if (forbidden.length > 0) {
      const error = new Error(`HTTP backup import cannot restore: ${forbidden.join(', ')}`)
      error.statusCode = 403
      error.errorCode = 'backup_section_forbidden'
      throw error
    }
  }
}

function normalizeSessionMetadata(sessions, metadata) {
  if (!sessions) return metadata
  const sessionsObject = assertObjectSection(sessions, 'sessions')
  const metadataObject = metadata === undefined ? {} : assertObjectSection(metadata, 'sessionsMetadata')
  const nextMetadata = {}
  const now = new Date().toISOString()

  for (const [sessionId, session] of Object.entries(sessionsObject)) {
    if (!session || typeof session !== 'object' || Array.isArray(session)) continue
    const existing = metadataObject?.[sessionId]
    if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
      nextMetadata[sessionId] = {
        ...existing,
        ...(!Number.isInteger(existing.stateVersion) && Number.isInteger(session.stateVersion) && session.stateVersion >= 0
          ? { stateVersion: session.stateVersion }
          : {}),
      }
      continue
    }
    nextMetadata[sessionId] = {
      id: sessionId,
      title: typeof session.title === 'string' ? session.title : 'New chat',
      createdAt: typeof session.createdAt === 'string' ? session.createdAt : now,
      lastModified: typeof session.lastModified === 'string' ? session.lastModified : now,
      messageCount: Array.isArray(session.messages) ? session.messages.length : 0,
      stateVersion: Number.isInteger(session.stateVersion) && session.stateVersion >= 0 ? session.stateVersion : undefined,
      thinkingLevel: typeof session.thinkingLevel === 'string' ? session.thinkingLevel : 'off',
      preview: '',
      scope: session.scope === 'project' ? 'project' : 'global',
      projectId: session.scope === 'project' && session.projectId ? String(session.projectId) : undefined,
      taskStatus: session.taskStatus || 'idle',
      taskStartedAt: session.taskStartedAt ?? null,
      taskFinishedAt: session.taskFinishedAt ?? null,
    }
  }

  return nextMetadata
}

async function destroyActiveSessionsBeforeConversationRestore() {
  for (const { sessionId } of listSessions()) {
    try {
      await destroyAgent(sessionId)
    } catch (error) {
      logger.warn(`Failed to destroy in-memory agent before conversation restore ${sessionId}:`, error?.message || error)
    }
  }
}

async function restoreValidatedBackup(backup, mode = 'replace') {
  const merge = mode === 'merge'
  const { sections } = backup
  const summary = await restoreSettingsSections(sections, mode)

  if (sections.sessions !== undefined || sections.sessionsMetadata !== undefined) {
    await destroyActiveSessionsBeforeConversationRestore()
    if (isSessionStateAuthoritative()) {
      if (sections.sessions === undefined) {
        const error = new Error('Session metadata restore requires session bodies in authoritative mode')
        error.statusCode = 400
        throw error
      }
      try {
        const restored = await restoreSessionStateSnapshot(
          { sessions: sections.sessions, sessionsMetadata: sections.sessionsMetadata ?? {} },
          { mode },
        )
        summary.sessions = restored.sessions
        summary.sessionsMetadata = restored.sessionsMetadata
      } catch (error) {
        if (error instanceof TypeError) error.statusCode = 400
        throw error
      }
    } else {
      if (sections.sessions !== undefined) {
        const sessions = filterSessionsByMetadata(sections.sessions, sections.sessionsMetadata)
        const value = merge ? mergeRecordStore(await readStore('sessions'), sessions) : sessions
        await writeStore('sessions', value)
        summary.sessions = countKeys(value)
      }

      if (sections.sessionsMetadata !== undefined) {
        const value = merge ? mergeRecordStore(await readStore('sessions-metadata'), sections.sessionsMetadata) : sections.sessionsMetadata
        await writeStore('sessions-metadata', value)
        summary.sessionsMetadata = countKeys(value)
      }
    }
  }

  Object.assign(summary, await restoreShareAndLanSections(sections, mode))
  return summary
}

export async function handleBackupApi(req, res, url, context = { isLocalRequest: true }) {
  if (!hasInternalBackupCapability(context) && !isAuthenticatedAppClient(context)) {
    const error = new Error('Backup import and export require a local or authenticated remote client.')
    error.statusCode = 403
    error.errorCode = 'backup_auth_required'
    throw error
  }
  if (req.method === 'GET' && url.pathname === '/api/backup/export') {
    assertPublicBackupBoundary(context, 'export', {
      scope: url.searchParams.get('scope'),
      sections: url.searchParams.get('sections'),
    })
    if (isScheduledRunsMaintenanceActive()) {
      const error = new Error('Scheduled task maintenance is in progress')
      error.statusCode = 423
      error.errorCode = 'scheduled_runs_maintenance'
      throw error
    }
    await ensureStorage()
    sendJson(res, 200, await buildBackup(url.searchParams.get('scope'), {
      sections: url.searchParams.get('sections'),
      includeSecrets: parseBoolean(url.searchParams.get('includeSecrets')),
    }))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/backup/inspect') {
    await ensureStorage()
    const body = await readJsonBody(req)
    sendJson(res, 200, await inspectBackup(body, normalizeSessionMetadata))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/backup/inspect-file') {
    await ensureStorage()
    const text = await readTextBody(req)
    const { backup, ignoredConversations } = extractSettingsBackupFromText(text)
    const { backup: validBackup, invalidSections, ignoredProjects } = validateSettingsImportBackup(backup)
    const inspect = await inspectBackup(validBackup, normalizeSessionMetadata)
    if (ignoredProjects) inspect.warnings.push('Project lists and project-specific settings are local machine data and will not be imported.')
    const token = await writePendingImportBackup(validBackup)
    sendJson(res, 200, { ...inspect, invalidSections, ignoredConversations, ignoredProjects, importToken: token })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/backup/import') {
    await ensureStorage()
    const body = await readJsonBody(req)
    const importBody = body?.importToken ? { ...body, backup: await readPendingImportBackup(body.importToken) } : body
    if (!hasInternalBackupCapability(context) && Array.isArray(importBody?.sections)) {
      assertPublicBackupBoundary(context, 'import', { sections: importBody.sections })
    }
    const { backup, mode } = parseImportPayload(importBody, normalizeSessionMetadata)
    assertPublicBackupBoundary(context, 'import', {
      sections: importBody?.sections ?? Object.entries(backup.sections)
        .filter(([, value]) => value !== undefined)
        .map(([id]) => id),
    })
    const restoringSessions = backup.sections.sessions !== undefined || backup.sections.sessionsMetadata !== undefined
    const restoringShares = backup.sections.shares !== undefined
    const restoringLanAccess = backup.sections.lanAccess !== undefined
    if (restoringSessions && isSessionStateAuthoritative() && isSessionStateMaintenanceActive()) {
      const error = new Error('Session state maintenance is in progress')
      error.statusCode = 423
      error.errorCode = 'session_state_maintenance'
      throw error
    }
    if (restoringShares && isShareMaintenanceActive()) {
      const error = new Error('Share storage maintenance is in progress')
      error.statusCode = 423
      error.errorCode = 'share_maintenance'
      throw error
    }
    if (restoringLanAccess && isLanAccessMaintenanceActive()) {
      const error = new Error('LAN access storage maintenance is in progress')
      error.statusCode = 423
      error.errorCode = 'lan_access_maintenance'
      throw error
    }
    const safetyBackupPath = await writeSafetyBackup(restoringSessions || restoringShares || restoringLanAccess ? 'all' : 'config')
    const summary = await restoreValidatedBackup(backup, mode)
    if (body?.importToken) await deletePendingImportBackup(body.importToken)
    sendJson(res, 200, { ok: true, safetyBackupPath, summary })
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
