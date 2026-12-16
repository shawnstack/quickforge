import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertDirectory,
  assertSafeWorkspacePath,
  isInside,
  resolveWorkspacePath,
} from '../../../server/utils/workspace.mjs'
import { loadProjectSkills, readSkillResource } from '../../../server/skills.mjs'
import {
  openPathInFileManager,
  openPathInIDEA,
  openPathInVSCode,
} from '../../../server/utils/platform.mjs'
import { toolGrepFiles } from '../../../server/tools/file-search.mjs'

const tempDirs = []

async function makeTempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function createSymlinkOrJunction(target, linkPath, preferDir = false) {
  if (process.platform === 'win32') {
    if (!preferDir) {
      try {
        await fs.symlink(target, linkPath, 'file')
        return
      } catch (error) {
        if (error?.code !== 'EPERM') throw error
      }
    }
    await fs.symlink(target, linkPath, 'junction')
    return
  }
  await fs.symlink(target, linkPath, preferDir ? 'dir' : 'file')
}

function createFakeLaunch(calls) {
  return (command, args, options) => {
    calls.push({ command, args, options })
    const child = new EventEmitter()
    child.unref = () => {}
    queueMicrotask(() => child.emit('spawn'))
    return child
  }
}

afterEach(async () => {
  vi.doUnmock('../../../server/project-config.mjs')
  vi.doUnmock('../../../server/utils/platform.mjs')
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop(), { recursive: true, force: true }).catch(() => {})
  }
})

describe('workspace dangling symlink write protection', () => {
  it('rejects writing through a dangling symlink pointing outside the workspace with 403', async () => {
    const base = await makeTempDir('qf-sec-ws-')
    const workspaceRoot = path.join(base, 'workspace')
    const outsideDir = path.join(base, 'outside')
    await fs.mkdir(workspaceRoot, { recursive: true })
    await fs.mkdir(outsideDir, { recursive: true })

    const danglingLink = path.join(workspaceRoot, 'escape.txt')
    await createSymlinkOrJunction(path.join(outsideDir, 'pwned.txt'), danglingLink)

    await expect(
      assertSafeWorkspacePath(danglingLink, { workspaceRoot }, { forWrite: true }),
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'WORKSPACE_PATH_ESCAPE' })
  })

  it('rejects writing beneath a dangling directory symlink with 403', async () => {
    const base = await makeTempDir('qf-sec-ws-dir-')
    const workspaceRoot = path.join(base, 'workspace')
    const outsideDir = path.join(base, 'outside')
    await fs.mkdir(workspaceRoot, { recursive: true })

    const danglingDir = path.join(workspaceRoot, 'dangling-dir')
    await createSymlinkOrJunction(path.join(outsideDir, 'missing'), danglingDir, true)

    await expect(
      assertSafeWorkspacePath(path.join(danglingDir, 'pwned.txt'), { workspaceRoot }, { forWrite: true }),
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'WORKSPACE_PATH_ESCAPE' })
  })
})

describe('skill resource symlink isolation and directory discovery resilience', () => {
  it('rejects reading a skill resource that resolves outside the skill root via symlink', async () => {
    const base = await makeTempDir('qf-sec-skill-')
    const skillRoot = path.join(base, 'skill')
    const outsideDir = path.join(base, 'outside')
    await fs.mkdir(path.join(skillRoot, 'references'), { recursive: true })
    await fs.mkdir(outsideDir, { recursive: true })
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET_DATA\n', 'utf8')

    await createSymlinkOrJunction(outsideDir, path.join(skillRoot, 'references', 'escape'), true)

    await expect(
      readSkillResource({ name: 'test-skill', rootDir: skillRoot }, 'references/escape/secret.txt'),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('does not throw ENOTDIR when a skill search directory path is a regular file', async () => {
    const projectDir = await makeTempDir('qf-sec-skill-file-')
    await fs.mkdir(path.join(projectDir, '.claude'), { recursive: true })
    await fs.writeFile(path.join(projectDir, '.claude', 'skills'), 'not a directory', 'utf8')

    const skills = await loadProjectSkills(projectDir)
    expect(Array.isArray(skills)).toBe(true)
  })
})

describe('Windows external editor launcher injection hardening', () => {
  it('does not pass metacharacter paths into cmd.exe /c start for VS Code or IDEA fallback', async () => {
    const base = await makeTempDir('qf-sec-editor-')
    const trickyFile = path.join(base, 'a&calc.txt')
    await fs.writeFile(trickyFile, 'safe content\n', 'utf8')

    const vscodeCalls = []
    await openPathInVSCode(trickyFile, {
      platform: 'win32',
      launch: createFakeLaunch(vscodeCalls),
      env: { SystemRoot: 'C:\\Windows', PATH: '' },
    })

    expect(vscodeCalls).toHaveLength(1)
    expect(path.win32.basename(vscodeCalls[0].command).toLowerCase()).not.toBe('cmd.exe')
    expect(vscodeCalls[0].args.join(' ')).not.toContain('a&calc.txt')
    expect(vscodeCalls[0].options.shell).toBe(false)
    expect(vscodeCalls[0].options.env.QUICKFORGE_OPEN_TARGET).toBe(path.resolve(trickyFile))

    const ideaCalls = []
    await openPathInIDEA(trickyFile, {
      platform: 'win32',
      launch: createFakeLaunch(ideaCalls),
      env: { SystemRoot: 'C:\\Windows', PATH: '' },
    })

    expect(ideaCalls).toHaveLength(1)
    expect(path.win32.basename(ideaCalls[0].command).toLowerCase()).not.toBe('cmd.exe')
    expect(ideaCalls[0].args.join(' ')).not.toContain('a&calc.txt')
    expect(ideaCalls[0].options.shell).toBe(false)
    expect(ideaCalls[0].options.env.QUICKFORGE_OPEN_TARGET).toBe(path.resolve(trickyFile))
  })

  it('spawns direct .exe resolved from PATH without shell for VS Code on Windows', async () => {
    const base = await makeTempDir('qf-sec-path-exe-')
    const binDir = path.join(base, 'bin')
    await fs.mkdir(binDir, { recursive: true })
    const fakeCodeExe = path.join(binDir, 'code.exe')
    await fs.writeFile(fakeCodeExe, '', 'utf8')
    const trickyFile = path.join(base, 'a&calc.txt')
    await fs.writeFile(trickyFile, 'safe content\n', 'utf8')

    const calls = []
    await openPathInVSCode(trickyFile, {
      platform: 'win32',
      launch: createFakeLaunch(calls),
      env: { SystemRoot: 'C:\\Windows', PATH: binDir },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].command.toLowerCase()).toBe(fakeCodeExe.toLowerCase())
    expect(calls[0].args).toEqual(['--reuse-window', path.resolve(trickyFile)])
    expect(calls[0].options.shell).toBe(false)
  })
})

describe('project open-path symlink escape protection', () => {
  it('rejects opening a symlink inside the project that points outside with 403', async () => {
    const base = await makeTempDir('qf-sec-open-path-')
    const projectDir = path.join(base, 'project')
    const outsideDir = path.join(base, 'outside')
    await fs.mkdir(projectDir, { recursive: true })
    await fs.mkdir(outsideDir, { recursive: true })
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'secret\n', 'utf8')
    await fs.writeFile(path.join(projectDir, '..foo'), 'legit dotdot file\n', 'utf8')
    await createSymlinkOrJunction(outsideDir, path.join(projectDir, 'escape-link'), true)
    await createSymlinkOrJunction(path.join(outsideDir, 'missing'), path.join(projectDir, 'dangling-link'), true)

    const openedPaths = []
    vi.resetModules()
    vi.doMock('../../../server/project-config.mjs', () => ({
      getActiveProject: () => ({ id: 'p1', path: projectDir }),
      setActiveProjectPath: vi.fn(),
      readProjectConfig: async () => ({ projects: [{ id: 'p1', path: projectDir }], activeProjectId: 'p1' }),
      getDefaultWorkspaceRoot: () => projectDir,
      createProjectInDefaultWorkspace: vi.fn(),
    }))
    vi.doMock('../../../server/utils/platform.mjs', () => ({
      selectDirectoryDialog: vi.fn(),
      openPathInFileManager: vi.fn(async (target) => { openedPaths.push(target) }),
      openPathInIDEA: vi.fn(),
      openPathInVSCode: vi.fn(),
    }))

    const { handleProjectApi } = await import('../../../server/routes/project.mjs')
    const makeReq = (body) => {
      const req = Readable.from([Buffer.from(JSON.stringify(body))])
      req.method = 'POST'
      req.headers = {}
      return req
    }
    const makeRes = () => ({ status: 0, body: '', writeHead(s) { this.status = s }, end(b = '') { this.body = b } })

    await expect(handleProjectApi(
      makeReq({ projectId: 'p1', path: 'escape-link' }),
      makeRes(),
      new URL('http://localhost/api/project/open-path'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 403 })

    await expect(handleProjectApi(
      makeReq({ projectId: 'p1', path: 'escape-link/secret.txt' }),
      makeRes(),
      new URL('http://localhost/api/project/open-path'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 403 })

    await expect(handleProjectApi(
      makeReq({ projectId: 'p1', path: 'dangling-link' }),
      makeRes(),
      new URL('http://localhost/api/project/open-path'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 403 })

    const okRes = makeRes()
    await handleProjectApi(
      makeReq({ projectId: 'p1', path: '..foo' }),
      okRes,
      new URL('http://localhost/api/project/open-path'),
      { isLocalRequest: true },
    )
    expect(okRes.status).toBe(200)
    expect(openedPaths).toEqual([path.resolve(projectDir, '..foo')])
  })
})

describe('grep_files sensitive case and nested .git filtering', () => {
  it('excludes uppercase sensitive filenames and nested .git directories across backends', async () => {
    const workspaceRoot = await makeTempDir('qf-sec-grep-')
    const context = { workspaceRoot, project: 'sec-test' }

    await fs.writeFile(path.join(workspaceRoot, '.ENV'), 'SECRET=UPPER_ENV_TOKEN_9911\n', 'utf8')
    await fs.writeFile(path.join(workspaceRoot, 'Server.PEM'), 'UPPER_PEM_TOKEN_9911\n', 'utf8')
    await fs.mkdir(path.join(workspaceRoot, 'sub', '.git'), { recursive: true })
    await fs.writeFile(path.join(workspaceRoot, 'sub', '.git', 'config'), 'NESTED_GIT_TOKEN_9911\n', 'utf8')
    await fs.writeFile(path.join(workspaceRoot, 'normal.txt'), 'NORMAL_TOKEN_9911\n', 'utf8')

    const envRes = await toolGrepFiles({ query: 'UPPER_ENV_TOKEN_9911' }, context)
    expect(envRes.details.count).toBe(0)
    expect(envRes.content).toBe('No matches found.')

    const pemRes = await toolGrepFiles({ query: 'UPPER_PEM_TOKEN_9911' }, context)
    expect(pemRes.details.count).toBe(0)
    expect(pemRes.content).toBe('No matches found.')

    const gitRes = await toolGrepFiles({ query: 'NESTED_GIT_TOKEN_9911' }, context)
    expect(gitRes.details.count).toBe(0)
    expect(gitRes.content).toBe('No matches found.')

    const filesModeRes = await toolGrepFiles({ query: 'TOKEN_9911', filesWithMatches: true }, context)
    expect(filesModeRes.details.count).toBe(1)
    expect(filesModeRes.content.replace(/^\.\//, '')).toBe('normal.txt')

    const explicitGlobRes = await toolGrepFiles({ query: 'UPPER_ENV_TOKEN_9911', glob: ['.ENV'] }, context)
    expect(explicitGlobRes.details.count).toBe(0)
    expect(explicitGlobRes.content).toBe('No matches found.')
  })
})

describe('dotdot prefix filenames and host path error redaction', () => {
  it('allows legitimate ..foo filenames inside workspace and skill root', async () => {
    const workspaceRoot = await makeTempDir('qf-sec-dotdot-')
    const dotdotFile = path.join(workspaceRoot, '..foo')
    await fs.writeFile(dotdotFile, 'hello dotdot\n', 'utf8')

    expect(isInside(workspaceRoot, dotdotFile)).toBe(true)
    expect(isInside(workspaceRoot, path.join(workspaceRoot, '..', 'outside'))).toBe(false)
    expect(resolveWorkspacePath('..foo', { workspaceRoot })).toBe(dotdotFile)

    const res = await readSkillResource({ name: 'dotdot-skill', rootDir: workspaceRoot }, '..foo')
    expect(res.content).toContain('hello dotdot')
  })

  it('does not leak host absolute paths in missing directory or path errors', async () => {
    const base = await makeTempDir('qf-sec-redact-')
    const missingPath = path.join(base, 'does-not-exist-secret-segment')

    let dirError = null
    try {
      await assertDirectory(missingPath)
    } catch (error) {
      dirError = error
    }
    expect(dirError).toMatchObject({ statusCode: 400 })
    expect(dirError.message).not.toContain(missingPath)
    expect(dirError.message).not.toContain(base)

    for (const opener of [openPathInFileManager, openPathInVSCode, openPathInIDEA]) {
      let openError = null
      try {
        await opener(missingPath)
      } catch (error) {
        openError = error
      }
      expect(openError).toMatchObject({ statusCode: 400 })
      expect(openError.message).not.toContain(missingPath)
      expect(openError.message).not.toContain(base)
    }
  })
})
