import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import {
  callExport,
  callImport,
  callImportWithToken,
  callInspectFile,
  makeBackup,
  withTempBackup,
} from './helpers/backup-test-helpers.mjs'

describe('backup import — safety backup', () => {
  it('writes a safety backup before restoring', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { important: 'data' })
      await storage.writeProjectConfigData({
        activeProjectId: 'project-1',
        globalSkills: ['example'],
        projects: [{ id: 'project-1', name: 'Local', path: 'C:\\local', skills: [], commandDir: '' }],
      })

      const bk = makeBackup({ settings: { replaced: true } })
      const { json } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings'],
        mode: 'replace',
      })

      expect(json.safetyBackupPath).toBeTruthy()
      const safetyBackup = JSON.parse(await fs.readFile(json.safetyBackupPath, 'utf8'))
      expect(safetyBackup.scope).toBe('config')
      expect(safetyBackup.data.settings).toEqual({ important: 'data' })
      expect(safetyBackup.data.projects.projects[0].id).toBe('project-1')
      expect(safetyBackup.data.sessions).toBeUndefined()
    })
  })

  it('keeps full safety backup when restoring conversations', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { important: 'data' })
      await storage.writeStore('sessions', { local: { id: 'local', title: 'local' } })
      await storage.writeStore('sessions-metadata', { local: { id: 'local' } })

      const bk = makeBackup({
        sessions: { incoming: { title: 'incoming' } },
        sessionsMetadata: { incoming: { id: 'incoming' } },
      })
      const { json } = await callImport(backup, storage, {
        backup: bk,
        sections: ['conversations'],
        mode: 'replace',
      })

      const safetyBackup = JSON.parse(await fs.readFile(json.safetyBackupPath, 'utf8'))
      expect(safetyBackup.scope).toBe('all')
      expect(safetyBackup.data.sessions.local.title).toBe('local')
    })
  })
})

describe('backup import — validation', () => {
  it('keeps an import token after a failed attempt and deletes it after success', async () => {
    await withTempBackup(async (backup, storage) => {
      const { json: inspect } = await callInspectFile(backup, JSON.stringify(makeBackup({ settings: { theme: 'light' } })))

      await expect(callImportWithToken(backup, {
        importToken: inspect.importToken,
        sections: ['settings'],
        mode: 'invalid',
      })).rejects.toThrow('Invalid restore mode: invalid')

      const { res } = await callImportWithToken(backup, {
        importToken: inspect.importToken,
        sections: ['settings'],
        mode: 'replace',
      })
      expect(res._status).toBe(200)
      expect(await storage.readStore('settings')).toEqual({ theme: 'light' })

      await expect(callImportWithToken(backup, {
        importToken: inspect.importToken,
        sections: ['settings'],
        mode: 'replace',
      })).rejects.toThrow('Import preview has expired')
    })
  })

  it('keeps scheduled task runs complete in backup and restores them through SQLite', async () => {
    await withTempBackup(async (backup, storage) => {
      const metadata = {
        'task-with-runs': {
          id: 'task-with-runs',
          title: '备份任务',
          status: 'enabled',
          projectId: null,
        },
      }
      await storage.writeStore('scheduled-tasks', metadata)
      const { createScheduledTaskRunsRepository } = await import('../../server/sqlite/scheduled-task-runs-repository.mjs')
      const runsRepository = createScheduledTaskRunsRepository()
      runsRepository.upsert('task-with-runs', {
        id: 'run-json',
        status: 'success',
        trigger: 'manual',
        inputContent: 'authoritative input',
        result: 'authoritative result',
        startedAt: '2026-01-01T00:00:00.000Z',
      }, { source: 'runtime' })

      const { json: exported } = await callExport(backup, 'http://localhost/api/backup/export?sections=scheduledTasks')
      expect(exported.data.scheduledTasks['task-with-runs'].runs).toHaveLength(1)
      expect(exported.data.scheduledTasks['task-with-runs'].runs[0]).toMatchObject({
        id: 'run-json',
        status: 'success',
        result: 'authoritative result',
      })

      await storage.writeStore('scheduled-tasks', {})
      runsRepository.deleteByTask('task-with-runs')
      const { res } = await callImport(backup, storage, {
        backup: exported,
        sections: ['scheduledTasks'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      const restored = await storage.readStore('scheduled-tasks')
      expect(restored['task-with-runs']).toMatchObject({ id: 'task-with-runs', status: 'enabled' })
      const restoredRuns = runsRepository.list({ taskId: 'task-with-runs', page: 1, pageSize: 10 }).runs
      expect(restoredRuns).toHaveLength(1)
      expect(restoredRuns[0]).toMatchObject({ id: 'run-json', status: 'success', result: 'authoritative result' })
    })
  })

  it('pauses imported scheduled tasks whose projects are not registered locally', async () => {
    await withTempBackup(async (backup, storage) => {
      const tasks = {
        global: { id: 'global', status: 'enabled', projectId: null },
        missing: { id: 'missing', status: 'enabled', projectId: 'missing-project', projectName: 'Missing' },
      }
      const { json: inspect } = await callInspectFile(backup, JSON.stringify(makeBackup({ scheduledTasks: tasks })))

      expect(inspect.warnings.some((warning) => warning.includes('will be paused'))).toBe(true)

      const { res } = await callImportWithToken(backup, {
        importToken: inspect.importToken,
        sections: ['scheduledTasks'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      const restored = await storage.readStore('scheduled-tasks')
      expect(restored.global.status).toBe('enabled')
      expect(restored.missing.status).toBe('paused')
      expect(restored.missing.projectId).toBe('missing-project')
    })
  })

  it('rejects backup versions newer than the current format', async () => {
    await withTempBackup(async (backup) => {
      const futureBackup = { ...makeBackup({ settings: { theme: 'dark' } }), version: 99 }
      await expect(callInspectFile(backup, JSON.stringify(futureBackup)))
        .rejects.toThrow('Unsupported backup version: 99')
    })
  })

  it('rejects unknown restore modes', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { keep: 1 })

      const bk = makeBackup({ settings: { new: 2 } })
      await expect(callImport(backup, storage, {
        backup: bk,
        sections: ['settings'],
        mode: 'bogus-mode',
      })).rejects.toThrow('Invalid restore mode: bogus-mode')

      expect(await storage.readStore('settings')).toEqual({ keep: 1 })
    })
  })
})
