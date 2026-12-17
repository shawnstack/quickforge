import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { logger } from '../utils/logger.mjs'
import {
  getActiveProject,
  setActiveProjectPath,
  readProjectConfig,
  getDefaultWorkspaceRoot,
  createProjectInDefaultWorkspace,
} from '../project-config.mjs'
import { registerSshProject } from '../ssh/project-helpers.mjs'
import { resolveRequestedProject, workspaceRootAfterProjectDeletion } from '../project-route-context.mjs'
import { configuredCommandDirectories, listProjectCommands, createCommandFile } from '../custom-commands.mjs'
import { atomicProjectConfigUpdate } from '../storage.mjs'
import { getWorkspaceRoot, setWorkspaceRoot } from '../utils/workspace.mjs'
import { selectDirectoryDialog, openPathInFileManager, openPathInIDEA, openPathInVSCode } from '../utils/platform.mjs'
import { normalizeProjectWorktreeConfig } from '../worktree-settings.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'

function isPathWithinAllowedRoot(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false
  const resolvedTarget = path.resolve(targetPath)
  const resolvedRoot = path.resolve(rootDir)
  const comparableTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget
  const comparableRoot = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot
  const relative = path.relative(comparableRoot, comparableTarget)
  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !relative.startsWith('../')
    && !relative.startsWith('..\\')
    && !path.isAbsolute(relative)
  )
}

async function resolveRealOrAnchoredPath(inputPath, rejectDanglingSymlink) {
  let current = path.resolve(inputPath)
  while (true) {
    try {
      const currentReal = await fs.realpath(current)
      const suffix = path.relative(current, path.resolve(inputPath))
      return suffix ? path.join(currentReal, suffix) : currentReal
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      if (rejectDanglingSymlink) {
        const linkStat = await fs.lstat(current).catch(() => null)
        if (linkStat?.isSymbolicLink()) {
          const escapeError = new Error('Path resolves outside allowed project directories')
          escapeError.statusCode = 403
          escapeError.errorCode = 'WORKSPACE_PATH_ESCAPE'
          throw escapeError
        }
      }
      const parent = path.dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

async function assertRealPathWithinAllowedRoots(resolvedTarget, allowedRoots) {
  const allowedRealRoots = await Promise.all(
    allowedRoots.map((rootDir) => resolveRealOrAnchoredPath(rootDir, false).catch(() => path.resolve(rootDir))),
  )
  const targetReal = await resolveRealOrAnchoredPath(resolvedTarget, true)
  if (!allowedRealRoots.some((allowedRoot) => isPathWithinAllowedRoot(targetReal, allowedRoot))) {
    const error = new Error('Path resolves outside allowed project directories')
    error.statusCode = 403
    error.errorCode = 'WORKSPACE_PATH_ESCAPE'
    throw error
  }
}

function allowedProjectOpenRoots(root, commandDir) {
  const roots = [path.resolve(root)]
  for (const dir of configuredCommandDirectories(root, commandDir)) {
    roots.push(path.resolve(dir))
  }
  return roots
}

function assertLocalExternalAction(context) {
  if (context.isLocalRequest === true) return
  const error = new Error('Opening applications is only allowed from this computer')
  error.statusCode = 403
  throw error
}

function assertLocalSshProjectAllowed(context) {
  if (context?.isLocalRequest === false) {
    const error = new Error('SSH host management is only available from local clients')
    error.statusCode = 403
    error.errorCode = 'SSH_LOCAL_ONLY'
    throw error
  }
}

export async function handleProjectApi(req, res, url, context = {}) {
  const externalAction = req.method === 'POST' && (
    url.pathname === '/api/project/select-directory'
    || (url.pathname.startsWith('/api/project/') && (
      url.pathname.endsWith('/open-in-explorer')
      || url.pathname.endsWith('/open-in-vscode')
      || url.pathname.endsWith('/open-in-idea')
    ))
    || url.pathname === '/api/project/open-path'
  )
  if (externalAction) assertLocalExternalAction(context)

  const config = await readProjectConfig()

  if (req.method === 'GET' && url.pathname === '/api/project') {
    const sorted = [...config.projects].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    sendJson(res, 200, { project: getActiveProject(config), projects: sorted, workspaceRoot: getWorkspaceRoot(), defaultWorkspaceRoot: getDefaultWorkspaceRoot() })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/project/commands') {
    const projectId = url.searchParams.get('projectId')
    const project = projectId
      ? config.projects.find((item) => item.id === projectId)
      : getActiveProject(config)
    const commands = await listProjectCommands(project?.path, project?.commandDir)
    sendJson(res, 200, {
      commands: commands.map((command) => ({
        name: command.name,
        description: command.description,
        argumentHint: command.argumentHint,
        allowEdit: command.allowEdit,
        allowCommands: command.allowCommands,
        relativePath: command.relativePath,
        filePath: command.filePath,
        source: command.source,
        pluginName: command.pluginName,
      })),
    })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/select-directory') {
    logger.info('[project] Opening directory picker dialog...')
    const selectedPath = await selectDirectoryDialog()
    logger.info('[project] Directory picker result', { selectedPath: selectedPath || null })
    if (!selectedPath) {
      sendJson(res, 200, { cancelled: true, project: getActiveProject(config), projects: config.projects })
      return
    }
    const result = await setActiveProjectPath(selectedPath)
    sendJson(res, 200, { cancelled: false, ...result, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/path') {
    const body = await readJsonBody(req)
    const result = await setActiveProjectPath(body?.path)
    sendJson(res, 200, { ...result, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/create') {
    const body = await readJsonBody(req)
    const result = await createProjectInDefaultWorkspace(body?.name)
    sendJson(res, 200, { ...result, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/ssh') {
    assertLocalSshProjectAllowed(context)
    const body = await readJsonBody(req)
    const result = await registerSshProject({
      hostId: body?.hostId,
      remotePath: body?.remotePath,
      name: body?.name,
    })
    sendJson(res, 200, { ...result, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/active') {
    const body = await readJsonBody(req)
    const selected = config.projects.find((project) => project.id === body?.id)
    if (!selected) {
      const error = new Error('Unknown project')
      error.statusCode = 404
      throw error
    }
    if (selected.kind === 'bot') {
      sendJson(res, 200, { project: selected, projects: config.projects, workspaceRoot: getWorkspaceRoot() })
      return
    }
    if (selected.remote?.type === 'ssh') {
      const result = await registerSshProject({
        hostId: selected.remote.hostId,
        remotePath: selected.remote.remotePath,
        name: selected.name,
      })
      sendJson(res, 200, { ...result, workspaceRoot: getWorkspaceRoot() })
      return
    }
    const result = await setActiveProjectPath(selected.path)
    sendJson(res, 200, { ...result, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/project/') && url.pathname.endsWith('/command-dir')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const body = await readJsonBody(req)
    const commandDir = typeof body?.commandDir === 'string' ? body.commandDir.trim() : ''
    if (commandDir.includes('\0')) {
      const error = new Error('Command directory contains invalid characters')
      error.statusCode = 400
      throw error
    }

    const updated = await atomicProjectConfigUpdate((cfg) => {
      const project = cfg.projects.find((item) => item.id === id)
      if (!project) {
        const error = new Error('Unknown project')
        error.statusCode = 404
        throw error
      }
      project.commandDir = commandDir
      return cfg
    })
    const project = updated.projects.find((item) => item.id === id)
    sendJson(res, 200, { ok: true, project, projects: updated.projects, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/project/') && url.pathname.endsWith('/worktree-config')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const body = await readJsonBody(req, 64 * 1024)
    const rawConfig = body && typeof body === 'object' && body.worktree && typeof body.worktree === 'object'
      ? body.worktree
      : body
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      const error = new Error('Worktree configuration object is required')
      error.statusCode = 400
      throw error
    }
    if (typeof rawConfig.setupCommand === 'string' && rawConfig.setupCommand.includes('\0')) {
      const error = new Error('Setup command contains invalid characters')
      error.statusCode = 400
      throw error
    }
    const normalized = normalizeProjectWorktreeConfig(rawConfig)

    const updated = await atomicProjectConfigUpdate((cfg) => {
      const project = cfg.projects.find((item) => item.id === id)
      if (!project) {
        const error = new Error('Unknown project')
        error.statusCode = 404
        throw error
      }
      project.worktree = normalized
      return cfg
    })
    const project = updated.projects.find((item) => item.id === id)
    sendJson(res, 200, { ok: true, project, projects: updated.projects, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/project/') && url.pathname.endsWith('/open-in-explorer')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const selected = resolveRequestedProject(config, id, getDefaultWorkspaceRoot())
    if (selected?.remote?.type === 'ssh') {
      throw Object.assign(new Error('Opening remote SSH project in local file manager is not supported'), { statusCode: 400, errorCode: 'REMOTE_PROJECT_LOCAL_OPEN_UNSUPPORTED' })
    }
    await openPathInFileManager(selected.path)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/project/') && url.pathname.endsWith('/open-in-vscode')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const selected = resolveRequestedProject(config, id, getDefaultWorkspaceRoot())
    if (selected?.remote?.type === 'ssh') {
      throw Object.assign(new Error('Opening remote SSH project in local VS Code directly is not supported'), { statusCode: 400, errorCode: 'REMOTE_PROJECT_LOCAL_OPEN_UNSUPPORTED' })
    }
    await openPathInVSCode(selected.path)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/project/') && url.pathname.endsWith('/open-in-idea')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const selected = resolveRequestedProject(config, id, getDefaultWorkspaceRoot())
    if (selected?.remote?.type === 'ssh') {
      throw Object.assign(new Error('Opening remote SSH project in local IntelliJ IDEA directly is not supported'), { statusCode: 400, errorCode: 'REMOTE_PROJECT_LOCAL_OPEN_UNSUPPORTED' })
    }
    await openPathInIDEA(selected.path)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/open-path') {
    const body = await readJsonBody(req)
    const active = resolveRequestedProject(config, body?.projectId, getDefaultWorkspaceRoot())
    const target = String(body?.path || '')
    if (target.includes('\0')) {
      const error = new Error('Invalid path')
      error.statusCode = 400
      throw error
    }
    const root = active?.path || getWorkspaceRoot() || getDefaultWorkspaceRoot()
    const resolved = target && path.isAbsolute(target)
      ? path.resolve(target)
      : path.resolve(root, target)
    const allowedRoots = allowedProjectOpenRoots(root, active?.commandDir)
    if (!allowedRoots.some((allowedRoot) => isPathWithinAllowedRoot(resolved, allowedRoot))) {
      const error = new Error('Path is outside allowed project directories')
      error.statusCode = 400
      error.errorCode = 'PATH_OUTSIDE_PROJECT'
      throw error
    }
    await assertRealPathWithinAllowedRoots(resolved, allowedRoots)
    await openPathInFileManager(resolved)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/project/command') {
    const body = await readJsonBody(req)
    const active = resolveRequestedProject(config, body?.projectId, getDefaultWorkspaceRoot())
    if (!active?.path) {
      const error = new Error('No active project')
      error.statusCode = 400
      throw error
    }
    const result = await createCommandFile(active.path, body?.name)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/project/')) {
    const id = decodeSegment(url.pathname.split('/').filter(Boolean)[2])
    const updated = await atomicProjectConfigUpdate((cfg) => {
      const nextProjects = cfg.projects.filter((project) => project.id !== id)
      if (nextProjects.length === cfg.projects.length) {
        const error = new Error('Unknown project')
        error.statusCode = 404
        throw error
      }
      cfg.projects = nextProjects
      if (cfg.activeProjectId === id) cfg.activeProjectId = cfg.projects[0]?.id ?? null
      return cfg
    })
    const active = getActiveProject(updated)
    setWorkspaceRoot(workspaceRootAfterProjectDeletion(active, getDefaultWorkspaceRoot()))
    sendJson(res, 200, { project: active ?? null, projects: updated.projects, workspaceRoot: getWorkspaceRoot() })
    return
  }

  if (req.method === 'PUT' && url.pathname === '/api/project/reorder') {
    const body = await readJsonBody(req)
    if (!Array.isArray(body?.orderedIds)) {
      const error = new Error('orderedIds must be an array')
      error.statusCode = 400
      throw error
    }
    const orderedIds = body.orderedIds
    const updated = await atomicProjectConfigUpdate((cfg) => {
      const idToProject = new Map(cfg.projects.map((p) => [p.id, p]))
      const reordered = []
      for (const id of orderedIds) {
        const p = idToProject.get(id)
        if (p) {
          p.sortOrder = reordered.length
          reordered.push(p)
          idToProject.delete(id)
        }
      }
      for (const p of idToProject.values()) {
        p.sortOrder = reordered.length
        reordered.push(p)
      }
      cfg.projects = reordered
      return cfg
    })
    sendJson(res, 200, { projects: updated.projects, workspaceRoot: getWorkspaceRoot() })
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
