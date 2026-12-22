import { resolveWorkspaceContext } from '../worktree-service.mjs'
import { handleGitWorktreeRoutes } from './workspace-worktree-routes.mjs'
import {
  resolveWorkspacePath,
  assertSafeWorkspacePath,
} from '../utils/workspace.mjs'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { resolveModelBinding } from '../model-catalog.mjs'
import { createRequestAbortState, isAbortError } from './workspace-request-control.mjs'
import {
  invalidateGitStatusInFlight,
  listGitStatus,
  listGitBranches,
  listGitLog,
  getGitCommitDetail,
  getGitCommitFileDiff,
  isGitRepository,
  assertValidBranchName,
  git,
  runWithGitBackend,
  readGitFile,
  generateGitCommitMessage,
  stageGitPath,
  stageAllGitChanges,
  unstageGitPath,
  unstageAllGitChanges,
  restoreGitPath,
  restoreGitPaths,
  restoreAllGitChanges,
  fetchGitRemote,
  pullGitBranch,
  commitGitChanges,
  pushGitBranch,
  commitAndPushGitChanges,
} from './workspace-git-service.mjs'
import {
  languageFromPath,
  readWorkspaceTextFile,
} from './workspace-file-service.mjs'
import { executionTargetFromSearchParams } from './workspace-remote-service.mjs'

async function projectContextFromUrl(url) {
  const projectId = url.searchParams.get('projectId')
  const executionTarget = executionTargetFromSearchParams(url.searchParams)
  if (!projectId && !executionTarget) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = url.searchParams.get('worktreePath') || undefined
  return resolveWorkspaceContext(projectId || 'default', worktreePath, { executionTarget })
}

async function handleGitStatus(req, res, url) {
  const context = await projectContextFromUrl(url)
  const includeFileStats = url.searchParams.get('light') !== '1'
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await runWithGitBackend(context.backend, () => listGitStatus(context, { includeFileStats, signal })))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitBranches(req, res, url) {
  const context = await projectContextFromUrl(url)
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await runWithGitBackend(context.backend, () => listGitBranches(context, { signal })))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitLog(req, res, url) {
  const context = await projectContextFromUrl(url)
  const { signal, dispose } = createRequestAbortState(req, res)
  const options = {
    signal,
    branch: url.searchParams.get('branch') || undefined,
    author: url.searchParams.get('author') || undefined,
    search: url.searchParams.get('search') || undefined,
    skip: url.searchParams.get('skip') || undefined,
    limit: url.searchParams.get('limit') || undefined,
  }
  try {
    sendJson(res, 200, await runWithGitBackend(context.backend, () => listGitLog(context, options)))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitCommitDetail(req, res, url) {
  const context = await projectContextFromUrl(url)
  const hash = url.searchParams.get('hash') || ''
  if (!hash) {
    const error = new Error('hash is required')
    error.statusCode = 400
    throw error
  }
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await runWithGitBackend(context.backend, () => getGitCommitDetail(context, hash, { signal })))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitCommitFileDiff(req, res, url) {
  const context = await projectContextFromUrl(url)
  const hash = url.searchParams.get('hash') || ''
  const relativePath = url.searchParams.get('path') || ''
  if (!hash || !relativePath) {
    const error = new Error('hash and path are required')
    error.statusCode = 400
    throw error
  }
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await runWithGitBackend(context.backend, () => getGitCommitFileDiff(context, hash, relativePath, { signal })))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleGitCheckout(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId && !body?.executionTarget) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = await resolveWorkspaceContext(projectId || 'default', worktreePath, { executionTarget: body?.executionTarget })
  await runWithGitBackend(context.backend, async () => {
    if (!(await isGitRepository(context.workspaceRoot))) {
      const error = new Error('This project is not a Git repository')
      error.statusCode = 400
      throw error
    }
    const branch = await assertValidBranchName(context.workspaceRoot, body?.branch)
    await git(['checkout', branch], context.workspaceRoot)
    invalidateGitStatusInFlight(context.workspaceRoot)
    sendJson(res, 200, await listGitStatus(context))
  })
}

async function handleGitCreateBranch(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId && !body?.executionTarget) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = await resolveWorkspaceContext(projectId || 'default', worktreePath, { executionTarget: body?.executionTarget })
  await runWithGitBackend(context.backend, async () => {
    if (!(await isGitRepository(context.workspaceRoot))) {
      const error = new Error('This project is not a Git repository')
      error.statusCode = 400
      throw error
    }
    const branch = await assertValidBranchName(context.workspaceRoot, body?.branch)
    await git(['checkout', '-b', branch], context.workspaceRoot)
    invalidateGitStatusInFlight(context.workspaceRoot)
    sendJson(res, 200, await listGitStatus(context))
  })
}

async function handleGitFileDiff(req, res, url) {
  const context = await projectContextFromUrl(url)
  const relativePath = url.searchParams.get('path') || ''
  if (!relativePath) {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }

  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    await runWithGitBackend(context.backend, async () => {
      const statusPayload = await listGitStatus(context, { signal })
      if (!statusPayload.isGitRepository) {
        const error = new Error('This project is not a Git repository')
        error.statusCode = 400
        throw error
      }
      const changedFile = statusPayload.files.find((file) => file.path === relativePath)
      if (!changedFile) {
        const error = new Error('File has no working tree changes')
        error.statusCode = 404
        throw error
      }

      const newRelativePath = changedFile.path
      const oldRelativePath = changedFile.oldPath || changedFile.path
      let oldContent = ''
      let newContent = ''

      if (changedFile.status !== 'added' && changedFile.status !== 'untracked') {
        const oldFile = resolveWorkspacePath(oldRelativePath, context)
        await assertSafeWorkspacePath(oldFile, context, { ignoreMissing: true })
        oldContent = await readGitFile(context.workspaceRoot, 'HEAD', oldRelativePath, signal)
      }
      if (changedFile.status !== 'deleted') {
        newContent = (await readWorkspaceTextFile(context, newRelativePath)).content
      }

      sendJson(res, 200, {
        path: newRelativePath,
        oldPath: changedFile.oldPath,
        status: changedFile.status,
        oldContent,
        newContent,
        language: languageFromPath(newRelativePath),
      })
    })
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function contextFromGitBody(req) {
  const body = await readJsonBody(req, 1024 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId && !body?.executionTarget) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  return { context: await resolveWorkspaceContext(projectId || 'default', worktreePath, { executionTarget: body?.executionTarget }), body }
}

async function handleGitGenerateCommitMessage(req, res, requestContext = {}) {
  const { context, body } = await contextFromGitBody(req)
  const binding = await resolveModelBinding(body, { context: requestContext, legacySnapshot: body?.model })
  const options = Array.isArray(body?.paths) ? { paths: body.paths } : undefined
  const message = await runWithGitBackend(context.backend, () => generateGitCommitMessage(context, binding.model, body?.thinkingLevel, Boolean(body?.includeUnstaged), options))
  sendJson(res, 200, { message })
}

async function handleGitStage(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => stageGitPath(context, body?.path)))
}

async function handleGitStageAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => stageAllGitChanges(context)))
}

async function handleGitUnstage(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => unstageGitPath(context, body?.path)))
}

async function handleGitUnstageAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => unstageAllGitChanges(context)))
}

async function handleGitRestore(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => restoreGitPath(context, body?.path)))
}

async function handleGitRestorePaths(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => restoreGitPaths(context, body?.paths)))
}

async function handleGitRestoreAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => restoreAllGitChanges(context)))
}

async function handleGitFetch(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => fetchGitRemote(context)))
}

async function handleGitPull(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => pullGitBranch(context)))
}

async function handleGitCommit(req, res) {
  const { context, body } = await contextFromGitBody(req)
  const options = {
    ...(Array.isArray(body?.paths) ? { paths: body.paths } : {}),
    ...(body?.amend ? { amend: true } : {}),
  }
  sendJson(res, 200, await runWithGitBackend(context.backend, () => commitGitChanges(context, body?.message, Boolean(body?.includeUnstaged), options)))
}

async function handleGitPush(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await runWithGitBackend(context.backend, () => pushGitBranch(context)))
}

async function handleGitCommitAndPush(req, res) {
  const { context, body } = await contextFromGitBody(req)
  const options = {
    ...(Array.isArray(body?.paths) ? { paths: body.paths } : {}),
    ...(body?.amend ? { amend: true } : {}),
  }
  sendJson(res, 200, await runWithGitBackend(context.backend, () => commitAndPushGitChanges(context, body?.message, Boolean(body?.includeUnstaged), options)))
}

export async function handleGitApi(req, res, url, requestContext = {}) {
  if (req.method === 'GET' && url.pathname === '/api/git/status') {
    await handleGitStatus(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/git/branches') {
    await handleGitBranches(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/git/log') {
    await handleGitLog(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/git/commit-detail') {
    await handleGitCommitDetail(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/git/commit-file-diff') {
    await handleGitCommitFileDiff(req, res, url)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/checkout') {
    await handleGitCheckout(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/create-branch') {
    await handleGitCreateBranch(req, res)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/git/file-diff') {
    await handleGitFileDiff(req, res, url)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/generate-commit-message') {
    await handleGitGenerateCommitMessage(req, res, requestContext)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/stage') {
    await handleGitStage(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/stage-all') {
    await handleGitStageAll(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/unstage') {
    await handleGitUnstage(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/unstage-all') {
    await handleGitUnstageAll(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/restore') {
    await handleGitRestore(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/restore-paths') {
    await handleGitRestorePaths(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/restore-all') {
    await handleGitRestoreAll(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/fetch') {
    await handleGitFetch(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/pull') {
    await handleGitPull(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/commit') {
    await handleGitCommit(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/push') {
    await handleGitPush(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/git/commit-and-push') {
    await handleGitCommitAndPush(req, res)
    return
  }
  if (await handleGitWorktreeRoutes(req, res, url, requestContext)) {
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
