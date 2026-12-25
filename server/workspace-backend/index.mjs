import { sshHostStore } from '../ssh/host-store.mjs'
import { sshConnectionManager } from '../ssh/connection-manager.mjs'
import { createRemoteSshWorkspaceBackend } from './remote-ssh-backend.mjs'
import { getPathOps, normalizePosixPath } from './path-ops.mjs'

export { getPathOps, normalizePosixPath }
export { createRemoteSshWorkspaceBackend } from './remote-ssh-backend.mjs'

/** Normalize a raw project.remote descriptor into canonical SSH form or null. */
export function normalizeExecutionTarget(target) {
  if (!target || typeof target !== 'object') return null
  if (target.type !== 'ssh') return null
  const hostId = typeof target.hostId === 'string' ? target.hostId.trim() : ''
  const remotePath = typeof target.remotePath === 'string' ? target.remotePath.trim() : ''
  if (!hostId || !remotePath) return null
  return {
    type: 'ssh',
    hostId,
    remotePath: normalizePosixPath(remotePath),
  }
}

/** Return true when the given workspace context targets a remote SSH machine. */
export function isRemoteWorkspaceContext(context) {
  return Boolean(context?.isRemote || context?.backend?.isRemote || context?.remote?.type === 'ssh')
}

/** Resolve an SSH project remote descriptor into a full remote WorkspaceContext. */
export async function resolveRemoteWorkspaceContext(baseContext, remoteTarget, deps = {}) {
  const normalized = normalizeExecutionTarget(remoteTarget)
  if (!normalized) return baseContext

  const hostStore = deps.hostStore || sshHostStore
  const connectionManager = deps.connectionManager || sshConnectionManager
  const hostProfile = await hostStore.getHost(normalized.hostId)
  if (!hostProfile) {
    const err = new Error(`SSH host not found: ${normalized.hostId}`)
    err.statusCode = 404
    err.errorCode = 'SSH_HOST_NOT_FOUND'
    throw err
  }

  const backend = createRemoteSshWorkspaceBackend({
    hostId: hostProfile.id,
    remotePath: normalized.remotePath,
    hostProfile,
    connectionManager,
  })

  const remoteInfo = {
    type: 'ssh',
    hostId: hostProfile.id,
    hostName: hostProfile.name,
    host: hostProfile.host,
    port: hostProfile.port,
    username: hostProfile.username,
    remotePath: normalized.remotePath,
    readOnly: Boolean(hostProfile.readOnly),
    disallowYolo: Boolean(hostProfile.disallowYolo),
    forwardLocalApi: Boolean(hostProfile.forwardLocalApi),
  }

  const baseProject = baseContext?.project || {
    id: `ssh:${hostProfile.id}`,
    name: `${hostProfile.name}:${normalized.remotePath.split('/').filter(Boolean).pop() || '/'}`,
    path: normalized.remotePath,
  }

  return {
    ...baseContext,
    project: {
      ...baseProject,
      path: normalized.remotePath,
      remote: normalized,
    },
    workspaceRoot: normalized.remotePath,
    mainWorkspaceRoot: normalized.remotePath,
    isRemote: true,
    pathStyle: 'posix',
    remote: remoteInfo,
    backend,
  }
}
