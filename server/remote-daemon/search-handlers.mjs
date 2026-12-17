import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  RPC_ERROR_CODES,
  createRpcError,
  isSensitiveRelativePath,
} from './protocol.mjs'

const DEFAULT_EXCLUDE_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'dist-ssr', '.vite', '.cache',
  '.next', '.nuxt', '__pycache__', '.venv', 'venv',
])

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf',
  '.zip', '.gz', '.7z', '.tar', '.exe', '.dll', '.so', '.dylib',
  '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.mov',
])

const DEFAULT_EXCLUDE_GLOBS = [
  '!.git/**', '!**/.git/**', '!node_modules/**', '!dist/**', '!dist-ssr/**', '!.vite/**',
  '!**/*.png', '!**/*.jpg', '!**/*.jpeg', '!**/*.gif', '!**/*.webp', '!**/*.ico',
  '!**/*.pdf', '!**/*.zip', '!**/*.gz', '!**/*.7z', '!**/*.exe', '!**/*.dll',
  '!**/*.woff', '!**/*.woff2', '!**/*.ttf',
]

const SENSITIVE_EXCLUDE_GLOBS = [
  '!.env', '!**/.env', '!.env.*', '!**/.env.*', '!**/*.pem', '!**/*.key',
  '!**/*.p12', '!**/*.pfx', '!**/*.crt', '!**/*.cer', '!**/*.token',
  '!credentials.json', '!**/credentials.json', '!secrets.json', '!**/secrets.json',
  '!id_rsa', '!**/id_rsa', '!id_ed25519', '!**/id_ed25519',
]

function isInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (
    rel !== '..'
    && !rel.startsWith(`..${path.sep}`)
    && !rel.startsWith('../')
    && !path.isAbsolute(rel)
  )
}

function toPosixRelative(root, full) {
  return path.relative(root, full).replace(/\\/g, '/') || '.'
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function globToRegExp(pattern) {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\/+/, '')
  let out = '^'
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else if ('.+^${}()|[]\\'.includes(ch)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  out += '$'
  return new RegExp(out, 'i')
}

function matchesGlobFilters(relPath, globs) {
  if (!globs || globs.length === 0) return true
  const positives = []
  const negatives = []
  for (const raw of globs) {
    const trimmed = String(raw || '').trim()
    if (!trimmed) continue
    if (trimmed.startsWith('!')) negatives.push(globToRegExp(trimmed.slice(1)))
    else positives.push(globToRegExp(trimmed))
  }
  if (negatives.some((re) => re.test(relPath))) return false
  if (positives.length === 0) return true
  return positives.some((re) => re.test(relPath))
}

const DEFAULT_MAX_SEARCH_OUTPUT_BYTES = 16 * 1024 * 1024
const MAX_SEARCH_STDERR_BYTES = 1024 * 1024
const MAX_FALLBACK_FILE_BYTES = 1024 * 1024

function runProcessCapture(bin, args, cwd, timeoutMs, signal, maxOutputBytes = DEFAULT_MAX_SEARCH_OUTPUT_BYTES) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createRpcError(RPC_ERROR_CODES.CANCELLED, 'Search cancelled'))
      return
    }
    let child
    try {
      child = spawn(bin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    const out = []
    const err = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let outputTruncated = false
    let settled = false
    const done = (fn) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => {
      try { child.kill('SIGTERM') } catch { return }
      done(() => reject(createRpcError(RPC_ERROR_CODES.CANCELLED, 'Search cancelled')))
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { return }
      done(() => reject(createRpcError(RPC_ERROR_CODES.TIMEOUT, 'Search timed out')))
    }, timeoutMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort)
    child.stdout.on('data', (chunk) => {
      if (settled || outputTruncated) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (stdoutBytes + buf.length > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - stdoutBytes)
        if (remaining > 0) {
          out.push(buf.subarray(0, remaining))
          stdoutBytes += remaining
        }
        outputTruncated = true
        try { child.kill('SIGTERM') } catch { return }
        return
      }
      out.push(buf)
      stdoutBytes += buf.length
    })
    child.stderr.on('data', (chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (stderrBytes >= MAX_SEARCH_STDERR_BYTES) return
      const remaining = MAX_SEARCH_STDERR_BYTES - stderrBytes
      err.push(buf.length > remaining ? buf.subarray(0, remaining) : buf)
      stderrBytes += Math.min(buf.length, remaining)
    })
    child.once('error', (error) => done(() => reject(error)))
    child.once('close', (code) => done(() => resolve({
      code,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
      outputTruncated,
    })))
  })
}

function decodeRipgrepField(field) {
  if (!field || typeof field !== 'object') return ''
  if (typeof field.text === 'string') return field.text
  if (typeof field.bytes === 'string') {
    return Buffer.from(field.bytes, 'base64').toString('utf8')
  }
  return ''
}

async function isAllowedSearchResultPath(workspaceReal, resolvedPath, cache) {
  if (cache.has(resolvedPath)) return cache.get(resolvedPath)
  const rel = toPosixRelative(workspaceReal, resolvedPath)
  if (!isInside(workspaceReal, resolvedPath) || isSensitiveRelativePath(rel)) {
    cache.set(resolvedPath, false)
    return false
  }
  const real = await fs.realpath(resolvedPath).catch(() => null)
  if (!real || !isInside(workspaceReal, real)) {
    cache.set(resolvedPath, false)
    return false
  }
  const realRel = toPosixRelative(workspaceReal, real)
  const ok = !isSensitiveRelativePath(realRel)
  cache.set(resolvedPath, ok)
  return ok
}

async function tryRipgrep(params, workspaceReal, searchTarget, signal, maxOutputBytes) {
  const args = [
    '--color', 'never',
    '--max-filesize', '1M',
  ]
  if (params.filesWithMatches) {
    args.push('--files-with-matches')
  } else {
    args.push('--json')
  }
  if (!params.regex) args.push('--fixed-strings')
  if (!params.caseSensitive) args.push('--ignore-case')
  if (!params.respectGitIgnore) args.push('--no-ignore')
  if (!params.filesWithMatches) {
    const before = Math.max(0, Number(params.beforeContext) || Number(params.context) || 0)
    const after = Math.max(0, Number(params.afterContext) || Number(params.context) || 0)
    if (before > 0) args.push('-B', String(Math.min(20, before)))
    if (after > 0) args.push('-A', String(Math.min(20, after)))
  }
  for (const glob of DEFAULT_EXCLUDE_GLOBS) {
    args.push('--glob', glob)
  }
  for (const glob of params.glob || []) {
    args.push('--glob', String(glob))
  }
  for (const glob of ['!.git/**', '!**/.git/**', ...SENSITIVE_EXCLUDE_GLOBS]) {
    args.push('--glob', glob)
  }
  args.push('--', params.query, searchTarget)

  const res = await runProcessCapture('rg', args, workspaceReal, 60_000, signal, maxOutputBytes)
  if (res.code !== 0 && res.code !== 1 && !res.outputTruncated) {
    if (params.regex && /regex parse error|invalid regex/i.test(res.stderr)) {
      throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, res.stderr.trim(), { statusCode: 400 })
    }
    throw createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, res.stderr.trim() || `ripgrep exited with code ${res.code}`)
  }

  const limit = Math.min(2000, Math.max(1, Number(params.limit) || 200))
  let stdoutText = res.stdout
  if (res.outputTruncated && !stdoutText.endsWith('\n')) {
    const lastNewline = stdoutText.lastIndexOf('\n')
    stdoutText = lastNewline >= 0 ? stdoutText.slice(0, lastNewline) : ''
  }
  const rawLines = stdoutText.split(/\r?\n/).filter(Boolean)
  const filtered = []
  let truncated = Boolean(res.outputTruncated)
  const pathCache = new Map()

  if (params.filesWithMatches) {
    for (const line of rawLines) {
      const resolved = path.resolve(workspaceReal, line)
      if (!(await isAllowedSearchResultPath(workspaceReal, resolved, pathCache))) continue
      if (filtered.length >= limit) {
        truncated = true
        break
      }
      filtered.push(toPosixRelative(workspaceReal, resolved))
    }
  } else {
    for (const line of rawLines) {
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      if (event?.type !== 'match' && event?.type !== 'context') continue
      const rawPath = decodeRipgrepField(event.data?.path)
      if (!rawPath) continue
      const resolved = path.resolve(workspaceReal, rawPath)
      if (!(await isAllowedSearchResultPath(workspaceReal, resolved, pathCache))) continue
      const rel = toPosixRelative(workspaceReal, resolved)
      const lineNumber = event.data?.line_number
      const lineText = decodeRipgrepField(event.data?.lines).replace(/\r?\n$/, '')
      const sep = event.type === 'match' ? ':' : '-'
      if (filtered.length >= limit) {
        truncated = true
        break
      }
      filtered.push(`${rel}${sep}${lineNumber}${sep}${lineText}`)
    }
  }

  return {
    engine: 'ripgrep',
    lines: filtered,
    matchCount: filtered.length,
    truncated,
  }
}

async function fallbackWalkGrep(params, workspaceReal, searchTarget, signal) {
  const limit = Math.min(2000, Math.max(1, Number(params.limit) || 200))
  const flags = params.caseSensitive ? '' : 'i'
  let matcher
  try {
    matcher = new RegExp(params.regex ? params.query : escapeRegExp(params.query), flags)
  } catch (error) {
    throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Invalid regular expression: ${error?.message || error}`, {
      statusCode: 400,
    })
  }
  const before = Math.max(0, Math.min(20, Number(params.beforeContext) || Number(params.context) || 0))
  const after = Math.max(0, Math.min(20, Number(params.afterContext) || Number(params.context) || 0))
  const globs = Array.isArray(params.glob) ? params.glob : []
  const lines = []
  let truncated = false
  const visitedDirs = new Set()

  const grepSingleFile = async (fileReal, rel) => {
    if (truncated || signal?.aborted) return
    if (isSensitiveRelativePath(rel)) return
    if (BINARY_EXTENSIONS.has(path.extname(fileReal).toLowerCase())) return
    if (!matchesGlobFilters(rel, globs)) return
    const stat = await fs.stat(fileReal).catch(() => null)
    if (!stat || !stat.isFile() || stat.size > MAX_FALLBACK_FILE_BYTES) return
    const buf = await fs.readFile(fileReal).catch(() => null)
    if (!buf || buf.includes(0)) return
    const fileLines = buf.toString('utf8').split(/\r?\n/)
    const matchedIndices = new Set()
    for (let i = 0; i < fileLines.length; i += 1) {
      if (matcher.test(fileLines[i])) {
        matchedIndices.add(i)
        if (params.filesWithMatches) break
      }
    }
    if (matchedIndices.size === 0) return
    if (params.filesWithMatches) {
      if (lines.length >= limit) {
        truncated = true
        return
      }
      lines.push(rel)
      return
    }
    const outputIndices = new Set()
    for (const matchIdx of matchedIndices) {
      const start = Math.max(0, matchIdx - before)
      const end = Math.min(fileLines.length - 1, matchIdx + after)
      for (let j = start; j <= end; j += 1) {
        outputIndices.add(j)
      }
    }
    const sortedIndices = [...outputIndices].sort((a, b) => a - b)
    for (const idx of sortedIndices) {
      if (lines.length >= limit) {
        truncated = true
        return
      }
      const sep = matchedIndices.has(idx) ? ':' : '-'
      lines.push(`${rel}${sep}${idx + 1}${sep}${fileLines[idx]}`)
    }
  }

  const visit = async (dirReal) => {
    if (truncated || signal?.aborted) return
    if (visitedDirs.has(dirReal)) return
    visitedDirs.add(dirReal)
    const entries = await fs.readdir(dirReal, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (truncated || signal?.aborted) return
      const full = path.join(dirReal, entry.name)
      const rel = toPosixRelative(workspaceReal, full)
      if (isSensitiveRelativePath(rel)) continue
      const entryReal = await fs.realpath(full).catch(() => null)
      if (!entryReal || !isInside(workspaceReal, entryReal)) continue
      const realRel = toPosixRelative(workspaceReal, entryReal)
      if (isSensitiveRelativePath(realRel)) continue
      const entryStat = entry.isSymbolicLink()
        ? await fs.stat(entryReal).catch(() => null)
        : null
      const isDir = entry.isSymbolicLink() ? Boolean(entryStat?.isDirectory()) : entry.isDirectory()
      const isFile = entry.isSymbolicLink() ? Boolean(entryStat?.isFile()) : entry.isFile()
      if (isDir) {
        if (DEFAULT_EXCLUDE_DIRS.has(entry.name)) continue
        await visit(entryReal)
        continue
      }
      if (!isFile) continue
      await grepSingleFile(entryReal, rel)
    }
  }

  const stat = await fs.stat(searchTarget).catch(() => null)
  if (stat?.isFile()) {
    const rel = toPosixRelative(workspaceReal, searchTarget)
    await grepSingleFile(searchTarget, rel)
  } else if (stat?.isDirectory()) {
    await visit(searchTarget)
  }

  return {
    engine: 'fallback',
    lines,
    matchCount: lines.length,
    truncated,
  }
}

/** Build search RPC handlers for the remote daemon. */
export function createSearchHandlers(options = {}) {
  const maxOutputBytes = Number.isFinite(Number(options.maxOutputBytes)) && Number(options.maxOutputBytes) > 0
    ? Number(options.maxOutputBytes)
    : DEFAULT_MAX_SEARCH_OUTPUT_BYTES

  return {
    'search.grep': async (params, { signal }) => {
      const rawRoot = String(params?.workspaceRoot || '')
      const query = String(params?.query || '')
      if (!rawRoot || !query) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'workspaceRoot and query are required', { statusCode: 400 })
      }
      const workspaceRoot = path.resolve(rawRoot)
      let workspaceReal
      try {
        workspaceReal = await fs.realpath(workspaceRoot)
      } catch (error) {
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, `Workspace root does not exist: ${workspaceRoot}`, {
          statusCode: 400,
          code: error?.code || 'ENOENT',
        })
      }
      const subPath = String(params?.path || '.')
      const target = path.isAbsolute(subPath) ? path.resolve(subPath) : path.resolve(workspaceRoot, subPath)
      if (!isInside(workspaceRoot, target)) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Search path outside workspace: ${subPath}`, { statusCode: 403 })
      }
      const literalRel = toPosixRelative(workspaceRoot, target)
      if (literalRel !== '.' && isSensitiveRelativePath(literalRel)) {
        throw createRpcError(RPC_ERROR_CODES.SENSITIVE_PATH, `Search path is sensitive: ${literalRel}`, { statusCode: 403 })
      }
      let targetReal
      try {
        targetReal = await fs.realpath(target)
      } catch (error) {
        const lstat = await fs.lstat(target).catch(() => null)
        if (lstat?.isSymbolicLink()) {
          throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Search path traverses a dangling symlink: ${subPath}`, {
            statusCode: 403,
          })
        }
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, `Search path does not exist: ${subPath}`, {
          statusCode: 404,
          code: error?.code || 'ENOENT',
        })
      }
      if (!isInside(workspaceReal, targetReal)) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Search path resolves outside workspace: ${subPath}`, {
          statusCode: 403,
        })
      }
      const realRel = toPosixRelative(workspaceReal, targetReal)
      if (realRel !== '.' && isSensitiveRelativePath(realRel)) {
        throw createRpcError(RPC_ERROR_CODES.SENSITIVE_PATH, `Search path resolves to sensitive file: ${subPath}`, {
          statusCode: 403,
        })
      }
      try {
        return await tryRipgrep({ ...params, query }, workspaceReal, targetReal, signal, maxOutputBytes)
      } catch (error) {
        if (error?.code === 'ENOENT') {
          return fallbackWalkGrep({ ...params, query }, workspaceReal, targetReal, signal)
        }
        if (
          error?.rpcCode === RPC_ERROR_CODES.CANCELLED
          || error?.rpcCode === RPC_ERROR_CODES.TIMEOUT
          || error?.rpcCode === RPC_ERROR_CODES.INVALID_PARAMS
          || error?.rpcCode === RPC_ERROR_CODES.FORBIDDEN_PATH
          || error?.rpcCode === RPC_ERROR_CODES.SENSITIVE_PATH
          || error?.rpcCode === RPC_ERROR_CODES.NOT_FOUND
        ) {
          throw error
        }
        return fallbackWalkGrep({ ...params, query }, workspaceReal, targetReal, signal)
      }
    },

    'search.files': async (params, { signal }) => {
      const workspaceRoot = path.resolve(String(params?.workspaceRoot || ''))
      const query = String(params?.query || '').trim().toLowerCase()
      const limit = Math.min(500, Math.max(1, Number(params?.limit) || 100))
      const allowSensitive = params?.allowSensitive === true
      const results = []
      let truncated = false

      const walk = async (dir) => {
        if (truncated || signal?.aborted) return
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          if (truncated || signal?.aborted) return
          const full = path.join(dir, entry.name)
          const rel = toPosixRelative(workspaceRoot, full)
          if (!allowSensitive && isSensitiveRelativePath(rel)) continue
          const isDir = entry.isDirectory()
          if (isDir && DEFAULT_EXCLUDE_DIRS.has(entry.name)) continue
          if (!query || rel.toLowerCase().includes(query)) {
            results.push({
              name: entry.name,
              path: rel,
              isDirectory: isDir,
              isFile: entry.isFile(),
            })
            if (results.length >= limit) {
              truncated = true
              return
            }
          }
          if (isDir) await walk(full)
        }
      }

      await walk(workspaceRoot)
      return { entries: results, truncated }
    },
  }
}
