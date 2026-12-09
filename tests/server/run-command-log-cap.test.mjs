import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prevDataDir = process.env.QUICKFORGE_DATA_DIR
const prevHome = process.env.HOME
const prevUserProfile = process.env.USERPROFILE

function makeMemoryStream() {
  const chunks = []
  return {
    chunks,
    write(chunk) {
      chunks.push(String(chunk))
    },
    end(afterEnd) {
      setTimeout(() => afterEnd?.(), 0)
    },
  }
}

describe('createBoundedCommandLog', () => {
  let tempDataDir
  beforeEach(async () => {
    vi.resetModules()
    tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-logcap-'))
    process.env.QUICKFORGE_DATA_DIR = tempDataDir
    process.env.HOME = process.env.QUICKFORGE_DATA_DIR
    process.env.USERPROFILE = process.env.QUICKFORGE_DATA_DIR
  })

  afterEach(async () => {
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (prevDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = prevDataDir
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUserProfile
    vi.resetModules()
    await fs.rm(tempDataDir, { recursive: true, force: true }).catch(() => {})
  })

  it('passes through writes while inside the budget', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 100)

    log.write('a'.repeat(60))
    log.write('b'.repeat(40))

    expect(log.truncated).toBe(false)
    expect(stream.chunks).toEqual(['a'.repeat(60), 'b'.repeat(40)])

    await new Promise((resolve) => log.close(resolve))
    expect(stream.chunks).toHaveLength(2)
  })

  it('accepts a write that exactly fills the budget', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 50)

    log.write('x'.repeat(50))
    expect(log.truncated).toBe(false)

    await new Promise((resolve) => log.close(resolve))
    expect(stream.chunks).toEqual(['x'.repeat(50)])
  })

  it('discards the overflowing chunk and everything after it', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 10)

    log.write('12345')
    log.write('6789012345678')
    log.write('more')

    expect(stream.chunks).toEqual(['12345'])
    expect(log.truncated).toBe(true)
  })

  it('counts the budget in UTF-8 bytes, not JS characters', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 150)

    log.write('中'.repeat(50))
    expect(log.truncated).toBe(false)
    expect(stream.chunks).toEqual(['中'.repeat(50)])

    log.write('一')
    log.write('再写')

    expect(log.truncated).toBe(true)
    expect(stream.chunks).toEqual(['中'.repeat(50)])
  })

  it('writes a truncation marker on close and only then ends the stream', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 5)

    log.write('abcdefgh')
    const closed = new Promise((resolve) => log.close(resolve))

    expect(stream.chunks.join('')).toContain('Log truncated')
    expect(stream.chunks.join('')).toContain('5 bytes')
    await closed
  })

  it('ends without a marker when nothing was dropped', async () => {
    const { createBoundedCommandLog } = await import('../../server/tools/run-command.mjs')
    const stream = makeMemoryStream()
    const log = createBoundedCommandLog(stream, 100)

    log.write('fine')
    await new Promise((resolve) => log.close(resolve))

    expect(stream.chunks.join('')).not.toContain('Log truncated')
  })

  it('is wired into a real command: a small run still logs fully', async () => {
    const { toolRunCommand } = await import('../../server/tools/run-command.mjs')
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-logcap-run-'))

    const result = await toolRunCommand(
      { command: 'node -e "process.stdout.write(\'log-cap-probe\')"', description: 'log cap probe' },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-log-cap-probe' },
    )

    expect(result.details.outputFile).toMatch(/commands[\\/].+\.log$/)
    const text = await fs.readFile(result.details.outputFile, 'utf8')
    expect(text).toContain('log-cap-probe')
    expect(text).toContain('Command finished.')
    expect(text).not.toContain('Log truncated')
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {})
    await fs.rm(result.details.outputFile, { force: true }).catch(() => {})
  })

  it('is wired into a real command: a huge output stops at the cap with a marker', async () => {
    const { toolRunCommand } = await import('../../server/tools/run-command.mjs')
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-logcap-big-'))
    const script = "process.stdout.write('x'.repeat(65536).repeat(300))"

    const result = await toolRunCommand(
      { command: `node -e ${JSON.stringify(script)}`, description: 'log cap flood' },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-log-cap-flood' },
    )

    const text = await fs.readFile(result.details.outputFile, 'utf8')
    expect(result.details.stdout).toContain('x')
    expect(text).toContain('Log truncated: output capped at 8388608 bytes')
    expect(text.length).toBeLessThan(9 * 1024 * 1024)
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {})
    await fs.rm(result.details.outputFile, { force: true }).catch(() => {})
  }, 30_000)

  it('is wired into a real command: the footer survives truncation and lands at the end', async () => {
    const { toolRunCommand } = await import('../../server/tools/run-command.mjs')
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-logcap-footer-'))
    const script = "process.stdout.write('x'.repeat(65536).repeat(150))"

    const result = await toolRunCommand(
      { command: `node -e ${JSON.stringify(script)}`, description: 'log cap footer probe' },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-log-cap-footer' },
    )

    const text = await fs.readFile(result.details.outputFile, 'utf8')
    const markerAt = text.indexOf('Log truncated: output capped at 8388608 bytes')
    expect(markerAt).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('Exit code:', markerAt)).toBeGreaterThan(markerAt)
    expect(text.trimEnd().endsWith('Command finished.')).toBe(true)
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {})
    await fs.rm(result.details.outputFile, { force: true }).catch(() => {})
  }, 30_000)
})

describe('cleanOldCommandLogs', () => {
  let tempDataDir
  beforeEach(async () => {
    vi.resetModules()
    tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-logprune-'))
    process.env.QUICKFORGE_DATA_DIR = tempDataDir
    process.env.HOME = process.env.QUICKFORGE_DATA_DIR
    process.env.USERPROFILE = process.env.QUICKFORGE_DATA_DIR
  })

  afterEach(async () => {
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (prevDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = prevDataDir
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUserProfile
    vi.resetModules()
    await fs.rm(tempDataDir, { recursive: true, force: true }).catch(() => {})
  })

  const DAY = 24 * 60 * 60 * 1000

  async function seedLog(name, ageDays, size = 16) {
    const dir = path.join(process.env.QUICKFORGE_DATA_DIR, 'logs', 'commands')
    await fs.mkdir(dir, { recursive: true })
    const file = path.join(dir, name)
    await fs.writeFile(file, 'z'.repeat(size))
    const at = new Date(Date.now() - ageDays * DAY)
    await fs.utimes(file, at, at)
    return file
  }

  it('removes command logs older than the retention window and keeps fresh ones', async () => {
    const { cleanOldCommandLogs } = await import('../../server/storage.mjs')
    const stale = await seedLog('stale.log', 15)
    const fresh = await seedLog('fresh.log', 2)

    await cleanOldCommandLogs()

    await expect(fs.stat(stale)).rejects.toThrow()
    await expect(fs.stat(fresh)).resolves.toBeTruthy()
  })

  it('tolerates a missing commands directory', async () => {
    const { cleanOldCommandLogs } = await import('../../server/storage.mjs')
    await expect(cleanOldCommandLogs()).resolves.toBeUndefined()
  })

  it('never touches the server log files next to the commands directory', async () => {
    const { cleanOldCommandLogs } = await import('../../server/storage.mjs')
    const serverLog = path.join(process.env.QUICKFORGE_DATA_DIR, 'logs', 'server-2026-01-01.log')
    await fs.mkdir(path.dirname(serverLog), { recursive: true })
    await fs.writeFile(serverLog, 'server log')
    const at = new Date(Date.now() - 30 * DAY)
    await fs.utimes(serverLog, at, at)
    await seedLog('stale-command.log', 20)

    await cleanOldCommandLogs()

    await expect(fs.stat(serverLog)).resolves.toBeTruthy()
  })
})
