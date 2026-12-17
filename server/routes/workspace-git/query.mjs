import { promises as fs } from 'node:fs'
import {
  createWorkspacePathValidator,
  resolveWorkspacePath,
} from '../../utils/workspace.mjs'
import { git, isGitRepository, currentGitHead } from './process.mjs'

const MAX_GIT_LINE_COUNT_FILES = 100

const MAX_GIT_LINE_COUNT_FILE_BYTES = 1024 * 1024

const MAX_GIT_LINE_COUNT_TOTAL_BYTES = 10 * 1024 * 1024

const GIT_LINE_COUNT_CONCURRENCY = 6

function classifyStatus(x, y) {
  if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) return 'conflicted'
  if (x === '?' && y === '?') return 'untracked'
  if (x === 'R' || y === 'R') return 'renamed'
  if (x === 'A' || y === 'A' || x === 'C' || y === 'C') return 'added'
  if (x === 'D' || y === 'D') return 'deleted'
  return 'modified'
}

// `git status --porcelain=v1 --branch -z` 的第一条记录是 `## ...` 头记录（不是文件条目）
export function parseGitStatusHead(buffer) {
  const header = (buffer.toString('utf8').split('\0')[0] ?? '').trim()
  if (!header.startsWith('## ')) return undefined
  const rest = header.slice(3).trim()
  if (rest === 'HEAD (no branch)') return { branch: undefined, detached: true }
  if (rest.startsWith('No commits yet on ')) {
    const branch = rest.slice('No commits yet on '.length).split('...')[0].trim()
    return { branch: branch || undefined, detached: false }
  }
  const branch = rest.split('...')[0].trim()
  return { branch: branch || undefined, detached: false }
}

export function parseGitStatus(buffer) {
  const entries = buffer.toString('utf8').split('\0').filter(Boolean)
  const files = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (entry.startsWith('## ')) continue
    const x = entry[0] || ' '
    const y = entry[1] || ' '
    const status = classifyStatus(x, y)
    const file = {
      path: entry.slice(3).replace(/\\/g, '/'),
      status,
      staged: x !== ' ' && x !== '?',
      unstaged: y !== ' ' && y !== '?',
      conflict: status === 'conflicted',
      x,
      y,
    }
    if (x === 'R' || y === 'R' || x === 'C' || y === 'C') {
      const oldPath = entries[index + 1]
      if (oldPath) {
        file.oldPath = oldPath.replace(/\\/g, '/')
        index += 1
      }
    }
    files.push(file)
  }
  return files.sort((left, right) => left.path.localeCompare(right.path, undefined, { sensitivity: 'base' }))
}

async function currentGitBranch(workspaceRoot, signal) {
  return (await currentGitHead(workspaceRoot, signal)).branch
}

export async function assertValidBranchName(workspaceRoot, branch) {
  const value = typeof branch === 'string' ? branch.trim() : ''
  if (!value || value.length > 240 || /[\0\r\n]/.test(value)) {
    const error = new Error('Invalid branch name')
    error.statusCode = 400
    throw error
  }
  const result = await git(['check-ref-format', '--branch', value], workspaceRoot, { allowFailure: true })
  if (result.code !== 0) {
    const error = new Error('Invalid branch name')
    error.statusCode = 400
    throw error
  }
  return value
}

function branchSortKey(branch, current) {
  return [branch.name === current ? '0' : '1', branch.remote ? '1' : '0', branch.name.toLowerCase()].join(':')
}

export async function listGitBranches(context, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(context.workspaceRoot, signal))) return { isGitRepository: false, branches: [] }
  const current = await currentGitBranch(context.workspaceRoot, signal)
  const result = await git([
    'for-each-ref',
    '--format=%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(committerdate:iso8601-strict)%1f%(upstream:short)',
    'refs/heads',
    'refs/remotes',
  ], context.workspaceRoot, { signal })
  const branches = result.stdout.toString('utf8').split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [refname = '', name = '', commit = '', lastCommitAt = '', upstream = ''] = line.split('\x1f')
      const remote = refname.startsWith('refs/remotes/')
      return {
        name,
        current: name === current,
        remote,
        upstream: upstream || undefined,
        commit: commit || undefined,
        lastCommitAt: lastCommitAt || undefined,
      }
    })
    .filter((branch) => branch.name && !branch.name.endsWith('/HEAD'))
    .sort((left, right) => branchSortKey(left, current).localeCompare(branchSortKey(right, current)))
  return { isGitRepository: true, current, branches }
}

function parseGitDecorations(raw) {
  if (!raw) return []
  return raw.split(', ')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      if (entry === 'HEAD') return { name: 'HEAD', type: 'head' }
      if (entry.startsWith('HEAD -> ')) return { name: entry.slice('HEAD -> '.length), type: 'branch' }
      if (entry.startsWith('tag: ')) return { name: entry.slice('tag: '.length), type: 'tag' }
      if (entry.includes('/')) return { name: entry, type: 'remote' }
      return { name: entry, type: 'branch' }
    })
}

export async function listGitLog(context, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(context.workspaceRoot, signal))) return { isGitRepository: false, commits: [] }
  const result = await git([
    'log',
    '--all',
    '--date=iso-strict',
    '--max-count=200',
    '--format=%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e',
  ], context.workspaceRoot, { allowFailure: true, signal })
  if (result.code !== 0) return { isGitRepository: true, commits: [] }
  const commits = result.stdout.toString('utf8').split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash = '', shortHash = '', parents = '', author = '', date = '', decorations = '', subject = ''] = record.split('\x1f')
      return {
        hash,
        shortHash,
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        author,
        date,
        subject,
        decorations: parseGitDecorations(decorations),
      }
    })
  return { isGitRepository: true, commits }
}

function countGitStatus(files) {
  return files.reduce((counts, file) => {
    if (file.conflict) counts.conflicts += 1
    else if (file.status === 'untracked') counts.untracked += 1
    else {
      if (file.staged) counts.staged += 1
      if (file.unstaged) counts.unstaged += 1
    }
    counts.total += 1
    return counts
  }, { staged: 0, unstaged: 0, untracked: 0, conflicts: 0, total: 0 })
}

function countTextLines(text) {
  if (text.length === 0) return 0
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
}

/** 解析 `git diff --numstat -z` 输出，按 NUL 状态机消费重命名的 old/new 路径并防止空键污染。 */
export function parseGitNumstatZ(buffer) {
  const map = new Map()
  const tokens = buffer.toString('utf8').split('\0')
  for (let index = 0; index < tokens.length; index += 1) {
    const record = tokens[index]
    if (!record) continue
    const firstTab = record.indexOf('\t')
    if (firstTab < 0) continue
    const secondTab = record.indexOf('\t', firstTab + 1)
    if (secondTab < 0) continue
    const added = record.slice(0, firstTab)
    const removed = record.slice(firstTab + 1, secondTab)
    let rawPath = record.slice(secondTab + 1)
    if (rawPath === '') {
      const newPath = tokens[index + 2]
      index += 2
      if (!newPath) continue
      rawPath = newPath
    }
    if (added === '-' || removed === '-') continue
    const additions = Number(added)
    const deletions = Number(removed)
    if (!Number.isFinite(additions) || !Number.isFinite(deletions)) continue
    const normalizedPath = rawPath.replace(/\\/g, '/')
    if (!normalizedPath) continue
    map.set(normalizedPath, { additions, deletions })
  }
  return map
}

/** 工作区 vs HEAD 的每个文件增删行数（口径与 git diff --numstat 一致）。 */
async function collectNumstat(context, signal) {
  const result = await git(['diff', 'HEAD', '--numstat', '-z'], context.workspaceRoot, { allowFailure: true, signal })
  if (result.code !== 0) return new Map()
  return parseGitNumstatZ(result.stdout)
}

async function readUtf8FileAtMost(fullPath, maxBytes) {
  if (maxBytes === 0) return ''
  const handle = await fs.open(fullPath, 'r')
  try {
    const buffer = Buffer.allocUnsafe(maxBytes)
    let offset = 0
    while (offset < maxBytes) {
      const { bytesRead } = await handle.read(buffer, offset, maxBytes - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return buffer.subarray(0, offset).toString('utf8')
  } finally {
    await handle.close()
  }
}

async function poolMap(items, fn, concurrency) {
  const results = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

/** 通过远端 backend 统计未跟踪/新增文件行数，绝不访问宿主机本地 fs。 */
async function collectRemoteWorkspaceLineCounts(context, candidates, signal) {
  const backend = context?.backend
  if (!backend || typeof backend.stat !== 'function' || typeof backend.readFile !== 'function') {
    return new Map()
  }

  const inspected = await poolMap(candidates, async (file) => {
    try {
      const fullPath = resolveWorkspacePath(file.path, context)
      const stat = await backend.stat(fullPath, { allowSensitive: true, signal })
      const isFile = typeof stat?.isFile === 'function' ? stat.isFile() : stat?.isFile === true
      if (!isFile || !Number.isFinite(stat?.size) || stat.size < 0 || stat.size > MAX_GIT_LINE_COUNT_FILE_BYTES) {
        return null
      }
      return { file, fullPath, size: stat.size }
    } catch {
      return null
    }
  }, GIT_LINE_COUNT_CONCURRENCY)

  let totalBytes = 0
  const selected = []
  for (const entry of inspected) {
    if (!entry || totalBytes + entry.size > MAX_GIT_LINE_COUNT_TOTAL_BYTES) continue
    totalBytes += entry.size
    selected.push(entry)
  }

  const counts = await poolMap(selected, async ({ file, fullPath, size }) => {
    try {
      if (size === 0) return [file.path, 0]
      const res = await backend.readFile(fullPath, {
        encoding: 'utf8',
        maxBytes: size,
        allowSensitive: true,
        signal,
      })
      const content = typeof res?.content === 'string' ? res.content : ''
      return [file.path, countTextLines(content)]
    } catch {
      return null
    }
  }, GIT_LINE_COUNT_CONCURRENCY)
  return new Map(counts.filter(Boolean))
}

// 未跟踪文件不在 numstat 中，在有界预算内按工作区文件行数估算新增行
async function collectWorkspaceLineCounts(context, files, signal) {
  const candidates = files
    .filter((file) => file.status === 'untracked' || file.status === 'added')
    .slice(0, MAX_GIT_LINE_COUNT_FILES)
  if (candidates.length === 0) return new Map()

  if (context?.backend?.isRemote || context?.isRemote) {
    return collectRemoteWorkspaceLineCounts(context, candidates, signal)
  }

  const validateWorkspacePath = await createWorkspacePathValidator(context)
  const inspected = await poolMap(candidates, async (file) => {
    try {
      const fullPath = resolveWorkspacePath(file.path, context)
      await validateWorkspacePath(fullPath, { allowSensitive: true })
      const stat = await fs.stat(fullPath)
      if (!stat.isFile() || stat.size > MAX_GIT_LINE_COUNT_FILE_BYTES) return null
      return { file, fullPath, size: stat.size }
    } catch {
      return null
    }
  }, GIT_LINE_COUNT_CONCURRENCY)

  let totalBytes = 0
  const selected = []
  for (const entry of inspected) {
    if (!entry || totalBytes + entry.size > MAX_GIT_LINE_COUNT_TOTAL_BYTES) continue
    totalBytes += entry.size
    selected.push(entry)
  }

  const counts = await poolMap(selected, async ({ file, fullPath, size }) => {
    try {
      const stat = await fs.stat(fullPath)
      if (!stat.isFile() || stat.size > size) return null
      const content = await readUtf8FileAtMost(fullPath, size)
      return [file.path, countTextLines(content)]
    } catch {
      return null
    }
  }, GIT_LINE_COUNT_CONCURRENCY)
  return new Map(counts.filter(Boolean))
}

const inFlightGitStatus = new Map()

function resolveGitStatusScopeKey(target, explicitHostId = null) {
  if (!target) return ''
  if (typeof target === 'string') {
    return explicitHostId ? `ssh:${explicitHostId}:${target}` : target
  }
  const workspaceRoot = typeof target.workspaceRoot === 'string' ? target.workspaceRoot : ''
  if (!workspaceRoot) return ''
  const hostId = explicitHostId
    || target.remote?.hostId
    || (target.backend?.isRemote ? target.backend.hostId : null)
  return hostId ? `ssh:${hostId}:${workspaceRoot}` : workspaceRoot
}

function gitStatusInFlightKey(target, includeFileStats, explicitHostId = null) {
  const scope = resolveGitStatusScopeKey(target, explicitHostId)
  return `${scope}\0${includeFileStats ? 'full' : 'light'}`
}

function gitStatusAbortError() {
  return Object.assign(new Error('git status request aborted'), { code: 'ABORT_ERR', name: 'AbortError' })
}

/** 写操作完成后清除该仓库（含远端宿主作用域）的在途索引，防止后续读请求搭上写前快照的便车。 */
export function invalidateGitStatusInFlight(target, explicitHostId = null) {
  const scope = resolveGitStatusScopeKey(target, explicitHostId)
  if (!scope) return
  inFlightGitStatus.delete(`${scope}\0full`)
  inFlightGitStatus.delete(`${scope}\0light`)
}

async function runGitStatus(context, includeFileStats, signal) {
  const result = await git(
    ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--branch'],
    context.workspaceRoot,
    { allowFailure: true, signal },
  )
  if (result.code !== 0) return { isGitRepository: false, files: [] }
  const files = parseGitStatus(result.stdout)
  if (includeFileStats) {
    const numstat = await collectNumstat(context, signal)
    const fallbackFiles = files.filter((file) => !numstat.has(file.path))
    const workspaceLineCounts = await collectWorkspaceLineCounts(context, fallbackFiles, signal)
    for (const file of files) {
      const entry = numstat.get(file.path)
      if (entry) {
        file.additions = entry.additions
        file.deletions = entry.deletions
        continue
      }
      const count = workspaceLineCounts.get(file.path)
      if (typeof count === 'number') {
        file.additions = count
        file.deletions = 0
      }
    }
  }
  const parsedHead = parseGitStatusHead(result.stdout)
  const head = !parsedHead || parsedHead.detached ? await currentGitHead(context.workspaceRoot, signal) : parsedHead
  return {
    isGitRepository: true,
    branch: head.branch,
    detached: head.detached,
    counts: countGitStatus(files),
    files,
  }
}

function acquireGitStatusRun(key, context, includeFileStats) {
  const existing = inFlightGitStatus.get(key)
  if (existing) return existing

  const controller = new AbortController()
  const entry = {
    controller,
    waiters: 0,
    settled: false,
    promise: null,
  }
  entry.promise = runGitStatus(context, includeFileStats, controller.signal).finally(() => {
    entry.settled = true
    if (inFlightGitStatus.get(key) === entry) inFlightGitStatus.delete(key)
  })
  entry.promise.catch(() => undefined)
  inFlightGitStatus.set(key, entry)
  return entry
}

/**
 * 为并发调用方挂载独立的中止控制：单个调用方 abort 只退出自身等待，
 * 仅当所有等待方都退出且底层尚未结算时才中止共享 git 子进程。
 */
function joinGitStatusRun(key, entry, signal) {
  if (signal?.aborted) return Promise.reject(gitStatusAbortError())
  entry.waiters += 1
  let released = false
  let rejectWaiter = () => undefined
  const waiterAborted = new Promise((_, reject) => { rejectWaiter = reject })
  const release = () => {
    if (released) return
    released = true
    signal?.removeEventListener('abort', onWaiterAbort)
    entry.waiters -= 1
    if (entry.waiters > 0 || entry.settled || entry.controller.signal.aborted) return
    if (inFlightGitStatus.get(key) === entry) inFlightGitStatus.delete(key)
    entry.controller.abort()
  }
  const onWaiterAbort = () => {
    release()
    rejectWaiter(gitStatusAbortError())
  }
  signal?.addEventListener('abort', onWaiterAbort, { once: true })
  return Promise.race([entry.promise, waiterAborted]).finally(release)
}

/** 按仓库与统计模式对并发 status 查询做 single-flight 合并，不跨请求缓存以保证写后新鲜度。 */
export async function listGitStatus(context, options = {}) {
  const signal = options.signal
  const includeFileStats = options.includeFileStats !== false
  if (signal?.aborted) throw gitStatusAbortError()
  if (options.bypassInFlight) return runGitStatus(context, includeFileStats, signal)
  const key = gitStatusInFlightKey(context, includeFileStats)
  return joinGitStatusRun(key, acquireGitStatusRun(key, context, includeFileStats), signal)
}
