import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { dataDir } from './storage.mjs'
import { killProcessTree } from './routes/workspace-request-control.mjs'
import { git } from './routes/workspace-git-service.mjs'
import { normalizeBranchPrefix, normalizeWorktreeRootDir } from './worktree-settings.mjs'

const MAX_INCLUDE_ENTRIES = 50
const MAX_INCLUDE_FILE_BYTES = 2 * 1024 * 1024
const SETUP_COMMAND_TIMEOUT_MS = 5 * 60 * 1000
const DEFAULT_WORKTREE_INCLUDE_FILE = '.worktreeinclude'

export function getWorktreesRoot() {
  return path.join(dataDir, 'worktrees')
}

export function resolveWorktreesRoot(customRootDir) {
  const normalized = normalizeWorktreeRootDir(customRootDir)
  return normalized || getWorktreesRoot()
}

export function normalizeWorktreePath(value) {
  if (!value || typeof value !== 'string') return ''
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function sameWorktreePath(left, right) {
  const a = normalizeWorktreePath(left)
  const b = normalizeWorktreePath(right)
  return Boolean(a && b && a === b)
}

export async function canonicalPathForCompare(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return ''
  try {
    const real = await fs.realpath(targetPath)
    return normalizeWorktreePath(real)
  } catch {
    return normalizeWorktreePath(targetPath)
  }
}

export function isManagedWorktreePath(worktreePath, extraRoots = []) {
  if (!worktreePath || typeof worktreePath !== 'string') return false
  const target = normalizeWorktreePath(worktreePath)
  if (!target) return false
  const roots = [getWorktreesRoot(), ...(Array.isArray(extraRoots) ? extraRoots : [extraRoots])]
  for (const candidateRoot of roots) {
    const root = normalizeWorktreePath(candidateRoot)
    if (!root) continue
    const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`
    if (target.startsWith(prefix)) return true
  }
  return false
}

export function safeSegment(value, fallback = 'item', maxLength = 32) {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, maxLength)
  return cleaned || fallback
}

export function generateWorktreeBranchName(prefix = 'qf') {
  const safePrefix = normalizeBranchPrefix(prefix, 'qf')
  const stamp = Date.now().toString(36).slice(-5)
  const rand = randomBytes(2).toString('hex')
  return `${safePrefix}/wt-${stamp}-${rand}`
}

/**
 * Parse `git worktree list --porcelain` output into structured entries.
 * The first entry in git's porcelain output is always the main working tree.
 */
export function parseWorktreeListPorcelain(stdoutText) {
  const text = String(stdoutText || '').replace(/\r\n/g, '\n')
  const blocks = text.split(/\n\n+/).map((block) => block.trim()).filter(Boolean)
  const worktrees = []

  for (let index = 0; index < blocks.length; index += 1) {
    const lines = blocks[index].split('\n')
    const entry = {
      path: '',
      head: '',
      branch: undefined,
      detached: false,
      bare: false,
      locked: false,
      lockedReason: undefined,
      prunable: false,
      prunableReason: undefined,
      isMain: index === 0,
    }

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        entry.path = path.resolve(line.slice('worktree '.length).trim())
      } else if (line.startsWith('HEAD ')) {
        entry.head = line.slice('HEAD '.length).trim()
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim()
        entry.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
      } else if (line === 'detached') {
        entry.detached = true
      } else if (line === 'bare') {
        entry.bare = true
      } else if (line === 'locked' || line.startsWith('locked ')) {
        entry.locked = true
        const reason = line.slice('locked'.length).trim()
        if (reason) entry.lockedReason = reason
      } else if (line === 'prunable' || line.startsWith('prunable ')) {
        entry.prunable = true
        const reason = line.slice('prunable'.length).trim()
        if (reason) entry.prunableReason = reason
      }
    }

    if (entry.path) worktrees.push(entry)
  }

  return worktrees
}

async function readWorktreeIncludeEntries(mainWorkspaceRoot, extraEntries = []) {
  const rawLines = []
  const includeFile = path.join(mainWorkspaceRoot, DEFAULT_WORKTREE_INCLUDE_FILE)
  try {
    const content = await fs.readFile(includeFile, 'utf8')
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      rawLines.push(trimmed)
    }
  } catch {
    // .worktreeinclude is optional
  }

  if (Array.isArray(extraEntries)) {
    for (const entry of extraEntries) {
      if (typeof entry === 'string' && entry.trim()) rawLines.push(entry.trim())
    }
  }

  const unique = []
  const seen = new Set()
  for (const item of rawLines) {
    const normalized = item.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
    if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) continue
    if (normalized === '.git' || normalized.startsWith('.git/')) continue
    if (seen.has(normalized)) continue
    seen.add(normalized)
    unique.push(normalized)
    if (unique.length >= MAX_INCLUDE_ENTRIES) break
  }
  return unique
}

async function copyIncludedFile(mainWorkspaceRoot, worktreePath, relativePath) {
  const source = path.resolve(mainWorkspaceRoot, relativePath)
  const dest = path.resolve(worktreePath, relativePath)
  const relFromMain = path.relative(mainWorkspaceRoot, source)
  const relFromDest = path.relative(worktreePath, dest)
  if (!relFromMain || relFromMain.startsWith('..') || path.isAbsolute(relFromMain)) return null
  if (!relFromDest || relFromDest.startsWith('..') || path.isAbsolute(relFromDest)) return null

  let stat
  try {
    stat = await fs.lstat(source)
  } catch {
    return null
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return null
  if (stat.size > MAX_INCLUDE_FILE_BYTES) {
    return { path: relativePath, skipped: 'too_large' }
  }

  try {
    await fs.access(dest)
    return { path: relativePath, skipped: 'exists' }
  } catch {
    // destination does not exist — safe to copy
  }

  await fs.mkdir(path.dirname(dest), { recursive: true })
  await fs.copyFile(source, dest)
  return { path: relativePath, copied: true }
}

function runSetupCommand(command, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    })

    let output = ''
    const append = (chunk) => {
      if (output.length < 4000) output += chunk.toString('utf8')
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)

    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      killProcessTree(child)
      finish({ ok: false, error: `Setup command timed out after ${SETUP_COMMAND_TIMEOUT_MS}ms`, output: output.trim() })
    }, SETUP_COMMAND_TIMEOUT_MS)
    timer.unref?.()

    child.once('error', (error) => finish({ ok: false, error: error?.message || 'Setup command failed', output: output.trim() }))
    child.once('close', (code) => finish({
      ok: code === 0,
      exitCode: code,
      error: code === 0 ? undefined : `Setup command exited with code ${code}`,
      output: output.trim(),
    }))
  })
}

export async function runWorktreeBootstrap(mainWorkspaceRoot, worktreePath, options = {}) {
  const entries = await readWorktreeIncludeEntries(mainWorkspaceRoot, options.copyIgnoredFiles)
  const copiedFiles = []
  const skippedFiles = []

  for (const relativePath of entries) {
    try {
      const outcome = await copyIncludedFile(mainWorkspaceRoot, worktreePath, relativePath)
      if (!outcome) continue
      if (outcome.copied) copiedFiles.push(outcome.path)
      else if (outcome.skipped) skippedFiles.push(outcome)
    } catch (error) {
      skippedFiles.push({ path: relativePath, skipped: error?.message || 'copy_failed' })
    }
  }

  let setup = null
  const setupCommand = typeof options.setupCommand === 'string' ? options.setupCommand.trim() : ''
  if (setupCommand) {
    setup = await runSetupCommand(setupCommand, worktreePath)
  }

  return { copiedFiles, skippedFiles, setup }
}

export function createWorktreeError(message, statusCode = 400, errorCode, extra = {}) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (errorCode) error.errorCode = errorCode
  Object.assign(error, extra)
  return error
}

export async function pathExists(targetPath) {
  try {
    const stat = await fs.stat(targetPath)
    return stat.isDirectory()
  } catch {
    return false
  }
}

export async function countDirtyFiles(cwd, signal) {
  const result = await git(['status', '--porcelain=v1', '-z'], cwd, { allowFailure: true, signal })
  if (result.code !== 0) return 0
  const entries = result.stdout.toString('utf8').split('\0').filter(Boolean)
  let count = 0
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]
    count += 1
    if (entry[0] === 'R' || entry[1] === 'R' || entry[0] === 'C' || entry[1] === 'C') i += 1
  }
  return count
}

export async function aheadBehindCount(cwd, baseRef, signal) {
  if (!baseRef) return { ahead: 0, behind: 0 }
  const result = await git(['rev-list', '--left-right', '--count', `${baseRef}...HEAD`], cwd, { allowFailure: true, signal })
  if (result.code !== 0) return { ahead: 0, behind: 0 }
  const parts = result.stdout.toString('utf8').trim().split(/\s+/)
  const behind = Number.parseInt(parts[0] || '0', 10)
  const ahead = Number.parseInt(parts[1] || '0', 10)
  return {
    ahead: Number.isFinite(ahead) ? ahead : 0,
    behind: Number.isFinite(behind) ? behind : 0,
  }
}

export async function branchExists(cwd, branchName, signal) {
  if (!branchName) return false
  const result = await git(['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], cwd, { allowFailure: true, signal })
  return result.code === 0
}

export async function currentMainBranch(mainWorkspaceRoot, signal) {
  const result = await git(['branch', '--show-current'], mainWorkspaceRoot, { allowFailure: true, signal })
  const branch = result.stdout.toString('utf8').trim()
  if (branch) return branch
  return 'HEAD'
}
