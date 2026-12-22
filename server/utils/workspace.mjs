import { promises as fs } from 'node:fs'
import path from 'node:path'

let _workspaceRoot = ''

export function setWorkspaceRoot(root) {
  _workspaceRoot = path.resolve(root)
}

export function getWorkspaceRoot() {
  return _workspaceRoot
}

export function getToolWorkspaceRoot(context) {
  return context?.workspaceRoot || getWorkspaceRoot()
}

function isPosixContext(context) {
  return Boolean(context?.pathStyle === 'posix' || context?.isRemote || context?.backend?.isRemote)
}

export function isInside(parent, child, pathStyle) {
  const impl = pathStyle === 'posix' ? path.posix : path
  const relative = impl.relative(parent, child)
  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${impl.sep}`)
    && !relative.startsWith('../')
    && !relative.startsWith('..\\')
    && !impl.isAbsolute(relative)
  )
}

function isDrivePath(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value || ''))
}

export function resolveWorkspacePath(input = '.', context) {
  const workspaceRoot = getToolWorkspaceRoot(context)
  if (isPosixContext(context)) {
    const posixRoot = path.posix.normalize(String(workspaceRoot || '/').replace(/\\/g, '/'))
    const raw = String(input || '.').replace(/\\/g, '/')
    const candidate = (path.posix.isAbsolute(raw) || isDrivePath(raw))
      ? path.posix.normalize(raw)
      : path.posix.normalize(`${posixRoot.replace(/\/+$/, '')}/${raw}`)
    const rel = path.posix.relative(posixRoot, candidate)
    if (rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel) || isDrivePath(rel)) {
      const error = new Error(`Path is outside the selected project: ${input}`)
      error.statusCode = 403
      error.errorCode = 'WORKSPACE_PATH_OUTSIDE_PROJECT'
      throw error
    }
    return candidate
  }

  const candidate = path.isAbsolute(input)
    ? path.resolve(input)
    : path.resolve(workspaceRoot, input)

  if (!isInside(workspaceRoot, candidate)) {
    const error = new Error(`Path is outside the selected project: ${input}`)
    error.statusCode = 403
    error.errorCode = 'WORKSPACE_PATH_OUTSIDE_PROJECT'
    throw error
  }

  return candidate
}

export function toWorkspaceRelative(fullPath, context) {
  if (isPosixContext(context)) {
    const posixRoot = path.posix.normalize(String(getToolWorkspaceRoot(context) || '/').replace(/\\/g, '/'))
    const posixFull = String(fullPath || '').replace(/\\/g, '/')
    return path.posix.relative(posixRoot, posixFull) || '.'
  }
  return path.relative(getToolWorkspaceRoot(context), fullPath).replace(/\\/g, '/') || '.'
}

const SENSITIVE_FILE_NAMES = new Set([
  '.env',
  'credentials.json',
  'secrets.json',
  'id_rsa',
  'id_ed25519',
])

const SENSITIVE_FILE_SUFFIXES = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.crt',
  '.cer',
  '.token',
]

export function isSensitiveFilePath(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean).map((part) => part.toLowerCase())
  const name = parts.at(-1) || ''
  return (
    parts.includes('.git') ||
    SENSITIVE_FILE_NAMES.has(name) ||
    name.startsWith('.env.') ||
    SENSITIVE_FILE_SUFFIXES.some((suffix) => name.endsWith(suffix))
  )
}

export function isSensitiveWorkspacePath(fullPath, context) {
  return isSensitiveFilePath(toWorkspaceRelative(fullPath, context))
}

function sensitivePathError(fullPath, context) {
  return Object.assign(new Error(`Access to sensitive path is blocked: ${toWorkspaceRelative(fullPath, context)}`), {
    statusCode: 403,
    errorCode: 'WORKSPACE_SENSITIVE_PATH',
  })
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
        const escapeError = new Error('Path traverses a dangling symbolic link')
        escapeError.statusCode = 403
        escapeError.errorCode = 'WORKSPACE_PATH_ESCAPE'
        throw escapeError
      }
      const parent = path.dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

async function assertSafeWorkspacePathWithRoot(fullPath, context, workspaceReal, options = {}) {
  if (!options.allowSensitive && isSensitiveWorkspacePath(fullPath, context)) {
    throw sensitivePathError(fullPath, context)
  }

  let targetReal
  try {
    targetReal = await fs.realpath(fullPath)
  } catch (error) {
    if (options.forWrite && error?.code === 'ENOENT') {
      const targetLstat = await fs.lstat(fullPath).catch(() => null)
      if (targetLstat?.isSymbolicLink()) {
        const escapeError = new Error(`Path resolves outside the selected project: ${toWorkspaceRelative(fullPath, context)}`)
        escapeError.statusCode = 403
        escapeError.errorCode = 'WORKSPACE_PATH_ESCAPE'
        throw escapeError
      }
      targetReal = await realpathNearestExistingParent(path.dirname(fullPath))
    } else if (options.ignoreMissing && error?.code === 'ENOENT') {
      return
    } else {
      throw error
    }
  }

  if (!isInside(workspaceReal, targetReal)) {
    const error = new Error(`Path resolves outside the selected project: ${toWorkspaceRelative(fullPath, context)}`)
    error.statusCode = 403
    error.errorCode = 'WORKSPACE_PATH_ESCAPE'
    throw error
  }
  if (!options.allowSensitive && isSensitiveWorkspacePath(targetReal, { workspaceRoot: workspaceReal })) {
    throw sensitivePathError(fullPath, context)
  }
  return targetReal
}

export async function createWorkspacePathValidator(context) {
  if (context?.backend?.isRemote) {
    return async (fullPath, options = {}) => {
      const checked = await context.backend.assertSafePath(fullPath, options)
      return checked.realPath
    }
  }
  const workspaceReal = await fs.realpath(getToolWorkspaceRoot(context))
  return (fullPath, options = {}) => assertSafeWorkspacePathWithRoot(fullPath, context, workspaceReal, options)
}

export async function assertSafeWorkspacePath(fullPath, context, options = {}) {
  if (context?.backend?.isRemote) {
    const checked = await context.backend.assertSafePath(fullPath, options)
    return checked.realPath
  }
  const validateWorkspacePath = await createWorkspacePathValidator(context)
  return validateWorkspacePath(fullPath, options)
}

export function truncateText(text, maxChars = 50000) {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[truncated ${text.length - maxChars} characters]`
}

export function splitLines(text) {
  return text.split(/\r?\n/)
}

export async function pathExists(dir) {
  try {
    await fs.access(dir)
    return true
  } catch {
    return false
  }
}

export async function assertDirectory(dir) {
  const stat = await fs.stat(dir).catch(() => null)
  if (!stat || !stat.isDirectory()) {
    const error = new Error('Project directory does not exist')
    error.statusCode = 400
    throw error
  }
}

const SIZE_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'dist-ssr', '.vite', '.cache', '.next', '.nuxt', '__pycache__', '.venv', 'venv'])
const directorySizeCache = new Map()
const DIRECTORY_SIZE_CACHE_TTL_MS = 10_000
const DIRECTORY_SIZE_CACHE_MAX_ENTRIES = 10_000

function pruneDirectorySizeCache(now = Date.now()) {
  for (const [key, cached] of directorySizeCache) {
    if (now - cached.ts >= DIRECTORY_SIZE_CACHE_TTL_MS) directorySizeCache.delete(key)
  }
  while (directorySizeCache.size > DIRECTORY_SIZE_CACHE_MAX_ENTRIES) {
    const oldestKey = directorySizeCache.keys().next().value
    if (oldestKey === undefined) break
    directorySizeCache.delete(oldestKey)
  }
}

export async function directorySize(dir) {
  try {
    const now = Date.now()
    const cached = directorySizeCache.get(dir)
    if (cached && now - cached.ts < DIRECTORY_SIZE_CACHE_TTL_MS) return cached.size
    if (cached) directorySizeCache.delete(dir)

    const entries = await fs.readdir(dir, { withFileTypes: true })
    const sizes = await Promise.all(entries.map(async (entry) => {
      if (entry.isDirectory() && SIZE_SKIP_DIRS.has(entry.name)) return 0
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return directorySize(full)
      const stat = await fs.stat(full)
      return stat.size
    }))
    const size = sizes.reduce((sum, value) => sum + value, 0)
    directorySizeCache.set(dir, { size, ts: now })
    if (directorySizeCache.size > DIRECTORY_SIZE_CACHE_MAX_ENTRIES) pruneDirectorySizeCache(now)
    return size
  } catch {
    return 0
  }
}

export function shouldSkipSearchDir(name) {
  return ['.git', 'node_modules', 'dist', 'dist-ssr', '.vite'].includes(String(name || '').toLowerCase())
}

export function shouldSearchFile(name) {
  const lower = name.toLowerCase()
  const blocked = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.7z', '.exe', '.dll', '.woff', '.woff2', '.ttf']
  return !blocked.some((extension) => lower.endsWith(extension))
}

export async function walkFiles(root, files = [], context) {
  const entries = await fs.readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name)
    if (entry.isDirectory()) {
      if (!shouldSkipSearchDir(entry.name)) {
        try {
          await assertSafeWorkspacePath(fullPath, context)
          await walkFiles(fullPath, files, context)
        } catch {
          // Skip directories that resolve outside the workspace.
        }
      }
    } else if (entry.isFile() && shouldSearchFile(entry.name)) {
      try {
        await assertSafeWorkspacePath(fullPath, context, { ignoreMissing: true })
        files.push(fullPath)
      } catch {
        // Skip symlinks or files that resolve outside the workspace.
      }
    }
  }
  return files
}
