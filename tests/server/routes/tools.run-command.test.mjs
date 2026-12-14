import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-tools-run-cmd-'))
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
  const res = new EventEmitter()
  res.status = 0
  res.body = ''
  res.writableEnded = false
  res.writeHead = (status) => { res.status = status }
  res.end = (body = '') => {
    res.body = body
    res.writableEnded = true
  }
  return res
}

describe('direct tools route run_command guardrails', () => {
  it('rejects run_in_background on direct /api/tools/run_command even in full-access mode', async () => {
    const { writeStore } = await import('../../../server/storage.mjs')
    const { setWorkspaceRoot } = await import('../../../server/utils/workspace.mjs')
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')

    await writeStore('settings', { 'agent-access-mode': 'full-access' })
    setWorkspaceRoot(tmpDir)

    await expect(handleToolApi(
      request({ command: 'node -v', run_in_background: true }),
      response(),
      new URL('http://quickforge.local/api/tools/run_command'),
    )).rejects.toMatchObject({
      statusCode: 400,
      message: 'run_command with run_in_background is not supported on the direct tool endpoint.',
    })
  })

  it('aborts a direct run_command when the HTTP response closes prematurely', async () => {
    const { writeStore } = await import('../../../server/storage.mjs')
    const { setWorkspaceRoot } = await import('../../../server/utils/workspace.mjs')
    const { handleToolApi } = await import('../../../server/routes/tools.mjs')

    await writeStore('settings', { 'agent-access-mode': 'full-access' })
    setWorkspaceRoot(tmpDir)

    const req = request({ command: 'node -e "setInterval(() => {}, 1000)"', timeoutMs: 30_000 })
    const res = response()
    const pending = handleToolApi(req, res, new URL('http://quickforge.local/api/tools/run_command'))

    setTimeout(() => {
      res.emit('close')
    }, 150)

    await pending
    expect(res.status).toBe(200)
    const payload = JSON.parse(res.body)
    expect(payload.details.aborted).toBe(true)
  }, 15_000)
})
