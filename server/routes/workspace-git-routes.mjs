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
  isGitRepository,
  assertValidBranchName,
  git,
  readGitFile,
  generateGitCommitMessage,
  stageGitPath,
  stageAllGitChanges,
  unstageGitPath,
  unstageAllGitChanges,
  restoreGitPath,
  restoreAllGitChanges,
  commitGitChanges,
  pushGitBranch,
  commitAndPushGitChanges,
} from './workspace-git-service.mjs'
import {
  languageFromPath,
  readWorkspaceTextFile,
} from './workspace-file-service.mjs'

async function projectContextFromUrl(url) {
  const projectId = url.searchParams.get('projectId')
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = url.searchParams.get('worktreePath') || undefined
  return resolveWorkspaceContext(projectId, worktreePath)
}

async function handleGitStatus(req, res, url) {
  const context = await projectContextFromUrl(url)
  const includeFileStats = url.searchParams.get('light') !== '1'
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await listGitStatus(context, { includeFileStats, signal }))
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
    sendJson(res, 200, await listGitBranches(context, { signal }))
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
  try {
    sendJson(res, 200, await listGitLog(context, { signal }))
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
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = await resolveWorkspaceContext(projectId, worktreePath)
  if (!(await isGitRepository(context.workspaceRoot))) {
    const error = new Error('This project is not a Git repository')
    error.statusCode = 400
    throw error
  }
  const branch = await assertValidBranchName(context.workspaceRoot, body?.branch)
  await git(['checkout', branch], context.workspaceRoot)
  invalidateGitStatusInFlight(context.workspaceRoot)
  sendJson(res, 200, await listGitStatus(context))
}

async function handleGitCreateBranch(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = await resolveWorkspaceContext(projectId, worktreePath)
  if (!(await isGitRepository(context.workspaceRoot))) {
    const error = new Error('This project is not a Git repository')
    error.statusCode = 400
    throw error
  }
  const branch = await assertValidBranchName(context.workspaceRoot, body?.branch)
  await git(['checkout', '-b', branch], context.workspaceRoot)
  invalidateGitStatusInFlight(context.workspaceRoot)
  sendJson(res, 200, await listGitStatus(context))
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
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  return { context: await resolveWorkspaceContext(projectId, worktreePath), body }
}

async function handleGitGenerateCommitMessage(req, res, requestContext = {}) {
  const { context, body } = await contextFromGitBody(req)
  const binding = await resolveModelBinding(body, { context: requestContext, legacySnapshot: body?.model })
  const message = await generateGitCommitMessage(context, binding.model, body?.thinkingLevel, Boolean(body?.includeUnstaged))
  sendJson(res, 200, { message })
}

async function handleGitStage(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await stageGitPath(context, body?.path))
}

async function handleGitStageAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await stageAllGitChanges(context))
}

async function handleGitUnstage(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await unstageGitPath(context, body?.path))
}

async function handleGitUnstageAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await unstageAllGitChanges(context))
}

async function handleGitRestore(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await restoreGitPath(context, body?.path))
}

async function handleGitRestoreAll(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await restoreAllGitChanges(context))
}

async function handleGitCommit(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await commitGitChanges(context, body?.message, Boolean(body?.includeUnstaged)))
}

async function handleGitPush(req, res) {
  const { context } = await contextFromGitBody(req)
  sendJson(res, 200, await pushGitBranch(context))
}

async function handleGitCommitAndPush(req, res) {
  const { context, body } = await contextFromGitBody(req)
  sendJson(res, 200, await commitAndPushGitChanges(context, body?.message, Boolean(body?.includeUnstaged)))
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
  if (req.method === 'POST' && url.pathname === '/api/git/restore-all') {
    await handleGitRestoreAll(req, res)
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
