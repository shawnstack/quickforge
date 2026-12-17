import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  MAX_RPC_BASE64_PAYLOAD_BYTES,
  MAX_RPC_LINE_BYTES,
  RPC_ERROR_CODES,
  createRpcError,
  isSensitiveRelativePath,
} from './protocol.mjs'

const MAX_READ_BYTES = 16 * 1024 * 1024
const MAX_PREVIEW_BYTES = MAX_RPC_BASE64_PAYLOAD_BYTES
const DEFAULT_READDIR_LIMIT = 500
const MAX_READDIR_LIMIT = 2000

function isInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (
    rel !== '..'
    && !rel.startsWith(`..${path.sep}`)
    && !rel.startsWith('../')
    && !rel.startsWith('..\\')
    && !path.isAbsolute(rel)
  )
}

function toRelativePosix(root, target) {
  return path.relative(root, target).replace(/\\/g, '/') || '.'
}

function resolveScopedPath(workspaceRoot, inputPath = '.') {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') {
    throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'workspaceRoot is required')
  }
  const root = path.resolve(workspaceRoot)
  const raw = String(inputPath || '.')
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw)
  if (!isInside(root, candidate)) {
    throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Path is outside the selected project: ${raw}`, {
      statusCode: 403,
      errorCode: 'WORKSPACE_PATH_ESCAPE',
    })
  }
  return { root, candidate, relative: toRelativePosix(root, candidate) }
}

async function realpathNearestExistingParent(inputPath) {
  let current = path.resolve(inputPath)
  while (true) {
    try {
      return await fs.realpath(current)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      const linkStat = await fs.lstat(current).catch(() => null)
      if (linkStat?.isSymbolicLink()) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, 'Path traverses a dangling symbolic link', {
          statusCode: 403,
          errorCode: 'WORKSPACE_PATH_ESCAPE',
        })
      }
      const parent = path.dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

async function assertSafePath(workspaceRoot, inputPath, options = {}) {
  const { root, candidate, relative } = resolveScopedPath(workspaceRoot, inputPath)
  const allowSensitive = options.allowSensitive === true
  if (!allowSensitive && isSensitiveRelativePath(relative)) {
    throw createRpcError(RPC_ERROR_CODES.SENSITIVE_PATH, `Access to sensitive path is blocked: ${relative}`, {
      statusCode: 403,
      errorCode: 'WORKSPACE_SENSITIVE_PATH',
    })
  }

  let workspaceReal
  try {
    workspaceReal = await fs.realpath(root)
  } catch (error) {
    throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, `Workspace root does not exist: ${root}`, {
      statusCode: 400,
      code: error?.code || 'ENOENT',
    })
  }

  let targetReal
  try {
    targetReal = await fs.realpath(candidate)
  } catch (error) {
    if (options.forWrite && error?.code === 'ENOENT') {
      const targetLstat = await fs.lstat(candidate).catch(() => null)
      if (targetLstat?.isSymbolicLink()) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Path resolves outside the selected project: ${relative}`, {
          statusCode: 403,
          errorCode: 'WORKSPACE_PATH_ESCAPE',
        })
      }
      targetReal = await realpathNearestExistingParent(path.dirname(candidate))
    } else if (options.ignoreMissing && error?.code === 'ENOENT') {
      const parentReal = await realpathNearestExistingParent(path.dirname(candidate))
      if (!isInside(workspaceReal, parentReal)) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Path resolves outside the selected project: ${relative}`, {
          statusCode: 403,
          errorCode: 'WORKSPACE_PATH_ESCAPE',
        })
      }
      const parentRealRelative = toRelativePosix(workspaceReal, parentReal)
      const resolvedCandidateRelative = parentRealRelative === '.'
        ? path.basename(candidate)
        : `${parentRealRelative}/${path.basename(candidate)}`
      if (!allowSensitive && (isSensitiveRelativePath(parentRealRelative) || isSensitiveRelativePath(resolvedCandidateRelative))) {
        throw createRpcError(RPC_ERROR_CODES.SENSITIVE_PATH, `Access to sensitive path is blocked: ${relative}`, {
          statusCode: 403,
          errorCode: 'WORKSPACE_SENSITIVE_PATH',
        })
      }
      return { root, workspaceReal, candidate, targetReal: null, relative }
    } else {
      throw mapFsError(error, relative)
    }
  }

  if (!isInside(workspaceReal, targetReal)) {
    throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Path resolves outside the selected project: ${relative}`, {
      statusCode: 403,
      errorCode: 'WORKSPACE_PATH_ESCAPE',
    })
  }

  const realRelative = toRelativePosix(workspaceReal, targetReal)
  if (!allowSensitive && isSensitiveRelativePath(realRelative)) {
    throw createRpcError(RPC_ERROR_CODES.SENSITIVE_PATH, `Access to sensitive path is blocked: ${relative}`, {
      statusCode: 403,
      errorCode: 'WORKSPACE_SENSITIVE_PATH',
    })
  }

  return { root, workspaceReal, candidate, targetReal, relative }
}

function mapFsError(error, target = '') {
  if (error?.rpcCode) return error
  const code = error?.code
  if (code === 'ENOENT') {
    return createRpcError(RPC_ERROR_CODES.NOT_FOUND, error?.message || `No such file or directory: ${target}`, {
      statusCode: 404,
      code: 'ENOENT',
    })
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, error?.message || `Permission denied: ${target}`, {
      statusCode: 403,
      code,
    })
  }
  return createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, error?.message || String(error), {
    statusCode: error?.statusCode || 500,
    code,
  })
}

function serializeStat(stat) {
  return {
    isFile: stat.isFile(),
    isDirectory: stat.isDirectory(),
    isSymbolicLink: stat.isSymbolicLink(),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    mode: stat.mode,
    nlink: stat.nlink,
    dev: stat.dev,
    ino: stat.ino,
  }
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function countOccurrences(text, needle) {
  if (!needle) return 0
  let count = 0
  let index = 0
  while ((index = text.indexOf(needle, index)) !== -1) {
    count += 1
    index += needle.length
  }
  return count
}

function detectLineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function convertToLineEnding(text, ending) {
  const normalized = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  return ending === '\r\n' ? normalized.replaceAll('\n', '\r\n') : normalized
}

function assertUtf8TextBuffer(bytes) {
  const text = bytes.toString('utf8')
  if (bytes.includes(0) || !Buffer.from(text, 'utf8').equals(bytes)) {
    throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'Only UTF-8 text files can be written with file tools', {
      statusCode: 400,
    })
  }
  return text
}

/** Build filesystem RPC handlers for the remote daemon. */
export function createFsHandlers() {
  return {
    'fs.assertSafePath': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path, {
        forWrite: params?.forWrite === true,
        allowSensitive: params?.allowSensitive === true,
        ignoreMissing: params?.ignoreMissing === true,
      })
      return {
        path: checked.candidate,
        realPath: checked.targetReal,
        relativePath: checked.relative,
      }
    },

    'fs.stat': async (params) => {
      if (params?.workspaceRoot) {
        const checked = await assertSafePath(params.workspaceRoot, params?.path ?? '.', {
          allowSensitive: params?.allowSensitive === true,
        })
        try {
          const stat = await fs.stat(checked.candidate)
          return { ...serializeStat(stat), path: checked.candidate, relativePath: checked.relative }
        } catch (error) {
          throw mapFsError(error, checked.relative)
        }
      }
      const target = path.resolve(String(params?.path || '/'))
      try {
        const stat = await fs.stat(target)
        return { ...serializeStat(stat), path: target, relativePath: target }
      } catch (error) {
        throw mapFsError(error, target)
      }
    },

    'fs.lstat': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path ?? '.', {
        allowSensitive: params?.allowSensitive === true,
        ignoreMissing: true,
      })
      try {
        const stat = await fs.lstat(checked.candidate)
        return { ...serializeStat(stat), path: checked.candidate, relativePath: checked.relative }
      } catch (error) {
        throw mapFsError(error, checked.relative)
      }
    },

    'fs.realpath': async (params) => {
      if (params?.workspaceRoot) {
        const checked = await assertSafePath(params.workspaceRoot, params?.path ?? '.', {
          allowSensitive: params?.allowSensitive === true,
        })
        return { path: checked.targetReal }
      }
      const target = path.resolve(String(params?.path || '/'))
      try {
        return { path: await fs.realpath(target) }
      } catch (error) {
        throw mapFsError(error, target)
      }
    },

    'fs.readdir': async (params) => {
      let targetDir
      let workspaceReal = null
      const allowSensitive = params?.allowSensitive === true
      if (params?.workspaceRoot) {
        const checked = await assertSafePath(params.workspaceRoot, params?.path ?? '.', { allowSensitive })
        targetDir = checked.targetReal
        workspaceReal = checked.workspaceReal
      } else {
        targetDir = path.resolve(String(params?.path || '/'))
      }

      const rawEntries = await fs.readdir(targetDir, { withFileTypes: true }).catch((error) => {
        throw mapFsError(error, targetDir)
      })
      const entries = []
      for (const entry of rawEntries) {
        const full = path.join(targetDir, entry.name)
        const rel = workspaceReal ? toRelativePosix(workspaceReal, full) : full
        if (workspaceReal && !allowSensitive && isSensitiveRelativePath(rel)) continue

        let isDirectory = entry.isDirectory()
        let isFile = entry.isFile()
        const isSymbolicLink = entry.isSymbolicLink()
        if (isSymbolicLink) {
          if (workspaceReal) {
            const entryReal = await fs.realpath(full).catch(() => null)
            if (!entryReal || !isInside(workspaceReal, entryReal)) continue
            const entryRealRel = toRelativePosix(workspaceReal, entryReal)
            if (!allowSensitive && isSensitiveRelativePath(entryRealRel)) continue
            const linked = await fs.stat(entryReal).catch(() => null)
            if (!linked) continue
            isDirectory = linked.isDirectory()
            isFile = linked.isFile()
          } else {
            const linked = await fs.stat(full).catch(() => null)
            if (linked) {
              isDirectory = linked.isDirectory()
              isFile = linked.isFile()
            }
          }
        }
        let size = 0
        let mtimeMs = 0
        if (params?.withStats === true) {
          const st = await fs.stat(full).catch(() => null)
          if (st) {
            size = st.size
            mtimeMs = st.mtimeMs
          }
        }
        entries.push({
          name: entry.name,
          path: rel,
          fullPath: full,
          isDirectory,
          isFile,
          isSymbolicLink,
          size,
          mtimeMs,
        })
      }

      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      })

      const limit = Math.min(MAX_READDIR_LIMIT, Math.max(1, Number(params?.limit) || DEFAULT_READDIR_LIMIT))
      const offset = Math.max(0, Number(params?.offset) || 0)
      const slice = entries.slice(offset, offset + limit)
      return {
        path: targetDir,
        entries: slice,
        total: entries.length,
        hasMore: offset + slice.length < entries.length,
        nextOffset: offset + slice.length < entries.length ? offset + slice.length : null,
      }
    },

    'fs.readFile': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path, {
        allowSensitive: params?.allowSensitive === true,
      })
      const maxBytes = Math.min(MAX_PREVIEW_BYTES, Math.max(1, Number(params?.maxBytes) || MAX_READ_BYTES))
      const stat = await fs.stat(checked.candidate).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      if (!stat.isFile()) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Not a regular file: ${checked.relative}`, { statusCode: 400 })
      }
      if (stat.size > maxBytes) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `File exceeds size limit (${maxBytes} bytes): ${checked.relative}`, {
          statusCode: 413,
          errorCode: 'FILE_TOO_LARGE',
        })
      }
      const bytes = await fs.readFile(checked.candidate).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      const encoding = params?.encoding === 'base64' ? 'base64' : 'utf8'
      const encodedBytes = encoding === 'base64'
        ? Math.ceil(bytes.length / 3) * 4
        : bytes.length
      if (bytes.length > maxBytes || encodedBytes + 4096 > MAX_RPC_LINE_BYTES) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `File exceeds size limit (${maxBytes} bytes): ${checked.relative}`, {
          statusCode: 413,
          errorCode: 'FILE_TOO_LARGE',
        })
      }
      if (encoding === 'utf8' && params?.strictUtf8 === true) {
        assertUtf8TextBuffer(bytes)
      }
      return {
        path: checked.candidate,
        relativePath: checked.relative,
        encoding,
        content: bytes.toString(encoding),
        bytes: bytes.length,
        sha256: sha256Buffer(bytes),
        mtimeMs: stat.mtimeMs,
      }
    },

    'fs.writeFile': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path, {
        forWrite: true,
        allowSensitive: params?.allowSensitive === true,
      })
      const encoding = params?.encoding === 'base64' ? 'base64' : 'utf8'
      const rawContent = String(params?.content ?? '')
      const buffer = Buffer.from(rawContent, encoding)
      await fs.mkdir(path.dirname(checked.candidate), { recursive: true }).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      await fs.writeFile(checked.candidate, buffer).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      const stat = await fs.stat(checked.candidate).catch(() => null)
      return {
        path: checked.candidate,
        relativePath: checked.relative,
        bytes: buffer.length,
        sha256: sha256Buffer(buffer),
        mtimeMs: stat?.mtimeMs ?? Date.now(),
      }
    },

    'fs.editFile': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path, {
        allowSensitive: params?.allowSensitive === true,
      })
      const bytes = await fs.readFile(checked.candidate).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      const text = assertUtf8TextBuffer(bytes)
      const rawOldText = String(params?.oldText ?? '')
      const rawNewText = String(params?.newText ?? '')
      const lineEnding = detectLineEnding(text)
      const oldText = convertToLineEnding(rawOldText, lineEnding)
      const newText = convertToLineEnding(rawNewText, lineEnding)
      const count = countOccurrences(text, oldText)
      if (count !== 1) {
        const rawCount = oldText === rawOldText ? count : countOccurrences(text, rawOldText)
        const suffix = rawCount !== count ? ` after normalizing line endings; raw match count was ${rawCount}` : ''
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `oldText must match exactly once; found ${count} matches${suffix}`, {
          statusCode: 400,
        })
      }
      const nextText = text.replace(oldText, () => newText)
      const nextBuffer = Buffer.from(nextText, 'utf8')
      await fs.writeFile(checked.candidate, nextBuffer).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      return {
        path: checked.candidate,
        relativePath: checked.relative,
        beforeText: text,
        afterText: nextText,
        beforeSha256: sha256Buffer(bytes),
        afterSha256: sha256Buffer(nextBuffer),
        bytes: nextBuffer.length,
      }
    },

    'fs.mkdir': async (params) => {
      let targetDir
      if (params?.workspaceRoot) {
        const checked = await assertSafePath(params.workspaceRoot, params?.path, {
          forWrite: true,
          allowSensitive: params?.allowSensitive === true,
        })
        targetDir = checked.candidate
      } else {
        targetDir = path.resolve(String(params?.path || ''))
        if (!targetDir) throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'path is required')
      }
      await fs.mkdir(targetDir, { recursive: params?.recursive !== false }).catch((error) => {
        throw mapFsError(error, targetDir)
      })
      return { path: targetDir, created: true }
    },

    'fs.rm': async (params) => {
      const checked = await assertSafePath(params?.workspaceRoot, params?.path, {
        allowSensitive: params?.allowSensitive === true,
        ignoreMissing: params?.force === true,
      })
      if (checked.relative === '.') {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, 'Refusing to remove workspace root', { statusCode: 403 })
      }
      await fs.rm(checked.candidate, {
        recursive: params?.recursive === true,
        force: params?.force === true,
      }).catch((error) => {
        throw mapFsError(error, checked.relative)
      })
      return { path: checked.candidate, relativePath: checked.relative, removed: true }
    },
  }
}
