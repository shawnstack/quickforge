import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../server/sqlite/database.mjs'
import { createExperienceUsageRepository } from '../../server/sqlite/experience-usage-repository.mjs'

/**
 * 经验库的使用计数。
 *
 * 这里钉的是三条容易被「优化」掉的约束：计数在 SQL 里自增（读旧值再写回会丢
 * 一次并发读）、最后读取时间只前进不后退（晚到的旧时间戳不许盖掉新的）、
 * 记账是聚合而不是逐次追加。
 */

let directory
let repository

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-experience-usage-'))
  await initializeSqliteStorage({ databasePath: path.join(directory, 'test.sqlite3') })
  repository = createExperienceUsageRepository()
})

afterEach(async () => {
  await closeSqliteStorage()
  await rm(directory, { recursive: true, force: true })
})

describe('experience usage repository', () => {
  it('counts the first read and stamps it', () => {
    repository.recordRead('构建失败先清 dist', 1_000)

    expect([...repository.listUsage()]).toEqual([
      ['构建失败先清 dist', { readCount: 1, lastReadAt: 1_000 }],
    ])
  })

  it('accumulates every read instead of overwriting the count', () => {
    // 换回「读出来 +1 再写回去」的实现时，这条会在并发或连续调用下少算。
    repository.recordRead('构建失败先清 dist', 1_000)
    repository.recordRead('构建失败先清 dist', 2_000)
    repository.recordRead('构建失败先清 dist', 3_000)

    expect(repository.listUsage().get('构建失败先清 dist')).toEqual({ readCount: 3, lastReadAt: 3_000 })
  })

  it('keeps the newer timestamp when an older read lands late', () => {
    // 两个会话的读取先后结束，时间戳不保证单调；旧的那个不许把新的盖回去。
    repository.recordRead('构建失败先清 dist', 5_000)
    repository.recordRead('构建失败先清 dist', 1_000)

    expect(repository.listUsage().get('构建失败先清 dist')).toEqual({ readCount: 2, lastReadAt: 5_000 })
  })

  it('keeps entries independent and ignores empty names', () => {
    repository.recordRead('构建失败先清 dist', 1_000)
    repository.recordRead('目录列表盖回来', 2_000)
    expect(repository.recordRead('', 3_000)).toBeNull()
    expect(repository.recordRead('   ', 3_000)).toBeNull()

    const usage = repository.listUsage()
    expect(usage.get('构建失败先清 dist')).toEqual({ readCount: 1, lastReadAt: 1_000 })
    expect(usage.get('目录列表盖回来')).toEqual({ readCount: 1, lastReadAt: 2_000 })
    expect(usage.size).toBe(2)
  })

  it('returns an empty map before anything was read', () => {
    expect(repository.listUsage().size).toBe(0)
  })
})
