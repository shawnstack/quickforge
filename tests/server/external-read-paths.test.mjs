import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const testDataDir = vi.hoisted(() => {
  const previous = process.env.QUICKFORGE_DATA_DIR
  if (previous) return { dir: null, previous }
  const base = process.env.TEMP || process.env.TMPDIR || '/tmp'
  const dir = base + '/qf-test-ext-read-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  process.env.QUICKFORGE_DATA_DIR = dir
  return { dir, previous }
})

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MAX_EXTERNAL_READ_FILE_BYTES,
  MAX_SESSION_EXTERNAL_READ_PATHS,
  authorizeSessionExternalReadPaths,
  authorizeSessionExternalReadPathsSync,
  externalReadPathsPrompt,
  extractPastedFilePathsFromMessage,
  isSessionExternalReadPathAuthorized,
  normalizePersistedExternalReadPaths,
} from '../../server/external-read-paths.mjs'
import { toolReadFile } from '../../server/tools/file-search.mjs'
import { setWorkspaceRoot } from '../../server/utils/workspace.mjs'

let workspaceDir
let outsideDir

beforeAll(async () => {
  workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ext-ws-'))
  outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ext-out-'))
  setWorkspaceRoot(workspaceDir)
  await fs.writeFile(path.join(workspaceDir, 'inside.txt'), 'inside workspace\n', 'utf8')
  await fs.writeFile(path.join(outsideDir, 'notes.md'), 'line 1\nline 2\nline 3\n', 'utf8')
  await fs.writeFile(path.join(outsideDir, 'other.md'), 'secret neighbor\n', 'utf8')
  await fs.writeFile(path.join(outsideDir, '.env'), 'API_KEY=super-secret\n', 'utf8')
  await fs.writeFile(path.join(outsideDir, 'id_rsa'), 'PRIVATE KEY\n', 'utf8')
  await fs.writeFile(path.join(outsideDir, 'binary.bin'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]))
  await fs.mkdir(path.join(outsideDir, 'subdir'))
})

afterAll(async () => {
  await fs.rm(workspaceDir, { recursive: true, force: true })
  await fs.rm(outsideDir, { recursive: true, force: true })
  if (!testDataDir.dir) return
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  delete process.env.QUICKFORGE_DATA_DIR
  await fs.rm(testDataDir.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })
})

function createSession(overrides = {}) {
  return {
    sessionId: 'ext-read-session',
    projectContext: { workspaceRoot: workspaceDir, isRemote: false },
    authorizedExternalReadPaths: [],
    ...overrides,
  }
}

function readContextFor(session) {
  return {
    workspaceRoot: workspaceDir,
    project: 'test-project',
    isAuthorizedExternalReadPath: (realPath) => isSessionExternalReadPathAuthorized(session, realPath),
  }
}

describe('external read paths extraction & authorization', () => {
  it('extracts valid quoted and unquoted pasted paths and rejects malformed metadata', () => {
    const fileA = path.join(outsideDir, 'notes.md')
    const quoted = `"${fileA}"`
    const content = `check ${quoted} please`
    const start = content.indexOf(quoted)
    const extracted = extractPastedFilePathsFromMessage({
      role: 'user',
      content,
      details: { pastedFilePaths: [{ start, end: start + quoted.length }] },
    })
    expect(extracted).toEqual([fileA])

    expect(extractPastedFilePathsFromMessage({
      role: 'user',
      content: 'relative/path.txt',
      details: { pastedFilePaths: [{ start: 0, end: 17 }] },
    })).toEqual([])

    expect(extractPastedFilePathsFromMessage({
      role: 'user',
      content,
      details: {
        pastedFilePaths: [
          { start, end: start + quoted.length },
          { start, end: start + quoted.length },
        ],
      },
    })).toEqual([])

    const oversizedRanges = Array.from({ length: MAX_SESSION_EXTERNAL_READ_PATHS + 1 }, (_, i) => ({
      start: i * 4,
      end: i * 4 + 3,
    }))
    expect(extractPastedFilePathsFromMessage({
      role: 'user',
      content: '/a /b '.repeat(MAX_SESSION_EXTERNAL_READ_PATHS + 1),
      details: { pastedFilePaths: oversizedRanges },
    })).toEqual([])
  })

  it('authorizes regular external files for trusted local requests and allows read_file', async () => {
    const session = createSession()
    const notesPath = path.join(outsideDir, 'notes.md')

    const authorized = await authorizeSessionExternalReadPaths(session, [notesPath], {
      requestContext: { isLocalRequest: true },
    })
    expect(authorized).toHaveLength(1)
    expect(externalReadPathsPrompt(authorized)).toContain(JSON.stringify(authorized[0]))

    const result = await toolReadFile({ path: notesPath, offset: 2, limit: 1 }, readContextFor(session))
    expect(result.content).toContain('2: line 2')
    expect(result.details.externalRead).toBe(true)
    expect(result.details.path).toBe(authorized[0])
  })

  it('rejects external path authorization for non-local, shared, or remote SSH sessions', async () => {
    const notesPath = path.join(outsideDir, 'notes.md')

    const remoteClientSession = createSession()
    expect(await authorizeSessionExternalReadPaths(remoteClientSession, [notesPath], {
      requestContext: { isLocalRequest: false },
    })).toEqual([])
    await expect(toolReadFile({ path: notesPath }, readContextFor(remoteClientSession)))
      .rejects.toMatchObject({ statusCode: 403, errorCode: 'WORKSPACE_PATH_OUTSIDE_PROJECT' })

    const sharedSession = createSession()
    expect(await authorizeSessionExternalReadPaths(sharedSession, [notesPath], {
      requestContext: { isLocalRequest: true, source: 'shared' },
    })).toEqual([])
    expect(await authorizeSessionExternalReadPaths(sharedSession, [notesPath], {
      requestContext: { isLocalRequest: true, source: 'lan-share' },
    })).toEqual([])
    expect(await authorizeSessionExternalReadPaths(sharedSession, [notesPath], {
      requestContext: { isLocalRequest: true },
      message: { metadata: { source: 'lan-share' } },
    })).toEqual([])
    const sharedTaggedSession = createSession({ source: 'shared' })
    expect(await authorizeSessionExternalReadPaths(sharedTaggedSession, [notesPath], {
      requestContext: { isLocalRequest: true },
    })).toEqual([])

    const sshSession = createSession({
      projectContext: { workspaceRoot: '/remote/repo', isRemote: true },
    })
    expect(await authorizeSessionExternalReadPaths(sshSession, [notesPath], {
      requestContext: { isLocalRequest: true },
    })).toEqual([])
  })

  it('never leaks file existence for unauthorized external paths and blocks sensitive files and directories', async () => {
    const session = createSession()
    const envPath = path.join(outsideDir, '.env')
    const keyPath = path.join(outsideDir, 'id_rsa')
    const dirPath = path.join(outsideDir, 'subdir')
    const missingPath = path.join(outsideDir, 'does-not-exist.txt')
    const neighborPath = path.join(outsideDir, 'other.md')

    const authorized = await authorizeSessionExternalReadPaths(
      session,
      [envPath, keyPath, dirPath, missingPath],
      { requestContext: { isLocalRequest: true } },
    )
    expect(authorized).toEqual([])

    for (const target of [envPath, keyPath, dirPath, missingPath, neighborPath]) {
      await expect(toolReadFile({ path: target }, readContextFor(session)))
        .rejects.toMatchObject({ statusCode: 403, errorCode: 'WORKSPACE_PATH_OUTSIDE_PROJECT' })
    }
  })

  it('blocks symlink swap attacks after authorization', async () => {
    const session = createSession()
    const linkPath = path.join(outsideDir, 'swap-link.md')
    const notesPath = path.join(outsideDir, 'notes.md')
    const otherPath = path.join(outsideDir, 'other.md')

    await fs.rm(linkPath, { force: true })
    try {
      await fs.symlink(notesPath, linkPath)
    } catch {
      return
    }

    try {
      const authorized = await authorizeSessionExternalReadPaths(session, [linkPath], {
        requestContext: { isLocalRequest: true },
      })
      expect(authorized).toHaveLength(1)

      await fs.rm(linkPath, { force: true })
      await fs.symlink(otherPath, linkPath)

      await expect(toolReadFile({ path: linkPath }, readContextFor(session)))
        .rejects.toMatchObject({ statusCode: 403, errorCode: 'WORKSPACE_PATH_OUTSIDE_PROJECT' })
    } finally {
      await fs.rm(linkPath, { force: true })
    }
  })

  it('returns safe guidance for binary and oversized authorized external files', async () => {
    const session = createSession()
    const binaryPath = path.join(outsideDir, 'binary.bin')
    await authorizeSessionExternalReadPaths(session, [binaryPath], {
      requestContext: { isLocalRequest: true },
    })

    const binaryResult = await toolReadFile({ path: binaryPath }, readContextFor(session))
    expect(binaryResult.content).toContain('Binary file')
    expect(binaryResult.details.binary).toBe(true)
    expect(binaryResult.details.externalRead).toBe(true)

    const notesPath = path.join(outsideDir, 'notes.md')
    await authorizeSessionExternalReadPaths(session, [notesPath], {
      requestContext: { isLocalRequest: true },
    })
    const statSpy = vi.spyOn(fs, 'stat').mockResolvedValueOnce({
      isFile: () => true,
      size: MAX_EXTERNAL_READ_FILE_BYTES + 1024,
    })
    try {
      const largeResult = await toolReadFile({ path: notesPath }, readContextFor(session))
      expect(largeResult.content).toContain('too large for read_file')
      expect(largeResult.details.tooLarge).toBe(true)
    } finally {
      statSpy.mockRestore()
    }
  })

  it('supports synchronous authorization for steer/followUp and normalizes persisted lists safely', () => {
    const session = createSession()
    const notesPath = path.join(outsideDir, 'notes.md')
    const authorized = authorizeSessionExternalReadPathsSync(session, [notesPath], {
      requestContext: { isLocalRequest: true },
    })
    expect(authorized).toHaveLength(1)
    expect(isSessionExternalReadPathAuthorized(session, authorized[0])).toBe(true)

    const many = Array.from({ length: MAX_SESSION_EXTERNAL_READ_PATHS + 5 }, (_, index) => path.join(outsideDir, `f-${index}.txt`))
    const normalized = normalizePersistedExternalReadPaths([
      'relative.txt',
      path.join(outsideDir, '.env'),
      ...many,
    ])
    expect(normalized).toHaveLength(MAX_SESSION_EXTERNAL_READ_PATHS)
    expect(normalized[0]).toBe(path.resolve(many[5]))
    expect(normalized.at(-1)).toBe(path.resolve(many.at(-1)))
  })
})
