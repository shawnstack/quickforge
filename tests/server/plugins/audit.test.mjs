import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tempDirs = []
let previousDataDir
let testRoot

async function importAudit() {
  return import('../../../server/plugins/audit.mjs')
}

beforeEach(async () => {
  testRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-plugin-audit-'))
  tempDirs.push(testRoot)
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = path.join(testRoot, 'data')
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  vi.resetModules()
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('plugin audit log', () => {
it('keeps newest first and caps the log at 300 entries', { timeout: 60_000 }, async () => {
    const audit = await importAudit()
    for (let index = 0; index < 305; index += 1) {
      await audit.recordPluginAudit({ plugin: 'demo', slot: 'composer.actions', action: `a${index}`, outcome: 'ok' })
    }

    const entries = await audit.listPluginAudit({ limit: 400 })
    expect(entries).toHaveLength(300)
    expect(entries[0].action).toBe('a304')
    expect(entries[299].action).toBe('a5')
  })

  it('filters by plugin and honours the requested limit', async () => {
    const audit = await importAudit()
    await audit.recordPluginAudit({ plugin: 'alpha', action: 'one' })
    await audit.recordPluginAudit({ plugin: 'beta', action: 'two' })
    await audit.recordPluginAudit({ plugin: 'alpha', action: 'three' })

    const alpha = await audit.listPluginAudit({ plugin: 'alpha' })
    expect(alpha.map((entry) => entry.action)).toEqual(['three', 'one'])

    const limited = await audit.listPluginAudit({ limit: 1 })
    expect(limited).toHaveLength(1)
    expect(limited[0].action).toBe('three')

    expect(await audit.listPluginAudit({ limit: Number.NaN })).toHaveLength(3)
  })

  it('normalises the fields it records', async () => {
    const audit = await importAudit()
    await audit.recordPluginAudit({
      plugin: 'demo',
      slot: 'session.header',
      action: 'greet',
      outcome: 'denied',
      reason: 'x'.repeat(400),
      durationMs: 12.6,
    })

    const [entry] = await audit.listPluginAudit()
    expect(entry).toMatchObject({
      plugin: 'demo',
      kind: 'ui',
      slot: 'session.header',
      action: 'greet',
      outcome: 'denied',
      durationMs: 13,
    })
    expect(entry.reason).toHaveLength(300)
    expect(typeof entry.at).toBe('string')
  })

  it('ignores malformed entries without throwing', async () => {
    const audit = await importAudit()
    await expect(audit.recordPluginAudit(null)).resolves.toBeUndefined()
    await expect(audit.recordPluginAudit({})).resolves.toBeUndefined()
    await expect(audit.recordPluginAudit({ plugin: 42 })).resolves.toBeUndefined()

    expect(await audit.listPluginAudit()).toEqual([])
  })

  it('keeps every entry when actions are audited concurrently', async () => {
    const audit = await importAudit()
    const actions = ['a', 'b', 'c', 'd', 'e']
    await Promise.all(actions.map((action) => audit.recordPluginAudit({ plugin: 'demo', action })))

    const entries = await audit.listPluginAudit({ limit: 10 })
    expect(entries.map((entry) => entry.action).sort()).toEqual([...actions].sort())
  })
})
