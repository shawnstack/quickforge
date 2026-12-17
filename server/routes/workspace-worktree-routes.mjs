import { promises as fs } from 'node:fs'
import { projectContextFromId } from '../project-config.mjs'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { openPathInFileManager } from '../utils/platform.mjs'
import { createRequestAbortState, isAbortError } from './workspace-request-control.mjs'
import {
  getWorktreesRoot,
  resolveWorktreesRoot,
  listGitWorktrees,
  createGitWorktree,
  inspectWorktreeSafety,
  removeGitWorktree,
  pruneGitWorktrees,
  mergeGitWorktree,
  sameWorktreePath,
} from '../worktree-service.mjs'
import { readWorktreeSettings } from '../worktree-settings.mjs'
import {
  listRemoteGitWorktrees,
  createRemoteGitWorktree,
  inspectRemoteWorktreeSafety,
  removeRemoteGitWorktree,
  pruneRemoteGitWorktrees,
  mergeRemoteGitWorktree,
} from '../ssh/remote-worktree.mjs'

async function collectProjectWorktreeSessions(projectId) {
  const bySessionId = new Map()
  try {
    const [{ readStore }, { agentSessions }] = await Promise.all([
      import('../storage.mjs'),
      import('../agent-session-store.mjs'),
    ])
    try {
      const metadataStore = await readStore('sessions-metadata')
      for (const [id, meta] of Object.entries(metadataStore || {})) {
        if (!meta || meta.archivedAt) continue
        if (meta.projectId !== projectId || !meta.worktree?.path) continue
        bySessionId.set(id, {
          id,
          title: meta.title || 'New chat',
          status: meta.taskStatus || 'idle',
          lastModified: meta.lastModified || meta.createdAt || '',
          worktreePath: meta.worktree.path,
        })
      }
    } catch {
      // ignore storage read error
    }

    for (const [id, session] of agentSessions.entries()) {
      if (session.projectId !== projectId || !session.worktree?.path) continue
      bySessionId.set(id, {
        id,
        title: session.title || 'New chat',
        status: session.status || 'idle',
        lastModified: session.lastModified || session.createdAt || '',
        worktreePath: session.worktree.path,
      })
    }
  } catch {
    // ignore in minimal test harnesses
  }
  return [...bySessionId.values()]
}

async function notifyWorktreeSessionsMissing(worktreePath) {
  try {
    const { markWorktreeSessionsMissing } = await import('../agent-session-lifecycle.mjs')
    markWorktreeSessionsMissing(worktreePath)
  } catch {
    // ignore in minimal test harnesses
  }
}

function sendWorktreeStructuredError(res, error) {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500
  const payload = {
    error: error?.message || 'Worktree operation failed',
    ...(error?.errorCode ? { code: error.errorCode } : {}),
    ...(typeof error?.dirtyCount === 'number' ? { dirtyCount: error.dirtyCount } : {}),
    ...(typeof error?.unmergedCommits === 'number' ? { unmergedCommits: error.unmergedCommits } : {}),
    ...(typeof error?.branch === 'string' ? { branch: error.branch } : {}),
    ...(Array.isArray(error?.conflicts) ? { conflicts: error.conflicts } : {}),
    ...(typeof error?.existingPath === 'string' ? { existingPath: error.existingPath } : {}),
  }
  sendJson(res, statusCode, payload)
}

async function handleGitWorktreesList(req, res, url) {
  const projectId = url.searchParams.get('projectId')
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const context = await projectContextFromId(projectId)
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    const result = context.isRemote
      ? await listRemoteGitWorktrees(context, { signal })
      : await listGitWorktrees(context.workspaceRoot, { signal })
    const sessions = result.isGitRepository ? await collectProjectWorktreeSessions(projectId) : []
    const worktrees = result.worktrees.map((wt) => ({
      ...wt,
      sessions: sessions
        .filter((s) => (context.isRemote ? s.worktreePath === wt.path : sameWorktreePath(s.worktreePath, wt.path)))
        .map(({ worktreePath: _wp, ...rest }) => rest)
        .sort((a, b) => String(b.lastModified || '').localeCompare(String(a.lastModified || ''))),
    }))
    sendJson(res, 200, { ...result, worktrees })
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitWorktreeSafety(req, res, url) {
  const projectId = url.searchParams.get('projectId')
  const worktreePath = url.searchParams.get('worktreePath')
  if (!projectId || !worktreePath) {
    sendJson(res, 400, { error: 'projectId and worktreePath are required' })
    return
  }
  const context = await projectContextFromId(projectId)
  try {
    const safety = context.isRemote
      ? await inspectRemoteWorktreeSafety(context, worktreePath, url.searchParams.get('baseBranch') || undefined)
      : await inspectWorktreeSafety(
          context.workspaceRoot,
          worktreePath,
          url.searchParams.get('baseBranch') || undefined,
        )
    sendJson(res, 200, safety)
  } catch (error) {
    sendWorktreeStructuredError(res, error)
  }
}

async function handleGitWorktreeCreate(req, res) {
  const body = await readJsonBody(req, 64 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId) {
    sendJson(res, 400, { error: 'projectId is required' })
    return
  }
  const context = await projectContextFromId(projectId)
  try {
    const created = context.isRemote
      ? await createRemoteGitWorktree(context, {
          branch: body?.branch,
          baseBranch: body?.baseBranch,
        })
      : await createGitWorktree(context.project, {
          branch: body?.branch,
          baseBranch: body?.baseBranch,
          copyIgnoredFiles: body?.copyIgnoredFiles,
          setupCommand: body?.setupCommand,
        })
    sendJson(res, 201, created)
  } catch (error) {
    sendWorktreeStructuredError(res, error)
  }
}

async function handleGitWorktreeRemove(req, res) {
  const body = await readJsonBody(req, 64 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : ''
  if (!projectId || !worktreePath) {
    sendJson(res, 400, { error: 'projectId and worktreePath are required' })
    return
  }
  const context = await projectContextFromId(projectId)
  try {
    const result = context.isRemote
      ? await removeRemoteGitWorktree(context, worktreePath, {
          force: body?.force === true,
          deleteBranch: body?.deleteBranch === true,
          baseBranch: typeof body?.baseBranch === 'string' ? body.baseBranch : undefined,
        })
      : await removeGitWorktree(context.workspaceRoot, worktreePath, {
          force: body?.force === true,
          deleteBranch: body?.deleteBranch === true,
          baseBranch: typeof body?.baseBranch === 'string' ? body.baseBranch : undefined,
        })
    await notifyWorktreeSessionsMissing(result.removedPath)
    sendJson(res, 200, result)
  } catch (error) {
    sendWorktreeStructuredError(res, error)
  }
}

async function handleGitWorktreeMerge(req, res) {
  const body = await readJsonBody(req, 64 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : ''
  if (!projectId || !worktreePath) {
    sendJson(res, 400, { error: 'projectId and worktreePath are required' })
    return
  }
  const context = await projectContextFromId(projectId)
  try {
    const result = context.isRemote
      ? await mergeRemoteGitWorktree(context, worktreePath, {
          targetBranch: body?.targetBranch,
          strategy: body?.strategy === 'squash' ? 'squash' : 'merge',
          commitMessage: body?.commitMessage,
          removeAfter: body?.removeAfter === true,
          deleteBranchAfter: body?.deleteBranchAfter === true,
        })
      : await mergeGitWorktree(context.workspaceRoot, worktreePath, {
          targetBranch: body?.targetBranch,
          strategy: body?.strategy === 'squash' ? 'squash' : 'merge',
          commitMessage: body?.commitMessage,
          removeAfter: body?.removeAfter === true,
          deleteBranchAfter: body?.deleteBranchAfter === true,
        })
    if (result.removedWorktree) {
      await notifyWorktreeSessionsMissing(worktreePath)
    }
    sendJson(res, 200, result)
  } catch (error) {
    sendWorktreeStructuredError(res, error)
  }
}

async function handleGitWorktreePrune(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId) {
    sendJson(res, 400, { error: 'projectId is required' })
    return
  }
  const context = await projectContextFromId(projectId)
  try {
    const result = context.isRemote
      ? await pruneRemoteGitWorktrees(context)
      : await pruneGitWorktrees(context.workspaceRoot)
    sendJson(res, 200, result)
  } catch (error) {
    sendWorktreeStructuredError(res, error)
  }
}

async function handleGitWorktreeRootInfo(_req, res, requestContext) {
  const settings = await readWorktreeSettings()
  const defaultRoot = getWorktreesRoot()
  const configuredRoot = settings.rootDir
  const effectiveRoot = resolveWorktreesRoot(configuredRoot)
  sendJson(res, 200, {
    defaultRoot,
    configuredRoot,
    effectiveRoot,
    isLocalRequest: requestContext?.isLocalRequest === true,
  })
}

async function handleGitWorktreeOpenRoot(_req, res, requestContext) {
  if (requestContext?.isLocalRequest !== true) {
    sendJson(res, 403, { error: 'Opening directories is only allowed from this computer' })
    return
  }
  const settings = await readWorktreeSettings()
  const effectiveRoot = resolveWorktreesRoot(settings.rootDir)
  await fs.mkdir(effectiveRoot, { recursive: true })
  await openPathInFileManager(effectiveRoot)
  sendJson(res, 200, { ok: true, path: effectiveRoot })
}

export async function handleGitWorktreeRoutes(req, res, url, requestContext = {}) {
  if (req.method === 'GET' && url.pathname === '/api/git/worktrees/root') {
    await handleGitWorktreeRootInfo(req, res, requestContext)
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/git/worktrees/open-root') {
    await handleGitWorktreeOpenRoot(req, res, requestContext)
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/git/worktrees') {
    await handleGitWorktreesList(req, res, url)
    return true
  }
  if (req.method === 'GET' && url.pathname === '/api/git/worktrees/safety') {
    await handleGitWorktreeSafety(req, res, url)
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/git/worktrees') {
    await handleGitWorktreeCreate(req, res)
    return true
  }
  if (req.method === 'DELETE' && url.pathname === '/api/git/worktrees') {
    await handleGitWorktreeRemove(req, res)
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/git/worktrees/merge') {
    await handleGitWorktreeMerge(req, res)
    return true
  }
  if (req.method === 'POST' && url.pathname === '/api/git/worktrees/prune') {
    await handleGitWorktreePrune(req, res)
    return true
  }
  return false
}
