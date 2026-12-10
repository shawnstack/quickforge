import { describe, expect, it } from 'vitest'
import {
  callExport,
  callImportHttp,
  callInspectFile,
  makeBackup,
  mockRes,
  withTempBackup,
} from './helpers/backup-test-helpers.mjs'

describe('backup export — settings sections', () => {
  it('allows authenticated remote backup access and rejects unauthenticated clients', async () => {
    await withTempBackup(async (backup) => {
      const authorizedRes = mockRes()
      await backup.handleBackupApi(
        { method: 'GET' },
        authorizedRes,
        new URL('http://localhost/api/backup/export?sections=providerKeys&includeSecrets=true'),
        { isLocalRequest: false, remoteAuthorized: true },
      )
      expect(authorizedRes._status).toBe(200)

      await expect(backup.handleBackupApi(
        { method: 'GET' },
        mockRes(),
        new URL('http://localhost/api/backup/export'),
        { isLocalRequest: false, remoteAuthorized: false },
      )).rejects.toMatchObject({ statusCode: 403, errorCode: 'backup_auth_required' })
    })
  })

  it('defaults to core config and excludes conversations', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { theme: 'dark' })
      await storage.writeStore('sessions', { session1: { title: 'large history' } })
      await storage.writeStore('sessions-metadata', { session1: { id: 'session1' } })

      const { res, json } = await callExport(backup)

      expect(res._status).toBe(200)
      expect(json.scope).toBe('config')
      expect(json.data.settings).toEqual({ theme: 'dark' })
      expect(json.data.projects).toBeUndefined()
      expect(json.data.sessions).toBeUndefined()
      expect(json.data.sessionsMetadata).toBeUndefined()
      expect(json.data.sessionIndex).toBeUndefined()
      expect(json.data['session-index']).toBeUndefined()
    })
  })

  it('exports only selected settings sections, including provider keys', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { theme: 'dark' })
      await storage.writeStore('provider-keys', { openai: 'key' })
      await storage.writeStore('custom-providers', { local: { id: 'local' } })

      const { res, json } = await callExport(backup, 'http://localhost/api/backup/export?sections=settings,providerKeys')

      expect(res._status).toBe(200)
      expect(json.exportedSections).toEqual(['settings', 'providerKeys'])
      expect(json.data.settings).toEqual({ theme: 'dark' })
      expect(json.data.providerKeys).toEqual({ openai: 'key' })
      expect(json.data.customProviders).toBeUndefined()
      expect(json.data.sessions).toBeUndefined()
    })
  })

  it('rejects full-scope exports from the ordinary HTTP entry', async () => {
    await withTempBackup(async (backup) => {
      await expect(callExport(backup, 'http://localhost/api/backup/export?scope=all'))
        .rejects.toMatchObject({ statusCode: 403, errorCode: 'backup_scope_forbidden' })
      await expect(callExport(backup, 'http://localhost/api/backup/export?scope=sessions'))
        .rejects.toMatchObject({ statusCode: 403, errorCode: 'backup_scope_forbidden' })
    })
  })

  it('rejects conversation, share, and LAN imports from the ordinary HTTP entry', async () => {
    await withTempBackup(async (backup) => {
      for (const section of ['conversations', 'sessionsMetadata', 'shares', 'lanAccess']) {
        await expect(callImportHttp(backup, {
          backup: makeBackup({ settings: {}, ...(section === 'conversations' ? { sessions: {} } : {}), ...(section === 'sessionsMetadata' ? { sessionsMetadata: {} } : {}), ...(section === 'shares' ? { shares: {} } : {}), ...(section === 'lanAccess' ? { lanAccess: {} } : {}) }),
          sections: [section],
        })).rejects.toMatchObject({ statusCode: 403, errorCode: 'backup_section_forbidden' })
      }
    })
  })

  it('rejects projects in the section-based export API', async () => {
    await withTempBackup(async (backup) => {
      await expect(callExport(backup, 'http://localhost/api/backup/export?sections=settings,projects'))
        .rejects.toThrow('Invalid export section: projects')
    })
  })

  it('rejects conversations in the new section-based export API', async () => {
    await withTempBackup(async (backup) => {
      await expect(callExport(backup, 'http://localhost/api/backup/export?sections=settings,conversations'))
        .rejects.toThrow('Invalid export section: conversations')
    })
  })
})

describe('backup import — file inspect', () => {
  it('extracts settings from a full backup and reports ignored conversations', async () => {
    await withTempBackup(async (backup) => {
      const fullBackupText = JSON.stringify(makeBackup({
        settings: { theme: 'dark' },
        sessions: { big: { id: 'big', messages: ['history'] } },
        sessionsMetadata: { big: { id: 'big' } },
      }))

      const { res, json } = await callInspectFile(backup, fullBackupText)

      expect(res._status).toBe(200)
      expect(json.importToken).toBeTruthy()
      expect(json.sections.settings).toBe(1)
      expect(json.sections.sessions).toBeUndefined()
      expect(json.ignoredConversations).toBe(true)
    })
  })

  it('ignores legacy project data while preserving valid settings', async () => {
    await withTempBackup(async (backup) => {
      const text = JSON.stringify(makeBackup({
        settings: { theme: 'dark' },
        projects: { activeProjectId: 'local', globalSkills: ['example'], projects: [] },
      }))

      const { res, json } = await callInspectFile(backup, text)

      expect(res._status).toBe(200)
      expect(json.sections.settings).toBe(1)
      expect(json.sections.projects).toBeUndefined()
      expect(json.ignoredProjects).toBe(true)
      expect(json.warnings.some((warning) => warning.includes('local machine data'))).toBe(true)
    })
  })
})
