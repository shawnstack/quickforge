import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let tmpDir
let previousDataDir

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-bot-memory-scope-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
})

afterEach(async () => {
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
})

function dataDir() {
  return process.env.QUICKFORGE_DATA_DIR
}

function globalMemoryFile() {
  return path.join(dataDir(), 'memory', 'MEMORY.md')
}

function botWorkspace() {
  return path.join(tmpDir, 'bot-workspace')
}

function botMemoryFile() {
  return path.join(botWorkspace(), 'MEMORY.md')
}

async function registerProject(project) {
  const { writeProjectConfigData } = await import('../../server/storage.mjs')
  await writeProjectConfigData({ activeProjectId: null, globalSkills: [], projects: [project] })
}

async function manageGlobalMemory(params, context) {
  const { toolManageGlobalMemory } = await import('../../server/tools/global-memory.mjs')
  return toolManageGlobalMemory(params, context)
}

async function exists(file) {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function makeBotProject() {
  await mkdir(botWorkspace(), { recursive: true })
  const project = { id: 'bot-project', name: 'bot', path: botWorkspace(), skills: [], commandDir: '', kind: 'bot' }
  await registerProject(project)
  return project
}

// context 的形状照 server/agent-tool-assembly.mjs 组装出来的那份来：projectContext
// 展开 + sessionId / scope / projectId。
function sessionContext({ project, workspaceRoot, scope = 'project', projectId = project?.id }) {
  return {
    ...(project ? { project } : {}),
    ...(workspaceRoot ? { workspaceRoot } : {}),
    sessionId: 'bot-memory-scope-session',
    scope,
    projectId: projectId ?? null,
  }
}

describe('manage_global_memory lands on the file the session actually owns', () => {
  it('writes a bot session to its workspace MEMORY.md and never touches the global file', async () => {
    const project = await makeBotProject()
    const context = sessionContext({ project, workspaceRoot: botWorkspace() })

    const first = await manageGlobalMemory({ markdown: '# bot memory\n\n第一条。\n' }, context)

    await expect(exists(globalMemoryFile())).resolves.toBe(false)
    await expect(readFile(botMemoryFile(), 'utf8')).resolves.toBe('# bot memory\n\n第一条。\n')

    expect(first.content).toBe('Bot workspace memory saved.')
    expect(first.details).toMatchObject({ action: 'write', status: 'saved', target: 'workspace', path: 'bot workspace MEMORY.md' })

    await mkdir(path.dirname(globalMemoryFile()), { recursive: true })
    const userMemory = '# 用户偏好\n\n用中文交互。\n'
    await writeFile(globalMemoryFile(), userMemory, 'utf8')
    const before = await stat(globalMemoryFile())

    await manageGlobalMemory({ markdown: '# bot memory\n\n第二条。\n' }, context)

    await expect(readFile(botMemoryFile(), 'utf8')).resolves.toBe('# bot memory\n\n第二条。\n')
    await expect(readFile(globalMemoryFile(), 'utf8')).resolves.toBe(userMemory)
    const after = await stat(globalMemoryFile())
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.size).toBe(before.size)
  })

  it('keeps an ordinary project session writing the global file', async () => {
    const workspace = path.join(tmpDir, 'user-project')
    await mkdir(workspace, { recursive: true })
    const project = { id: 'user-project', name: 'user', path: workspace, skills: [], commandDir: '' }
    await registerProject(project)

    const written = await manageGlobalMemory(
      { markdown: '# 用户偏好\n\n用中文交互。\n' },
      sessionContext({ project, workspaceRoot: workspace }),
    )

    expect(written.content).toBe('Global user memory saved.')
    expect(written.details).toMatchObject({ action: 'write', status: 'saved', path: '~/.quickforge/memory/MEMORY.md' })
    await expect(readFile(globalMemoryFile(), 'utf8')).resolves.toBe('# 用户偏好\n\n用中文交互。\n')
    await expect(exists(path.join(workspace, 'MEMORY.md'))).resolves.toBe(false)
  })

  it('throws instead of falling back to the global file when a bot has no workspace root', async () => {
    await registerProject({ id: 'bot-project', name: 'bot', path: botWorkspace(), skills: [], commandDir: '', kind: 'bot' })
    const context = sessionContext({ project: { id: 'bot-project', name: 'bot', kind: 'bot' }, workspaceRoot: null })

    await expect(manageGlobalMemory({ markdown: '# bot memory\n' }, context))
      .rejects.toThrow('Bot memory file is unavailable for this session.')
    await expect(exists(globalMemoryFile())).resolves.toBe(false)
    await expect(exists(botMemoryFile())).resolves.toBe(false)
  })

  it('throws instead of falling back to the global file when the project record is gone', async () => {
    await registerProject({ id: 'some-other-project', name: 'other', path: path.join(tmpDir, 'other'), skills: [], commandDir: '' })
    const context = sessionContext({ project: undefined, workspaceRoot: path.join(tmpDir, 'gone'), projectId: 'gone-project' })

    await expect(manageGlobalMemory({ markdown: '# memory\n' }, context))
      .rejects.toThrow('Bot memory file is unavailable for this session.')
    await expect(exists(globalMemoryFile())).resolves.toBe(false)
  })
})
