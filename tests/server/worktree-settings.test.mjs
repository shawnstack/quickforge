import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { git } from '../../server/routes/workspace-git-service.mjs'

async function initTempGitRepo(rootDir) {
  await fs.mkdir(rootDir, { recursive: true })
  await git(['init', '-b', 'main'], rootDir)
  await git(['config', 'user.name', 'QuickForge Test'], rootDir)
  await git(['config', 'user.email', 'test@quickforge.local'], rootDir)
  await fs.writeFile(path.join(rootDir, 'README.md'), 'hello\n', 'utf8')
  await git(['add', '.'], rootDir)
  await git(['commit', '-m', 'Initial commit'], rootDir)
  await git(['checkout', '-b', 'release'], rootDir)
  await fs.writeFile(path.join(rootDir, 'RELEASE.md'), 'release\n', 'utf8')
  await git(['add', '.'], rootDir)
  await git(['commit', '-m', 'Release branch commit'], rootDir)
  await git(['checkout', 'main'], rootDir)
}

function createMockReq(method, pathname, body) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : [])
  stream.method = method
  stream.url = pathname
  stream.headers = payload ? { 'content-type': 'application/json' } : {}
  return stream
}

function createMockRes() {
  let statusCode = 200
  let rawBody = ''
  const headers = {}
  return {
    writeHead(code, nextHeaders = {}) {
      statusCode = code
      Object.assign(headers, nextHeaders)
    },
    end(chunk) {
      if (chunk) rawBody += chunk.toString()
    },
    get statusCode() {
      return statusCode
    },
    get json() {
      return rawBody ? JSON.parse(rawBody) : null
    },
  }
}

describe('worktree-settings & routes', () => {
  let tempRoot
  let dataDir
  let repoDir
  let customRootDir
  let prevDataDir

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-wt-settings-'))
    dataDir = path.join(tempRoot, 'data')
    repoDir = path.join(tempRoot, 'repo')
    customRootDir = path.join(tempRoot, 'custom-worktrees')
    prevDataDir = process.env.QUICKFORGE_DATA_DIR
    process.env.QUICKFORGE_DATA_DIR = dataDir
    vi.resetModules()
    await initTempGitRepo(repoDir)
  })

  afterEach(async () => {
    if (prevDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = prevDataDir
    vi.resetModules()
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {})
  })

  it('normalizes global and project worktree settings safely', async () => {
    const mod = await import('../../server/worktree-settings.mjs')

    expect(mod.normalizeWorktreeSettings(null)).toEqual(mod.DEFAULT_WORKTREE_SETTINGS)
    expect(mod.normalizeBranchPrefix('  feat/ai/  ', 'qf')).toBe('feat/ai')
    expect(mod.normalizeBranchPrefix('bad..prefix', 'qf')).toBe('qf')
    expect(mod.normalizeBranchPrefix('bad.lock', 'qf')).toBe('qf')
    expect(mod.normalizeBranchPrefix('with space', 'qf')).toBe('qf')
    expect(mod.normalizeWorktreeRootDir('relative/path')).toBe('')
    expect(mod.normalizeWorktreeRootDir('~/my-wt')).toBe(path.resolve(path.join(os.homedir(), 'my-wt')))

    const normalized = mod.normalizeWorktreeSettings({
      enabled: false,
      defaultModeForNewSession: 'new',
      allowSubagentIsolation: true,
      rootDir: customRootDir,
      branchPrefix: 'team/dev',
      subagentBranchPrefix: 'team/sub',
      defaultMergeStrategy: 'squash',
      removeAfterMerge: false,
      deleteBranchAfterMerge: true,
      subagentCleanup: 'never',
    })
    expect(normalized).toEqual({
      enabled: false,
      defaultModeForNewSession: 'new',
      allowSubagentIsolation: true,
      rootDir: path.resolve(customRootDir),
      branchPrefix: 'team/dev',
      subagentBranchPrefix: 'team/sub',
      defaultMergeStrategy: 'squash',
      removeAfterMerge: false,
      deleteBranchAfterMerge: false,
      subagentCleanup: 'never',
    })
    expect(mod.isSubagentWorktreeIsolationAllowed(normalized)).toBe(false)
    expect(mod.isSubagentWorktreeIsolationAllowed({ enabled: true, allowSubagentIsolation: false })).toBe(false)
    expect(mod.isSubagentWorktreeIsolationAllowed({ enabled: true, allowSubagentIsolation: true })).toBe(true)

    const proj = mod.normalizeProjectWorktreeConfig({
      defaultMode: 'new',
      defaultBaseBranch: '  release ',
      copyIgnoredFiles: ['.env.local', '.env.local', '  ', 'config/local.json'],
      setupCommand: '  npm ci  ',
    })
    expect(proj).toEqual({
      defaultMode: 'new',
      defaultBaseBranch: 'release',
      copyIgnoredFiles: ['.env.local', 'config/local.json'],
      setupCommand: 'npm ci',
    })
  })

  it('applies configured rootDir, branchPrefix, and project defaultBaseBranch while preserving default root managed detection', async () => {
    const storage = await import('../../server/storage.mjs')
    const settingsMod = await import('../../server/worktree-settings.mjs')
    const service = await import('../../server/worktree-service.mjs')

    const project = {
      id: 'proj-settings',
      name: 'demo',
      path: repoDir,
      worktree: {
        defaultBaseBranch: 'release',
      },
    }

    const defaultCreated = await service.createGitWorktree(project, {
      branch: 'qf/wt-before-switch',
    })
    expect(defaultCreated.managed).toBe(true)

    await storage.atomicUpdate('settings', (data) => {
      data[settingsMod.WORKTREE_SETTINGS_KEY] = {
        enabled: true,
        rootDir: customRootDir,
        branchPrefix: 'team',
      }
      return data
    })

    const customCreated = await service.createGitWorktree(project)
    expect(customCreated.branch.startsWith('team/wt-')).toBe(true)
    expect(customCreated.baseBranch).toBe('release')
    expect(customCreated.path.startsWith(path.resolve(customRootDir))).toBe(true)
    expect(customCreated.managed).toBe(true)
    expect((await fs.readFile(path.join(customCreated.path, 'RELEASE.md'), 'utf8')).trim()).toBe('release')

    const listed = await service.listGitWorktrees(repoDir)
    const oldEntry = listed.worktrees.find((item) => item.branch === 'qf/wt-before-switch')
    const newEntry = listed.worktrees.find((item) => item.branch === customCreated.branch)
    expect(oldEntry?.managed).toBe(true)
    expect(newEntry?.managed).toBe(true)
  })

  it('persists per-project worktree config via PUT /api/project/:id/worktree-config and guards open-root for remote requests', async () => {
    const projectConfig = await import('../../server/project-config.mjs')
    const { handleProjectApi } = await import('../../server/routes/project.mjs')
    const { handleGitWorktreeRoutes } = await import('../../server/routes/workspace-worktree-routes.mjs')
    const storage = await import('../../server/storage.mjs')
    const settingsMod = await import('../../server/worktree-settings.mjs')

    const added = await projectConfig.setActiveProjectPath(repoDir)
    const projectId = added.project.id

    const putReq = createMockReq('PUT', `/api/project/${projectId}/worktree-config`, {
      worktree: {
        defaultMode: 'new',
        defaultBaseBranch: 'release',
        copyIgnoredFiles: ['.env.local', 'secrets.json'],
        setupCommand: 'npm ci',
      },
    })
    const putRes = createMockRes()
    await handleProjectApi(putReq, putRes, new URL(`http://localhost/api/project/${projectId}/worktree-config`), { isLocalRequest: true })
    expect(putRes.statusCode).toBe(200)
    expect(putRes.json.project.worktree).toEqual({
      defaultMode: 'new',
      defaultBaseBranch: 'release',
      copyIgnoredFiles: ['.env.local', 'secrets.json'],
      setupCommand: 'npm ci',
    })

    const persisted = await projectConfig.readProjectConfig()
    expect(persisted.projects.find((item) => item.id === projectId)?.worktree).toEqual({
      defaultMode: 'new',
      defaultBaseBranch: 'release',
      copyIgnoredFiles: ['.env.local', 'secrets.json'],
      setupCommand: 'npm ci',
    })

    await storage.atomicUpdate('settings', (data) => {
      data[settingsMod.WORKTREE_SETTINGS_KEY] = { rootDir: customRootDir }
      return data
    })

    const rootReq = createMockReq('GET', '/api/git/worktrees/root')
    const rootRes = createMockRes()
    const handledRoot = await handleGitWorktreeRoutes(
      rootReq,
      rootRes,
      new URL('http://localhost/api/git/worktrees/root'),
      { isLocalRequest: false },
    )
    expect(handledRoot).toBe(true)
    expect(rootRes.statusCode).toBe(200)
    expect(rootRes.json).toMatchObject({
      configuredRoot: path.resolve(customRootDir),
      effectiveRoot: path.resolve(customRootDir),
      isLocalRequest: false,
    })

    const openRemoteReq = createMockReq('POST', '/api/git/worktrees/open-root', {})
    const openRemoteRes = createMockRes()
    await handleGitWorktreeRoutes(
      openRemoteReq,
      openRemoteRes,
      new URL('http://localhost/api/git/worktrees/open-root'),
      { isLocalRequest: false },
    )
    expect(openRemoteRes.statusCode).toBe(403)
  })

  it('removes isolation option from run_subagent and run_workflow tools when worktree isolation is disabled', async () => {
    const storage = await import('../../server/storage.mjs')
    const settingsMod = await import('../../server/worktree-settings.mjs')
    const { createServerTools } = await import('../../server/agent-tool-assembly.mjs')

    await storage.atomicUpdate('settings', (data) => {
      data[settingsMod.WORKTREE_SETTINGS_KEY] = {
        enabled: true,
        allowSubagentIsolation: false,
      }
      return data
    })

    const projectContext = {
      project: { id: 'p1', name: 'demo', path: repoDir },
      workspaceRoot: repoDir,
    }
    const skillsContext = { globalSkillNames: [], projectSkillNames: [] }
    const toolOptions = {
      parentSessionId: 'session-1',
      includeSkillTools: false,
      includeMcpTools: false,
      includePluginTools: false,
      includeAskUserTool: false,
      includeSubagentTool: true,
      includeWorkflowTool: true,
    }

    const toolsDisabled = await createServerTools('p1', projectContext, skillsContext, true, {}, toolOptions)

    const subagentToolDisabled = toolsDisabled.find((item) => item.name === 'run_subagent')
    const workflowToolDisabled = toolsDisabled.find((item) => item.name === 'run_workflow')
    expect(subagentToolDisabled?.parameters?.properties?.isolation).toBeUndefined()
    expect(workflowToolDisabled?.description).not.toContain('isolation ("worktree"')

    await storage.atomicUpdate('settings', (data) => {
      data[settingsMod.WORKTREE_SETTINGS_KEY] = {
        enabled: true,
        allowSubagentIsolation: true,
      }
      return data
    })

    const toolsEnabled = await createServerTools('p1', projectContext, skillsContext, true, {}, toolOptions)

    const subagentToolEnabled = toolsEnabled.find((item) => item.name === 'run_subagent')
    const workflowToolEnabled = toolsEnabled.find((item) => item.name === 'run_workflow')
    expect(subagentToolEnabled?.parameters?.properties?.isolation).toBeDefined()
    expect(workflowToolEnabled?.description).toContain('isolation ("worktree"')
  })
})
