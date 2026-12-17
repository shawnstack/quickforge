import { createHash } from 'node:crypto'
import { createRemoteSshWorkspaceBackend } from '../workspace-backend/remote-ssh-backend.mjs'
import { normalizePosixPath } from '../workspace-backend/path-ops.mjs'

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** Resolve a RemoteSshWorkspaceBackend for a backup entry with remoteTarget metadata. */
export function resolveBackupRemoteBackend(entryOrMeta) {
  if (entryOrMeta?.backend?.isRemote) return entryOrMeta.backend
  const remoteTarget = entryOrMeta?.remoteTarget
  if (!remoteTarget || remoteTarget.type !== 'ssh' || !remoteTarget.hostId) return null
  return createRemoteSshWorkspaceBackend({
    hostId: remoteTarget.hostId,
    remotePath: remoteTarget.remotePath || entryOrMeta.workspaceRoot || '/',
  })
}

/** Validate a remote SSH backup entry path using qf-remote realpath and boundary rules. */
export async function validateRemoteBackupPath(entry, explicitBackend = null) {
  const backend = explicitBackend || resolveBackupRemoteBackend(entry)
  if (!backend) throw new Error('unsafe_path')
  const checked = await backend.assertSafePath(entry.path, { forWrite: true })
  const rootReal = await backend.realpath('.', {})
  if (entry.workspaceReal && rootReal !== entry.workspaceReal) throw new Error('unsafe_path')
  return {
    workspaceRoot: normalizePosixPath(entry.workspaceRoot || backend.workspaceRoot),
    workspaceReal: rootReal,
    realPath: checked.realPath || checked.path,
  }
}

/** Read current UTF-8 text and sha256 identity from a remote SSH file for backup verification. */
export async function readRemoteBackupCurrent(entry, explicitBackend = null) {
  const backend = explicitBackend || resolveBackupRemoteBackend(entry)
  if (!backend) throw new Error('unsafe_path')
  await validateRemoteBackupPath(entry, backend)
  const stat = await backend.lstat(entry.path)
  if (!stat.isFile || stat.isSymbolicLink) throw new Error('unsafe_path')
  const file = await backend.readFile(entry.path, { strictUtf8: true })
  return {
    text: file.content,
    hash: hash(file.buffer),
    identity: [stat.dev ?? 0, stat.ino ?? 0, stat.size ?? 0, stat.mtimeMs ?? 0, stat.ctimeMs ?? 0],
  }
}

/** Execute rollback restore or delete on a remote SSH file. */
export async function applyRemoteBackupRollback(entry, action, backupText, explicitBackend = null) {
  const backend = explicitBackend || resolveBackupRemoteBackend(entry)
  if (!backend) throw new Error('unsafe_path')
  if (action === 'delete') {
    await backend.rm(entry.path, { force: false })
  } else {
    await backend.writeFile(entry.path, backupText, { encoding: 'utf8' })
  }
}
