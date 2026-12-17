import path from 'node:path'
import { WebSocketServer } from 'ws'
import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { projectContextFromId, readProjectConfig, getActiveProject, resolveTerminalShellProfile } from '../project-config.mjs'
import { resolveWorkspaceContext, sameWorktreePath } from '../worktree-service.mjs'
import { resolveRemoteWorkspaceContext, normalizeExecutionTarget } from '../workspace-backend/index.mjs'
import { getWorkspaceRoot, assertDirectory } from '../utils/workspace.mjs'
import {
  attachTerminalClient,
  createTerminalSession,
  destroyTerminalSession,
  listTerminalSessions,
  platformInfo,
  terminalCapabilities,
  writeTerminalInput,
} from '../terminal/terminal-manager.mjs'

const wsServer = new WebSocketServer({ noServer: true })

function error(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

async function assertLocalTerminalRequest(req, isLocalRequest, options = {}) {
  if (!isLocalRequest) throw error('Terminal is only available from localhost', 403)
  if (options.allowWithoutLocalPty === true) return
  const capabilities = await terminalCapabilities()
  if (!capabilities.enabled) throw error(capabilities.reason || 'Terminal is disabled', 403)
}

async function resolveTerminalCwd(projectId, worktreePath, executionTarget) {
  const normalizedTarget = normalizeExecutionTarget(executionTarget)
  if (normalizedTarget) {
    const base = projectId ? await resolveWorkspaceContext(projectId, worktreePath).catch(() => null) : null
    const remoteContext = await resolveRemoteWorkspaceContext(base || {}, normalizedTarget)
    return {
      cwd: remoteContext.workspaceRoot,
      projectId: remoteContext.project?.id || projectId || null,
      remoteBackend: remoteContext.backend,
      remote: remoteContext.remote,
    }
  }
  if (projectId) {
    const context = await resolveWorkspaceContext(projectId, worktreePath)
    return {
      cwd: context.workspaceRoot,
      projectId: context.project.id,
      remoteBackend: context.backend?.isRemote ? context.backend : null,
      remote: context.remote || null,
    }
  }

  const config = await readProjectConfig()
  const activeProject = getActiveProject(config)
  if (activeProject?.id) {
    const context = await projectContextFromId(activeProject.id)
    return {
      cwd: context.workspaceRoot,
      projectId: context.project.id,
      remoteBackend: context.backend?.isRemote ? context.backend : null,
      remote: context.remote || null,
    }
  }

  const workspaceRoot = path.resolve(getWorkspaceRoot() || process.cwd())
  await assertDirectory(workspaceRoot)
  return { cwd: workspaceRoot, projectId: null, remoteBackend: null, remote: null }
}

function sessionIdFromPath(pathname) {
  const match = pathname.match(/^\/api\/terminal\/sessions\/([^/]+)$/)
  return match ? decodeSegment(match[1]) : null
}

function inputSessionIdFromPath(pathname) {
  const match = pathname.match(/^\/api\/terminal\/sessions\/([^/]+)\/input$/)
  return match ? decodeSegment(match[1]) : null
}

export async function handleTerminalApi(req, res, url, options = {}) {
  if (req.method === 'POST' && url.pathname === '/api/terminal/sessions') {
    if (!options.isLocalRequest) throw error('Terminal is only available from localhost', 403)
    const body = await readJsonBody(req, 16 * 1024) || {}
    const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null
    const worktreePath = typeof body.worktreePath === 'string' && body.worktreePath.trim() ? body.worktreePath.trim() : undefined
    const executionTarget = body.executionTarget || (body.sshHostId && body.remotePath ? { type: 'ssh', hostId: body.sshHostId, remotePath: body.remotePath } : null)
    const { cwd, projectId: resolvedProjectId, remoteBackend, remote } = await resolveTerminalCwd(projectId, worktreePath, executionTarget)
    if (!remoteBackend) {
      await assertLocalTerminalRequest(req, options.isLocalRequest)
    }
    const shellProfileId = typeof body.shellProfileId === 'string' ? body.shellProfileId : undefined
    const profile = remoteBackend ? null : await resolveTerminalShellProfile(shellProfileId)
    const session = await createTerminalSession({
      cwd,
      projectId: resolvedProjectId,
      name: typeof body.name === 'string' ? body.name : undefined,
      cols: Number(body.cols) || 120,
      rows: Number(body.rows) || 30,
      shellProfileId: profile?.id,
      shellProfileName: profile?.name,
      ...(remoteBackend ? { remoteBackend, remote } : {}),
    })
    sendJson(res, 201, session)
    return
  }

  await assertLocalTerminalRequest(req, options.isLocalRequest)

  if (req.method === 'GET' && url.pathname === '/api/terminal/capabilities') {
    sendJson(res, 200, { ...await terminalCapabilities(), ...await platformInfo() }, 'private, max-age=300')
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/terminal/sessions') {
    const projectId = url.searchParams.get('projectId') || undefined
    const worktreePath = url.searchParams.get('worktreePath') || undefined
    let list = listTerminalSessions(projectId)
    if (worktreePath) {
      list = list.filter((item) => sameWorktreePath(item.cwd, worktreePath))
    }
    sendJson(res, 200, { sessions: list })
    return
  }

  const inputSessionId = inputSessionIdFromPath(url.pathname)
  if ((req.method === 'POST' || req.method === 'PUT') && inputSessionId) {
    const body = await readJsonBody(req, 256 * 1024) || {}
    if (typeof body.data !== 'string') throw error('Terminal input data is required', 400)
    writeTerminalInput(inputSessionId, body.data)
    sendJson(res, 200, { ok: true })
    return
  }

  const sessionId = sessionIdFromPath(url.pathname)
  if (sessionId) {
    if (req.method === 'POST' || req.method === 'PUT') {
      const body = await readJsonBody(req, 256 * 1024) || {}
      if (typeof body.data !== 'string') throw error('Terminal input data is required', 400)
      writeTerminalInput(sessionId, body.data)
      sendJson(res, 200, { ok: true })
      return
    }

    if (req.method === 'DELETE') {
      destroyTerminalSession(sessionId)
      sendJson(res, 200, { ok: true })
      return
    }
  }

  throw error('Not found', 404)
}

export function handleTerminalUpgrade(req, socket, head, url, options = {}) {
  void handleTerminalUpgradeAsync(req, socket, head, url, options)
}

async function handleTerminalUpgradeAsync(req, socket, head, url, options = {}) {
  let socketFailed = false
  const onSocketError = () => {
    socketFailed = true
    if (!socket.destroyed) {
      socket.destroy?.()
    }
  }
  socket.on?.('error', onSocketError)

  try {
    const match = url.pathname.match(/^\/api\/terminal\/sessions\/([^/]+)\/ws$/)
    const sessionId = match ? decodeSegment(match[1]) : null
    const isRemoteSession = Boolean(
      sessionId
      && typeof listTerminalSessions === 'function'
      && listTerminalSessions()?.some?.((item) => item?.id === sessionId && item?.remote),
    )
    await assertLocalTerminalRequest(req, options.isLocalRequest, { allowWithoutLocalPty: isRemoteSession })
    if (socketFailed || socket.destroyed) return

    if (!match) throw error('Not found', 404)
    if (socketFailed || socket.destroyed) return

    wsServer.handleUpgrade(req, socket, head, (ws) => {
      if (typeof socket.off === 'function') socket.off('error', onSocketError)
      else socket.removeListener?.('error', onSocketError)
      ws.on('error', () => undefined)
      try {
        attachTerminalClient(sessionId, ws)
      } catch (err) {
        try {
          ws.send(JSON.stringify({
            type: 'error',
            code: err?.statusCode === 404 ? 'SESSION_NOT_FOUND' : 'TERMINAL_CONNECTION_FAILED',
            message: err?.message || 'Terminal connection failed',
            retryable: err?.statusCode !== 404,
          }), () => ws.close())
        } catch {
          ws.close()
        }
      }
    })
  } catch (err) {
    if (!socketFailed && !socket.destroyed) {
      try {
        socket.write(`HTTP/1.1 ${err.statusCode || 500} ${err.message || 'Terminal upgrade failed'}\r\n\r\n`)
      } catch {
        socket.destroy?.()
        return
      }
    }
    socket.destroy?.()
  }
}
