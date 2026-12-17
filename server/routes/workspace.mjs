import { projectContextFromId, registeredProjectContextFromId } from '../project-config.mjs'
import { resolveWorkspaceContext } from '../worktree-service.mjs'
import {
  resolveWorkspacePath,
  assertSafeWorkspacePath,
  toWorkspaceRelative,
} from '../utils/workspace.mjs'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { promises as fs } from 'node:fs'
import { logger } from '../utils/logger.mjs'
import { createRequestAbortState, isAbortError } from './workspace-request-control.mjs'
import { sendPresentationAttachment } from './workspace-presentation-service.mjs'
import { isAuthenticatedAppClient } from '../access-policy.mjs'
import { executionTargetFromSearchParams } from './workspace-remote-service.mjs'
import {
  listWorkspaceChildren,
  searchWorkspace,
  listWorkspaceMentionChildren,
} from './workspace-browser-service.mjs'
import {
  statWorkspaceTextFile,
  languageFromPath,
  readWorkspaceTextFile,
  createWorkspacePreviewError,
  inspectWorkspacePreviewFile,
  buildPreviewEtag,
  ifNoneMatchSatisfied,
  workspaceFileIssueFromError,
  workspacePreviewIssueFromError,
  openWorkspaceExternalPath,
} from './workspace-file-service.mjs'
export { isAbortError, createRequestAbortState } from './workspace-request-control.mjs'
export { git, listGitStatus, commitAndPushGitChanges } from './workspace-git-service.mjs'
export {
  compareWorkspaceEntries,
  listWorkspaceChildren,
  readValidatedWorkspaceSearchDirectory,
  searchWorkspace,
  listWorkspaceMentionChildren,
  searchWorkspaceMentions,
} from './workspace-browser-service.mjs'
export {
  workspacePreviewIssueFromError,
  inspectWorkspacePreviewFile,
  buildPreviewEtag,
  openWorkspaceExternalPath,
} from './workspace-file-service.mjs'
export { handleGitApi } from './workspace-git-routes.mjs'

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

async function handleWorkspaceChildren(req, res, url) {
  const context = await projectContextFromUrl(url)
  sendJson(res, 200, await listWorkspaceChildren(context, url.searchParams.get('path') || '.', {
    limit: url.searchParams.get('limit'),
    cursor: url.searchParams.get('cursor') || '',
  }))
}

async function handleWorkspaceSearch(req, res, url) {
  const context = await projectContextFromUrl(url)
  const { signal, dispose } = createRequestAbortState(req, res)
  try {
    sendJson(res, 200, await searchWorkspace(context, url.searchParams.get('query') || '', {
      limit: url.searchParams.get('limit'),
      signal,
    }))
  } catch (error) {
    if (isAbortError(error)) return
    throw error
  } finally {
    dispose()
  }
}

async function handleWorkspaceMentionChildren(req, res, url) {
  const projectId = url.searchParams.get('projectId')
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = url.searchParams.get('worktreePath') || undefined
  const context = worktreePath
    ? await resolveWorkspaceContext(projectId, worktreePath)
    : await registeredProjectContextFromId(projectId)
  sendJson(res, 200, await listWorkspaceMentionChildren(context, url.searchParams.get('path') || '.'))
}

async function handleWorkspaceFile(req, res, url) {
  const context = await projectContextFromUrl(url)
  const relativePath = url.searchParams.get('path') || ''
  if (!relativePath) {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }
  if (url.searchParams.get('meta') === '1') {
    const info = await statWorkspaceTextFile(context, relativePath)
    sendJson(res, 200, {
      path: info.path,
      size: info.size,
      mtimeMs: info.mtimeMs,
      language: languageFromPath(info.path),
      readonly: true,
    })
    return
  }
  const file = await readWorkspaceTextFile(context, relativePath)
  sendJson(res, 200, {
    ...file,
    language: languageFromPath(file.path),
    readonly: true,
  })
}

async function handleWorkspacePreview(req, res, url) {
  let relativePath = ''
  try {
    const prefix = '/api/workspace/preview/'
    const tail = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : ''
    const slashIndex = tail.indexOf('/')
    if (slashIndex <= 0) {
      throw createWorkspacePreviewError('projectId and path are required', 400, 'PREVIEW_INVALID_PATH')
    }

    const projectId = decodeURIComponent(tail.slice(0, slashIndex))
    relativePath = decodeURIComponent(tail.slice(slashIndex + 1))
    if (!projectId || !relativePath) {
      throw createWorkspacePreviewError('projectId and path are required', 400, 'PREVIEW_INVALID_PATH')
    }

    const worktreePath = url.searchParams.get('worktreePath') || undefined
    const executionTarget = executionTargetFromSearchParams(url.searchParams)
    const context = await resolveWorkspaceContext(projectId, worktreePath, { executionTarget })
    const preview = await inspectWorkspacePreviewFile(context, relativePath)
    const etag = buildPreviewEtag(preview.stat)
    if (url.searchParams.get('__quickforge_check') === '1') {
      sendJson(res, 200, {
        ok: true,
        path: relativePath,
        size: preview.stat.size,
        mtimeMs: preview.stat.mtimeMs,
        contentType: preview.contentType,
      })
      return
    }

    const ifNoneMatch = req.headers?.['if-none-match']
    if (typeof ifNoneMatch === 'string' && ifNoneMatchSatisfied(ifNoneMatch, etag)) {
      res.writeHead(304, {
        etag,
        'cache-control': 'private, no-cache',
        'x-content-type-options': 'nosniff',
      })
      res.end()
      return
    }

    let buffer
    try {
      buffer = typeof preview.readBuffer === 'function'
        ? await preview.readBuffer()
        : await fs.readFile(preview.file)
    } catch (error) {
      throw workspaceFileIssueFromError(error)
    }
    res.writeHead(200, {
      'content-type': preview.contentType,
      'content-length': String(buffer.length),
      'cache-control': 'private, no-cache',
      etag,
      'x-content-type-options': 'nosniff',
    })
    res.end(buffer)
  } catch (error) {
    const issue = workspacePreviewIssueFromError(error, relativePath)
    if (issue.status >= 500) logger.error('Workspace preview failed', { error: issue.payload.error, path: relativePath })
    sendJson(res, issue.status, issue.payload)
  }
}

async function handleWorkspaceResolvePath(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  const inputPath = typeof body?.path === 'string' ? body.path.trim() : ''

  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  if (!inputPath) {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }

  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = await resolveWorkspaceContext(projectId, worktreePath, { executionTarget: body?.executionTarget })
  const file = resolveWorkspacePath(inputPath, context)
  let isFile
  try {
    if (context?.backend?.isRemote) {
      const stat = await context.backend.stat(file)
      isFile = Boolean(stat.isFile)
    } else {
      await assertSafeWorkspacePath(file, context)
      const stat = await fs.stat(file)
      isFile = stat.isFile()
    }
  } catch (error) {
    throw workspaceFileIssueFromError(error)
  }
  if (!isFile) {
    const error = new Error('Path is not a file')
    error.statusCode = 400
    throw error
  }

  sendJson(res, 200, {
    relativePath: toWorkspaceRelative(file, context),
    exists: true,
    isDirectory: false,
  })
}

async function handleWorkspaceOpenExternal(req, res) {
  const body = await readJsonBody(req, 16 * 1024)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId) {
    const error = new Error('projectId is required')
    error.statusCode = 400
    throw error
  }
  const worktreePath = typeof body?.worktreePath === 'string' ? body.worktreePath : undefined
  const context = worktreePath
    ? await resolveWorkspaceContext(projectId, worktreePath)
    : (body?.target === 'presentation' ? await registeredProjectContextFromId(projectId) : await projectContextFromId(projectId))
  sendJson(res, 200, await openWorkspaceExternalPath(context, body?.path, body?.target))
}

export async function handleWorkspaceApi(req, res, url, requestContext = {}) {
  if (req.method === 'GET' && url.pathname === '/api/workspace/children') {
    await handleWorkspaceChildren(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/workspace/search') {
    await handleWorkspaceSearch(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/workspace/mention-children') {
    await handleWorkspaceMentionChildren(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/workspace/file') {
    await handleWorkspaceFile(req, res, url)
    return
  }
  if (req.method === 'GET' && url.pathname === '/api/workspace/presentation-download') {
    if (!isAuthenticatedAppClient(requestContext)) throw Object.assign(new Error('Access denied'), { statusCode: 403 })
    const context = await registeredProjectContextFromId(url.searchParams.get('projectId'))
    await sendPresentationAttachment(res, context, url.searchParams.get('path'))
    return
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/workspace/preview/')) {
    await handleWorkspacePreview(req, res, url)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/workspace/resolve-path') {
    await handleWorkspaceResolvePath(req, res)
    return
  }
  if (req.method === 'POST' && url.pathname === '/api/workspace/open-external') {
    if (requestContext.isLocalRequest !== true) {
      const error = new Error('Opening applications is only allowed from this computer')
      error.statusCode = 403
      throw error
    }
    await handleWorkspaceOpenExternal(req, res)
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
