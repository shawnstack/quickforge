import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startQuickForge } from '../../server/public-api.mjs'

let dataDir = ''
let blockerPort = 0
let blocker = null

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'quickforge-startup-timeout-test-'))

  blocker = http.createServer((req, res) => {
    res.statusCode = 404
    res.end()
  })
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  blockerPort = blocker.address().port
})

afterAll(async () => {
  if (blocker) await new Promise((resolve) => blocker.close(resolve))
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
})

describe('startup health timeout defaults', () => {
  it('rejects promptly with the exit reason when the spawned server dies before becoming healthy', async () => {
    const startedAt = Date.now()

    await expect(startQuickForge({
      host: '127.0.0.1',
      port: blockerPort,
      dataDir,
      openBrowser: false,
    })).rejects.toThrow(/process exited early \(code/)

    expect(Date.now() - startedAt).toBeLessThan(45_000)
  }, 90_000)
})
