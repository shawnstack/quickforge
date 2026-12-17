import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  RPC_ERROR_CODES,
  createRpcError,
  isSensitiveRelativePath,
} from './protocol.mjs'

const DEFAULT_EXCLUDE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-ssr',
  '.vite',
  '.cache',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
])

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf',
  '.zip', '.gz', '.7z', '.tar', '.exe', '.dll', '.so', '.dylib',
  '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.mov',
])

const DEFAULT_EXCLUDE_GLOBS = [
  '!.git/**',
  '!**/.git/**',
  '!node_modules/**',
  '!dist/**',
  '!dist-ssr/**',
  '!.vite/**',
  '!**/*.png',
  '!**/*.jpg',
  '!**/*.jpeg',
  '!**/*.gif',
  '!**/*.webp',
  '!**/*.ico',
  '!**/*.pdf',
  '!**/*.zip',
  '!**/*.gz',
  '!**/*.7z',
  '!**/*.exe',
  '!**/*.dll',
  '!**/*.woff',
  '!**/*.woff2',
  '!**/*.ttf',
]

const SENSITIVE_EXCLUDE_GLOBS = [
  '!.env',
  '!**/.env',
  '!.env.*',
  '!**/.env.*',
  '!**/*.pem',
  '!**/*.key',
  '!**/*.p12',
  '!**/*.pfx',
  '!**/*.crt',
  '!**/*.cer',
  '!**/*.token',
  '!credentials.json',
  '!**/credentials.json',
  '!secrets.json',
  '!**/secrets.json',
  '!id_rsa',
  '!**/id_rsa',
  '!id_ed25519',
  '!**/id_ed25519',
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

function runProcessCapture(bin, args, cwd, timeoutMs, signal) {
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
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.once('error', (error) => done(() => reject(error)))
    child.once('close', (code) => done(() => resolve({
      code,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
    })))
  })
}

async function tryRipgrep(params, root, searchTarget, signal) {
  const args = [
    '--color', 'never',
    '--no-heading',
    '--with-filename',
    '--max-filesize', '1M',
  ]
  if (params.filesWithMatches) args.push('--files-with-matches')
  else args.push('--line-number')
  if (!params.regex) args.push('--fixed-strings')
  if (!params.caseSensitive) args.push('--ignore-case')
  if (!params.respectGitIgnore) args.push('--no-ignore')
  if (!params.filesWithMatches) {
    const before = Math.max(0, Number(params.beforeContext) || Number(params.context) || 0)
    const after = Math.max(0, Number(params.afterContext) || Number(params.context) || 0)
    if (before > 0) args.push('-B', String(Math.min(20, before)))
    if (after > 0) args.push('-A', String(Math.min(20, after)))
  }
  for (const glob of [...DEFAULT_EXCLUDE_GLOBS, ...SENSITIVE_EXCLUDE_GLOBS]) {
    args.push('--glob', glob)
  }
  for (const glob of params.glob || []) {
    args.push('--glob', String(glob))
  }
  args.push('--', params.query, searchTarget)

  const res = await runProcessCapture('rg', args, root, 60_000, signal)
  if (res.code !== 0 && res.code !== 1) {
    throw createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, res.stderr.trim() || `ripgrep exited with code ${res.code}`)
  }
  const limit = Math.min(2000, Math.max(1, Number(params.limit) || 200))
  const rawLines = res.stdout.split(/\r?\n/).filter(Boolean)
  const filtered = []
  let truncated = false
  for (const line of rawLines) {
    const rel = params.filesWithMatches
      ? toPosixRelative(root, path.resolve(root, line))
      : toPosixRelative(root, path.resolve(root, line.split(':')[0] || ''))
    if (isSensitiveRelativePath(rel)) continue
    if (filtered.length >= limit) {
      truncated = true
      break
    }
    filtered.push(params.filesWithMatches ? rel : line.replace(/\\/g, '/'))
  }
  return {
    engine: 'ripgrep',
    lines: filtered,
    matchCount: filtered.length,
    truncated,
  }
}

async function fallbackWalkGrep(params, root, searchTarget, signal) {
  const limit = Math.min(2000, Math.max(1, Number(params.limit) || 200))
  const flags = params.caseSensitive ? '' : 'i'
  const matcher = new RegExp(params.regex ? params.query : escapeRegExp(params.query), flags)
  const before = Math.max(0, Math.min(20, Number(params.beforeContext) || Number(params.context) || 0))
  const after = Math.max(0, Math.min(20, Number(params.afterContext) || Number(params.context) || 0))
  const globs = Array.isArray(params.glob) ? params.glob : []
  const lines = []
  let truncated = false

  const visit = async (dir) => {
    if (truncated || signal?.aborted) return
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (truncated || signal?.aborted) return
      const full = path.join(dir, entry.name)
      const rel = toPosixRelative(root, full)
      if (isSensitiveRelativePath(rel)) continue
      if (entry.isDirectory()) {
        if (DEFAULT_EXCLUDE_DIRS.has(entry.name)) continue
        await visit(full)
        continue
      }
      if (!entry.isFile()) continue
      if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
      if (!matchesGlobFilters(rel, globs)) continue
      const stat = await fs.stat(full).catch(() => null)
      if (!stat || stat.size > 1024 * 1024) continue
      const buf = await fs.readFile(full).catch(() => null)
      if (!buf || buf.includes(0)) continue
      const fileLines = buf.toString('utf8').split(/\r?\n/)
      for (let i = 0; i < fileLines.length; i += 1) {
        if (!matcher.test(fileLines[i])) continue
        if (params.filesWithMatches) {
          if (lines.length >= limit) {
            truncated = true
            return
          }
          lines.push(rel)
          break
        }
        const start = Math.max(0, i - before)
        const end = Math.min(fileLines.length - 1, i + after)
        for (let j = start; j <= end; j += 1) {
          if (lines.length >= limit) {
            truncated = true
            return
          }
          const sep = j === i ? ':' : '-'
          lines.push(`${rel}${sep}${j + 1}${sep}${fileLines[j]}`)
        }
      }
    }
  }

  const stat = await fs.stat(searchTarget).catch(() => null)
  if (stat?.isFile()) {
    const rel = toPosixRelative(root, searchTarget)
    if (!isSensitiveRelativePath(rel)) {
      const text = await fs.readFile(searchTarget, 'utf8').catch(() => '')
      const fileLines = text.split(/\r?\n/)
      for (let i = 0; i < fileLines.length; i += 1) {
        if (!matcher.test(fileLines[i])) continue
        if (params.filesWithMatches) {
          lines.push(rel)
          break
        }
        if (lines.length >= limit) {
          truncated = true
          break
        }
        lines.push(`${rel}:${i + 1}:${fileLines[i]}`)
      }
    }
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
export function createSearchHandlers() {
  return {
    'search.grep': async (params, { signal }) => {
      const workspaceRoot = path.resolve(String(params?.workspaceRoot || ''))
      const query = String(params?.query || '')
      if (!workspaceRoot || !query) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'workspaceRoot and query are required')
      }
      const subPath = String(params?.path || '.')
      const target = path.isAbsolute(subPath) ? path.resolve(subPath) : path.resolve(workspaceRoot, subPath)
      if (!isInside(workspaceRoot, target)) {
        throw createRpcError(RPC_ERROR_CODES.FORBIDDEN_PATH, `Search path outside workspace: ${subPath}`, { statusCode: 403 })
      }
      try {
        return await tryRipgrep({ ...params, query }, workspaceRoot, target, signal)
      } catch (error) {
        if (error?.code === 'ENOENT') {
          return fallbackWalkGrep({ ...params, query }, workspaceRoot, target, signal)
        }
        if (error?.rpcCode === RPC_ERROR_CODES.CANCELLED || error?.rpcCode === RPC_ERROR_CODES.TIMEOUT) {
          throw error
        }
        return fallbackWalkGrep({ ...params, query }, workspaceRoot, target, signal)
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
