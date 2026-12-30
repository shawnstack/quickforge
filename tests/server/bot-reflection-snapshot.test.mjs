import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  captureWorkspaceSnapshot,
  diffWorkspaceSnapshot,
  pruneWorkspaceSnapshots,
  removeWorkspaceSnapshot,
  restoreWorkspaceSnapshot,
  snapshotRunDir,
} from '../../server/bot-reflection-snapshot.mjs'

let tempRoot
let workspace
let refDir
let bot

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.resolve('.reflection-snapshot-test-'))
  workspace = path.join(tempRoot, 'bot')
  refDir = path.join(tempRoot, 'reflections')
  await fs.mkdir(path.join(workspace, '.bot'), { recursive: true })
  await fs.mkdir(path.join(workspace, 'scripts'), { recursive: true })
  bot = { id: 'bot-1', workspacePath: workspace }
})

afterEach(async () => {
  await fs.rm(tempRoot, { recursive: true, force: true })
})

describe('bot-reflection-snapshot', () => {
  it('captures workspace files excluding sensitive/ignored paths, computes real diffs, and restores all edits cleanly', async () => {
    await fs.writeFile(path.join(workspace, 'MEMORY.md'), '# 记忆\n- 条目 A\n- 条目 A\n')
    await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), 'old heartbeat\n')
    await fs.writeFile(path.join(workspace, 'scripts', 'dup.py'), 'print(1)\n')
    await fs.writeFile(path.join(workspace, '.env'), 'SECRET=should-never-copy\n')
    await fs.mkdir(path.join(workspace, 'node_modules', 'pkg'), { recursive: true })
    await fs.writeFile(path.join(workspace, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')

    const runId = '1700000000000-00000000-0000-0000-0000-000000000001'
    const snap = await captureWorkspaceSnapshot(bot, refDir, runId)

    expect(snap.files.has('MEMORY.md')).toBe(true)
    expect(snap.files.has('.bot/heartbeat.md')).toBe(true)
    expect(snap.files.has('scripts/dup.py')).toBe(true)
    expect(snap.files.has('.env')).toBe(false)
    expect(snap.files.has('node_modules/pkg/index.js')).toBe(false)

    // Simulate reflection subagent edits: modify MEMORY.md & heartbeat.md, delete dup.py, create archive file
    await fs.writeFile(path.join(workspace, 'MEMORY.md'), '# 记忆\n- 条目 A\n')
    await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), 'improved heartbeat\nline 2\n')
    await fs.unlink(path.join(workspace, 'scripts', 'dup.py'))
    await fs.mkdir(path.join(workspace, '.bot', 'worklog-archive'), { recursive: true })
    await fs.writeFile(path.join(workspace, '.bot', 'worklog-archive', '2026-12.md'), 'archived log\n')

    const { changes, memoryChange } = await diffWorkspaceSnapshot(bot, snap)
    expect(changes.map((item) => [item.path, item.action])).toEqual([
      ['.bot/heartbeat.md', 'modified'],
      ['.bot/worklog-archive/2026-12.md', 'created'],
      ['MEMORY.md', 'modified'],
      ['scripts/dup.py', 'deleted'],
    ])
    expect(memoryChange).toMatchObject({
      action: 'modified',
      before: '# 记忆\n- 条目 A\n- 条目 A\n',
      after: '# 记忆\n- 条目 A\n',
    })

    const restored = await restoreWorkspaceSnapshot(bot, refDir, runId, changes, { force: false })
    expect(restored.restoredCount).toBe(4)
    expect(await fs.readFile(path.join(workspace, 'MEMORY.md'), 'utf8')).toBe('# 记忆\n- 条目 A\n- 条目 A\n')
    expect(await fs.readFile(path.join(workspace, '.bot', 'heartbeat.md'), 'utf8')).toBe('old heartbeat\n')
    expect(await fs.readFile(path.join(workspace, 'scripts', 'dup.py'), 'utf8')).toBe('print(1)\n')
    await expect(fs.access(path.join(workspace, '.bot', 'worklog-archive', '2026-12.md'))).rejects.toThrow()
    expect(await fs.readFile(path.join(workspace, '.env'), 'utf8')).toBe('SECRET=should-never-copy\n')
  })

  it('refuses manual restore on conflict when a user edited a changed file afterwards, but allows forced rollback', async () => {
    await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), 'v1\n')
    const runId = '1700000000000-00000000-0000-0000-0000-000000000002'
    const snap = await captureWorkspaceSnapshot(bot, refDir, runId)

    await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), 'v2-from-reflection\n')
    const { changes } = await diffWorkspaceSnapshot(bot, snap)

    // User edits afterwards
    await fs.writeFile(path.join(workspace, '.bot', 'heartbeat.md'), 'v3-from-user\n')
    await expect(restoreWorkspaceSnapshot(bot, refDir, runId, changes, { force: false }))
      .rejects.toMatchObject({ statusCode: 409, errorCode: 'BOT_MEMORY_CONFLICT' })
    expect(await fs.readFile(path.join(workspace, '.bot', 'heartbeat.md'), 'utf8')).toBe('v3-from-user\n')

    // Forced rollback (used during interruption/failure recovery) restores pre-run version
    await restoreWorkspaceSnapshot(bot, refDir, runId, changes, { force: true })
    expect(await fs.readFile(path.join(workspace, '.bot', 'heartbeat.md'), 'utf8')).toBe('v1\n')
  })

  it('prunes old snapshots beyond maxSnapshots and removes empty snapshots', async () => {
    await fs.writeFile(path.join(workspace, 'MEMORY.md'), 'base\n')
    const ids = []
    for (let i = 1; i <= 4; i += 1) {
      const id = `170000000000${i}-00000000-0000-0000-0000-00000000000${i}`
      ids.push(id)
      await captureWorkspaceSnapshot(bot, refDir, id)
    }
    const { removed } = await pruneWorkspaceSnapshots(refDir, { maxSnapshots: 2 })
    expect(removed).toBe(2)
    await expect(fs.access(snapshotRunDir(refDir, ids[0]))).rejects.toThrow()
    await expect(fs.access(snapshotRunDir(refDir, ids[3]))).resolves.toBeUndefined()

    await removeWorkspaceSnapshot(refDir, ids[3])
    await expect(fs.access(snapshotRunDir(refDir, ids[3]))).rejects.toThrow()
  })
})
