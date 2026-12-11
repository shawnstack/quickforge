import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-tools-memory-gate-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
})

function request(body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = {}
  return req
}

function response() {
  return {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body = '') { this.body = body },
  }
}

describe('tools route working memory gate', () => {
  it('rejects direct note-tool calls while working memory is disabled', async () => {
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')
    const { saveWorkingMemorySettings } = await import('../../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: false })

    for (const toolName of ['list_memory_notes', 'read_memory_note', 'write_memory_note', 'move_memory_note']) {
      await expect(handleToolApi(
        request(),
        response(),
        new URL(`http://quickforge.local/api/tools/${toolName}`),
      )).rejects.toMatchObject({
        message: `Working memory is disabled: ${toolName} is unavailable`,
        statusCode: 403,
      })
    }
  })

  it('still serves read-only note tools when working memory is enabled', async () => {
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')
    const { saveWorkingMemorySettings } = await import('../../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: true })

    const res = response()
    await handleToolApi(request({ scope: 'working' }), res, new URL('http://quickforge.local/api/tools/list_memory_notes'))

    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).details).toMatchObject({ scope: 'working', count: 0, notes: [] })
  })

  it('serves experience read tools when working memory is disabled but experiences exist, while keeping working scope blocked', async () => {
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')
    const { saveWorkingMemorySettings } = await import('../../../server/working-memory.mjs')
    const { writeExperience } = await import('../../../server/experiences.mjs')
    await saveWorkingMemorySettings({ enabled: false })
    await writeExperience({}, '发布前检查', '# 发布前检查\n\n- 怎么做：跑测试\n')

    const expRes = response()
    await handleToolApi(request({ scope: 'experience' }), expRes, new URL('http://quickforge.local/api/tools/list_memory_notes'))
    expect(expRes.status).toBe(200)
    expect(JSON.parse(expRes.body).details.count).toBe(1)

    await expect(handleToolApi(
      request({ scope: 'working' }),
      response(),
      new URL('http://quickforge.local/api/tools/list_memory_notes'),
    )).rejects.toMatchObject({ statusCode: 403 })
  })

  it('requires full-access permission to call write_memory_note directly over HTTP', async () => {
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')
    const { saveWorkingMemorySettings } = await import('../../../server/working-memory.mjs')
    await saveWorkingMemorySettings({ enabled: true })

    await expect(handleToolApi(
      request({ scope: 'working', name: '直接写', content: '# 直接写\n\n内容' }),
      response(),
      new URL('http://quickforge.local/api/tools/write_memory_note'),
    )).rejects.toMatchObject({ statusCode: 403 })
  })

  it('exposes memory note definitions from GET /api/tools according to working memory and experience availability', async () => {
    const { handleGetTools } = await import('../../../server/routes/tools.mjs')
    const { saveWorkingMemorySettings } = await import('../../../server/working-memory.mjs')
    const { writeExperience } = await import('../../../server/experiences.mjs')

    await saveWorkingMemorySettings({ enabled: false })
    const emptyRes = response()
    await handleGetTools({}, emptyRes)
    const emptyNames = JSON.parse(emptyRes.body).tools.map((tool) => tool.name)
    expect(emptyNames).not.toContain('list_memory_notes')

    await writeExperience({}, 'HTTP目录可见经验', '# HTTP目录可见经验\n\n- 怎么做：列出\n')
    const expOnlyRes = response()
    await handleGetTools({}, expOnlyRes)
    const expOnlyNames = JSON.parse(expOnlyRes.body).tools.map((tool) => tool.name)
    expect(expOnlyNames).toContain('list_memory_notes')
    expect(expOnlyNames).toContain('read_memory_note')
    expect(expOnlyNames).not.toContain('write_memory_note')

    await saveWorkingMemorySettings({ enabled: true })
    const fullRes = response()
    await handleGetTools({}, fullRes)
    const fullNames = JSON.parse(fullRes.body).tools.map((tool) => tool.name)
    expect(fullNames).toContain('write_memory_note')
    expect(fullNames).toContain('move_memory_note')
  })
})
