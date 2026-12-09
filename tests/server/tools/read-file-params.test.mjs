import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const testDataDir = vi.hoisted(() => {
  const previous = process.env.QUICKFORGE_DATA_DIR
  if (previous) return { dir: null, previous }
  const base = process.env.TEMP || process.env.TMPDIR || '/tmp'
  const dir = base + '/qf-test-read-file-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  process.env.QUICKFORGE_DATA_DIR = dir
  return { dir, previous }
})

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { toolReadFile } from '../../../server/tools/file-search.mjs'
import { setWorkspaceRoot } from '../../../server/utils/workspace.mjs'

let tmpDir
let context

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-read-file-'))
  setWorkspaceRoot(tmpDir)
  context = { workspaceRoot: tmpDir, project: 'test-project' }
  const lines = Array.from({ length: 300 }, (_, index) => `line ${index + 1}`)
  await fs.writeFile(path.join(tmpDir, 'lines.txt'), lines.join('\n') + '\n', 'utf8')
})

afterAll(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true })
  if (!testDataDir.dir) return
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  delete process.env.QUICKFORGE_DATA_DIR
  await fs.rm(testDataDir.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })
})

describe('read_file 数值参数归一化', () => {
  it('offset 不是数字时退回第一行，行号前缀不是 NaN', async () => {
    const result = await toolReadFile({ path: 'lines.txt', offset: 'abc' }, context)

    expect(result.details.offset).toBe(1)
    expect(result.details.limit).toBe(200)
    expect(result.content).not.toContain('NaN')
    expect(result.content.split('\n')[0]).toBe('1: line 1')
  })

  it('limit 不是数字时退回默认 200 行，而不是返回空页', async () => {
    const result = await toolReadFile({ path: 'lines.txt', limit: 'abc' }, context)

    expect(result.details.limit).toBe(200)
    expect(result.details.offset).toBe(1)
    expect(result.content).toContain('200: line 200')
    expect(result.content).not.toContain('201: line 201')
  })

  it('小数 offset 向下取整，行号与本行内容对齐', async () => {
    const result = await toolReadFile({ path: 'lines.txt', offset: 2.7, limit: 2 }, context)

    expect(result.details.offset).toBe(2)
    expect(result.content.split('\n')[0]).toBe('2: line 2')
  })

  it('limit 超过 2000 时夹到 2000，offset 负数夹到 1', async () => {
    const result = await toolReadFile({ path: 'lines.txt', offset: -5, limit: 999999 }, context)

    expect(result.details.offset).toBe(1)
    expect(result.details.limit).toBe(2000)
  })
})
