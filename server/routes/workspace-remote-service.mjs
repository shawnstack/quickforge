import { toWorkspaceRelative, resolveWorkspacePath } from '../utils/workspace.mjs'
import { MAX_RPC_BASE64_PAYLOAD_BYTES } from '../remote-daemon/protocol.mjs'

const SKIP_DIRS = new Set(['.git', 'node_modules'])
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024
const MAX_STATIC_PREVIEW_BYTES = MAX_RPC_BASE64_PAYLOAD_BYTES
const BINARY_SAMPLE_BYTES = 8192

function isRemoteBinaryBuffer(buffer) {
  const length = Math.min(buffer.length, BINARY_SAMPLE_BYTES)
  if (length === 0) return false
  let suspicious = 0
  for (let i = 0; i < length; i += 1) {
    const byte = buffer[i]
    if (byte === 0) return true
    if (byte < 7 || (byte > 13 && byte < 32 && byte !== 27)) suspicious += 1
  }
  return suspicious / length > 0.1
}

function createRemotePreviewError(message, statusCode, previewCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  error.previewCode = previewCode
  return error
}

function encodeCursor(offset) {
  return Buffer.from(String(offset), 'utf8').toString('base64url')
}

/** List remote workspace directory children via qf-remote with cursor pagination. */
export async function listRemoteWorkspaceChildren(context, relativePath = '.', options = {}) {
  const limit = Math.min(500, Math.max(1, Number(options.limit) || 200))
  const offset = options.cursor ? Number(Buffer.from(options.cursor, 'base64url').toString('utf8')) || 0 : 0
  const target = resolveWorkspacePath(relativePath || '.', context)
  const listing = await context.backend.readdir(target, {
    allowSensitive: options.allowSensitive !== false,
    limit,
    offset,
  })
  const entries = (listing.entries || [])
    .filter((item) => !(item.isDirectory && SKIP_DIRS.has(item.name)))
    .map((item) => ({
      name: item.name,
      path: item.path,
      type: item.isDirectory ? 'directory' : 'file',
    }))
  return {
    root: context.project.name,
    path: toWorkspaceRelative(target, context),
    entries,
    nextCursor: listing.hasMore && listing.nextOffset != null ? encodeCursor(listing.nextOffset) : null,
    truncated: Boolean(listing.hasMore),
  }
}

/** Search remote workspace files via qf-remote. */
export async function searchRemoteWorkspace(context, query, options = {}) {
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 100))
  const result = await context.backend.searchFiles({
    query: String(query || '').trim(),
    limit,
    allowSensitive: options.allowSensitive !== false,
  }, { signal: options.signal })
  const entries = (result.entries || []).map((item) => ({
    name: item.name,
    path: item.path,
    type: item.isDirectory ? 'directory' : 'file',
  }))
  return {
    root: context.project.name,
    query: String(query || '').trim(),
    entries,
    truncated: Boolean(result.truncated),
  }
}

/** Stat a remote text file for metadata inspection. */
export async function statRemoteWorkspaceTextFile(context, relativePath) {
  const file = resolveWorkspacePath(relativePath, context)
  const stat = await context.backend.stat(file, { allowSensitive: true })
  if (!stat.isFile) {
    throw Object.assign(new Error('Path is not a file'), { statusCode: 400 })
  }
  if (stat.size > MAX_PREVIEW_BYTES) {
    throw Object.assign(new Error('File is too large to preview'), { statusCode: 413 })
  }
  return { file, size: stat.size, mtimeMs: stat.mtimeMs, path: toWorkspaceRelative(file, context) }
}

/** Read a remote UTF-8 text file (or mark binary) for Workspace Inspector viewer. */
export async function readRemoteWorkspaceTextFile(context, relativePath) {
  const info = await statRemoteWorkspaceTextFile(context, relativePath)
  const res = await context.backend.readFile(info.file, {
    encoding: 'base64',
    maxBytes: MAX_PREVIEW_BYTES,
    allowSensitive: true,
  })
  const buffer = res.buffer
  if (isRemoteBinaryBuffer(buffer)) {
    return { content: '', size: info.size, mtimeMs: info.mtimeMs, path: info.path, binary: true }
  }
  return { content: buffer.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs, path: info.path }
}

/** Inspect and read a remote preview file buffer with size limit validation. */
export async function readRemoteWorkspacePreview(context, relativePath, previewContentTypeFn, allowedExtensions) {
  const file = resolveWorkspacePath(relativePath, context)
  const extIdx = file.lastIndexOf('.')
  const ext = extIdx >= 0 ? file.slice(extIdx).toLowerCase() : ''
  if (!allowedExtensions.has(ext)) {
    throw createRemotePreviewError('Unsupported preview file type', 415, 'PREVIEW_UNSUPPORTED_TYPE')
  }
  const stat = await context.backend.stat(file, { allowSensitive: false })
  if (!stat.isFile) {
    throw createRemotePreviewError('Path is not a file', 400, 'PREVIEW_INVALID_PATH')
  }
  if (stat.size > MAX_STATIC_PREVIEW_BYTES) {
    throw createRemotePreviewError('File is too large to preview', 413, 'PREVIEW_FILE_TOO_LARGE')
  }
  const readBuffer = async () => {
    const res = await context.backend.readFile(file, {
      encoding: 'base64',
      maxBytes: MAX_STATIC_PREVIEW_BYTES,
      allowSensitive: false,
    })
    return res.buffer
  }
  return {
    file,
    stat,
    contentType: previewContentTypeFn(file),
    readBuffer,
  }
}

/** Extract optional SSH executionTarget query params from a workspace/git/terminal request URL. */
export function executionTargetFromSearchParams(searchParams) {
  const hostId = searchParams?.get('sshHostId')?.trim()
  const remotePath = searchParams?.get('remotePath')?.trim()
  if (!hostId || !remotePath) return null
  return { type: 'ssh', hostId, remotePath }
}
