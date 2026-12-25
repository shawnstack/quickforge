import { randomUUID } from 'node:crypto'
import { atomicProjectConfigUpdate, ensureProjectCache } from '../storage.mjs'
import { sshHostStore } from './host-store.mjs'
import { sshConnectionManager } from './connection-manager.mjs'
import { normalizePosixPath } from '../workspace-backend/path-ops.mjs'

function remoteProjectName(hostProfile, remotePath, explicitName) {
  if (typeof explicitName === 'string' && explicitName.trim()) return explicitName.trim()
  const base = remotePath.split('/').filter(Boolean).pop() || '/'
  return `${base} (${hostProfile.name})`
}

/** Register or activate an SSH remote project in projects.json without requiring a local directory. */
export async function registerSshProject({ hostId, remotePath, name }) {
  const hostProfile = await sshHostStore.getHost(hostId)
  if (!hostProfile) {
    const err = new Error(`SSH host not found: ${hostId}`)
    err.statusCode = 404
    err.errorCode = 'SSH_HOST_NOT_FOUND'
    throw err
  }
  const normalizedPath = normalizePosixPath(remotePath || hostProfile.defaultRemotePath || '/')
  const now = new Date().toISOString()
  let project = null

  const updated = await atomicProjectConfigUpdate((config) => {
    project = config.projects.find(
      (item) => item.remote?.type === 'ssh'
        && item.remote.hostId === hostProfile.id
        && normalizePosixPath(item.remote.remotePath) === normalizedPath,
    )
    if (!project) {
      project = {
        id: randomUUID(),
        name: remoteProjectName(hostProfile, normalizedPath, name),
        path: normalizedPath,
        remote: {
          type: 'ssh',
          hostId: hostProfile.id,
          remotePath: normalizedPath,
        },
        lastOpenedAt: now,
        sortOrder: config.projects.length,
        skills: [],
        commandDir: '',
      }
      config.projects.push(project)
    } else {
      if (typeof name === 'string' && name.trim()) project.name = name.trim()
      project.path = normalizedPath
      project.remote = {
        type: 'ssh',
        hostId: hostProfile.id,
        remotePath: normalizedPath,
      }
      project.lastOpenedAt = now
    }
    config.activeProjectId = project.id
    return config
  })

  await ensureProjectCache(project.id)
  return { project, projects: updated.projects }
}

/** Return a cache key representing the live SSH connection state for remote project instructions, or null if not ready. */
export function getRemoteInstructionsSyncKey(projectContext) {
  if (!projectContext?.backend?.isRemote) return null
  const hostId = projectContext.remote?.hostId
  if (!hostId) return null
  const status = sshConnectionManager.getStatus(hostId)
  if (status.status !== 'ready') return null
  return `${hostId}:${projectContext.workspaceRoot || ''}:${status.connectedAt ?? 'ready'}`
}

/** Discover instruction files (AGENTS.md / CLAUDE.md) from a remote SSH workspace, optionally connecting on demand. */
export async function discoverRemoteProjectInstructions(projectContext, options = {}) {
  if (!projectContext?.backend?.isRemote) return []
  const hostId = projectContext.remote?.hostId
  if (!hostId) return []
  const status = sshConnectionManager.getStatus(hostId)
  if (status.status !== 'ready') {
    if (options.connectIfNeeded !== true) return []
    try {
      await sshConnectionManager.ensureConnected(hostId)
    } catch {
      return []
    }
  }
  try {
    const discovered = await projectContext.backend.discoverWorkspace()
    if (!Array.isArray(discovered?.instructions)) return []
    return discovered.instructions
      .filter((item) => item && typeof item.content === 'string' && item.content.trim())
      .map((item) => ({
        source: `ssh:${projectContext.remote.hostName}/${item.source}`,
        content: item.content.trim(),
      }))
  } catch {
    return []
  }
}

/** Resolve project instruction sources and workspace descriptor for local or remote SSH sessions. */
export async function resolveProjectInstructionsScope({
  projectId,
  configProjects,
  options,
  projectContextFromId,
  readLocalSources,
  localCandidates,
  defaultWorkspaceRoot,
  resolveLocalPath,
}) {
  let projectInstructionSources = []
  let project = projectId ? configProjects.find((item) => item.id === projectId) ?? null : null
  let projectWorkspaceRoot = null
  const worktreeOverride = options?.worktree && options.worktree.status !== 'missing' && typeof options.worktree.path === 'string'
    ? options.worktree
    : null
  const explicitContext = options?.projectContext || null
  const isRemoteContext = Boolean(explicitContext?.isRemote || project?.remote?.type === 'ssh')
  const explicitWorkspaceRoot = typeof options?.workspaceRoot === 'string' && options.workspaceRoot.trim()
    ? (isRemoteContext ? options.workspaceRoot.trim() : resolveLocalPath(options.workspaceRoot.trim()))
    : (worktreeOverride ? (isRemoteContext ? worktreeOverride.path : resolveLocalPath(worktreeOverride.path)) : null)

  const connectIfNeeded = options?.connectRemoteIfNeeded === true

  if (isRemoteContext && explicitContext) {
    project = explicitContext.project || project
    projectWorkspaceRoot = explicitWorkspaceRoot || explicitContext.workspaceRoot
    projectInstructionSources = await discoverRemoteProjectInstructions(explicitContext, { connectIfNeeded })
  } else if (projectId) {
    try {
      const context = await projectContextFromId(projectId)
      project = context.project
      projectWorkspaceRoot = explicitWorkspaceRoot || context.workspaceRoot
      if (context.isRemote) {
        projectInstructionSources = await discoverRemoteProjectInstructions(context, { connectIfNeeded })
      } else {
        projectInstructionSources = await readLocalSources(localCandidates(projectWorkspaceRoot))
        if (projectInstructionSources.length === 0 && explicitWorkspaceRoot && explicitWorkspaceRoot !== context.workspaceRoot) {
          projectInstructionSources = await readLocalSources(localCandidates(context.workspaceRoot))
        }
      }
    } catch {
      projectInstructionSources = []
    }
  }

  const effectiveRoot = explicitWorkspaceRoot || explicitContext?.workspaceRoot || project?.path
  const isWorktreeWorkspace = Boolean(
    !isRemoteContext && project?.path && explicitWorkspaceRoot && resolveLocalPath(explicitWorkspaceRoot) !== resolveLocalPath(project.path),
  )
  const remoteMeta = explicitContext?.remote || null
  const workspace = project || remoteMeta
    ? {
        id: project?.id,
        name: project?.name || remoteMeta?.hostName,
        root: effectiveRoot,
        ...(isWorktreeWorkspace ? { mainRoot: project.path } : {}),
        ...(worktreeOverride?.branch ? { worktreeBranch: worktreeOverride.branch } : {}),
        ...(worktreeOverride?.baseBranch ? { worktreeBaseBranch: worktreeOverride.baseBranch } : {}),
        ...(remoteMeta ? { remote: remoteMeta } : {}),
      }
    : (defaultWorkspaceRoot ? { name: 'workspace', root: defaultWorkspaceRoot } : null)

  return {
    project,
    projectWorkspaceRoot,
    projectInstructionSources,
    isRemoteContext,
    workspace,
  }
}
