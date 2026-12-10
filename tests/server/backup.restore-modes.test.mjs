import { describe, expect, it } from 'vitest'
import {
  callImport,
  makeBackup,
  withTempBackup,
} from './helpers/backup-test-helpers.mjs'

describe('backup import — restore modes', () => {
  it('replace mode overwrites local settings entirely', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { theme: 'dark', lang: 'en', legacy: true })

      const bk = makeBackup({ settings: { theme: 'light', fontSize: 14 } })
      const { res, json } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      expect(json.ok).toBe(true)

      const result = await storage.readStore('settings')
      expect(result).toEqual({ theme: 'light', fontSize: 14 })
      expect(result.legacy).toBeUndefined()
    })
  })

  it('merge mode preserves local-only keys and backup wins on conflict', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { theme: 'dark', lang: 'en', legacy: true })

      const bk = makeBackup({ settings: { theme: 'light', fontSize: 14 } })
      const { res, json } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings'],
        mode: 'merge',
      })

      expect(res._status).toBe(200)
      expect(json.ok).toBe(true)

      const result = await storage.readStore('settings')
      expect(result).toEqual({ theme: 'light', lang: 'en', legacy: true, fontSize: 14 })
    })
  })

  it('defaults to replace when mode is omitted', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { keep: 1 })

      const bk = makeBackup({ settings: { new: 2 } })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings'],
      })

      expect(res._status).toBe(200)
      const result = await storage.readStore('settings')
      expect(result).toEqual({ new: 2 })
      expect(result.keep).toBeUndefined()
    })
  })

  it('copies session stateVersion into generated or incomplete backup metadata', async () => {
    await withTempBackup(async (backup, storage) => {
      const bk = makeBackup({
        sessions: {
          generated: { id: 'generated', title: 'Generated', stateVersion: 7, messages: [] },
          incomplete: { id: 'incomplete', title: 'Incomplete', stateVersion: 9, messages: [] },
        },
        sessionsMetadata: {
          incomplete: { id: 'incomplete', title: 'Existing metadata' },
        },
      })
      const { res } = await callImport(backup, storage, { backup: bk, sections: ['conversations'], mode: 'replace' })

      expect(res._status).toBe(200)
      const metadata = await storage.readStore('sessions-metadata')
      expect(metadata.generated.stateVersion).toBe(7)
      expect(metadata.incomplete.stateVersion).toBe(9)
      expect(metadata.incomplete.title).toBe('Existing metadata')
    })
  })

  it('merge mode works across multiple sections simultaneously', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('settings', { a: 'local' })
      await storage.writeStore('custom-providers', { existing: { id: 'existing', baseUrl: 'http://old' } })

      const bk = makeBackup({
        settings: { b: 'backup' },
        customProviders: { incoming: { id: 'incoming', baseUrl: 'http://new' } },
      })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings', 'customProviders'],
        mode: 'merge',
      })

      expect(res._status).toBe(200)
      expect(await storage.readStore('settings')).toEqual({ a: 'local', b: 'backup' })
      expect(await storage.readStore('custom-providers')).toEqual({
        existing: { id: 'existing', baseUrl: 'http://old' },
        incoming: { id: 'incoming', baseUrl: 'http://new' },
      })
    })
  })

  it('replace mode overwrites provider keys entirely', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('provider-keys', { openai: 'sk-old', anthropic: 'sk-ant-old' })

      const bk = makeBackup({ providerKeys: { openai: 'sk-new' } }, { includeSecrets: true })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['providerKeys'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      const result = await storage.readStore('provider-keys')
      expect(result).toEqual({ openai: 'sk-new' })
      expect(result.anthropic).toBeUndefined()
    })
  })

  it('merge mode preserves local-only provider keys', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('provider-keys', { openai: 'sk-old', local: 'sk-local' })

      const bk = makeBackup({ providerKeys: { openai: 'sk-new' } }, { includeSecrets: true })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['providerKeys'],
        mode: 'merge',
      })

      expect(res._status).toBe(200)
      const result = await storage.readStore('provider-keys')
      expect(result).toEqual({ openai: 'sk-new', local: 'sk-local' })
    })
  })
})

describe('backup import — mcp section', () => {
  it('replace mode overwrites local MCP servers entirely', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('mcp', { mcpServers: [{ name: 'old', type: 'stdio' }] })

      const bk = makeBackup({ mcp: { mcpServers: [{ name: 'new', type: 'stdio' }] } })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['mcp'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      const result = await storage.readStore('mcp')
      expect(result.mcpServers).toEqual([{ name: 'new', type: 'stdio' }])
    })
  })

  it('merge mode replaces the mcpServers array as a whole (backup wins)', async () => {
    await withTempBackup(async (backup, storage) => {
      await storage.writeStore('mcp', { mcpServers: [{ name: 'local' }, { name: 'shared' }] })

      const bk = makeBackup({ mcp: { mcpServers: [{ name: 'backup' }, { name: 'shared' }] } })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['mcp'],
        mode: 'merge',
      })

      expect(res._status).toBe(200)
      const result = await storage.readStore('mcp')
      expect(result.mcpServers).toEqual([{ name: 'backup' }, { name: 'shared' }])
    })
  })

  it('lifts legacy settings.mcpServers into the mcp section on import', async () => {
    await withTempBackup(async (backup, storage) => {
      const bk = makeBackup({
        settings: { theme: 'dark', mcpServers: [{ name: 'legacy-mcp', type: 'stdio' }] },
      })
      const { res } = await callImport(backup, storage, {
        backup: bk,
        sections: ['settings', 'mcp'],
        mode: 'replace',
      })

      expect(res._status).toBe(200)
      const settings = await storage.readStore('settings')
      expect(settings.mcpServers).toBeUndefined()
      expect(settings.theme).toBe('dark')
      const mcp = await storage.readStore('mcp')
      expect(mcp.mcpServers[0].name).toBe('legacy-mcp')
    })
  })
})
