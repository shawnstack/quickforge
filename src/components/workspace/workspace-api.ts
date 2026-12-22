import type {
  CommandLogResponse,
  GitBranchesResponse,
  GitCheckoutResponse,
  GitCommitDetailResponse,
  GitCommitFileDiffResponse,
  GitCommitPushResponse,
  GitCreateBranchResponse,
  GitFileDiffResponse,
  GitLogQueryOptions,
  GitLogResponse,
  GitOperationResponse,
  GitStatusResponse,
  GitWorktreeCreateResponse,
  GitWorktreeMergeResponse,
  GitWorktreeRemoveResponse,
  GitWorktreeRootInfoResponse,
  GitWorktreeSafetyResponse,
  GitWorktreesResponse,
  WorkspaceChildrenResponse,
  WorkspaceFileMetaResponse,
  WorkspaceFileResponse,
  WorkspaceResolvedPathResponse,
  WorkspaceSearchResponse,
} from './workspace-types'

export type WorkspaceApiError = Error & { status?: number }

/** 带结构化字段的 Worktree API 错误。 */
export type GitWorktreeApiError = WorkspaceApiError & {
  code?: string
  dirtyCount?: number
  unmergedCommits?: number
  conflicts?: string[]
  branch?: string
  existingPath?: string
}

function attachStructuredErrorFields(error: GitWorktreeApiError, payload: Record<string, unknown> | null) {
  if (typeof payload?.code === 'string') error.code = payload.code
  if (typeof payload?.dirtyCount === 'number') error.dirtyCount = payload.dirtyCount
  if (typeof payload?.unmergedCommits === 'number') error.unmergedCommits = payload.unmergedCommits
  if (Array.isArray(payload?.conflicts)) error.conflicts = payload.conflicts.filter((x): x is string => typeof x === 'string')
  if (typeof payload?.branch === 'string') error.branch = payload.branch
  if (typeof payload?.existingPath === 'string') error.existingPath = payload.existingPath
  return error
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed: ${response.status}`) as GitWorktreeApiError
    error.status = response.status
    throw attachStructuredErrorFields(error, payload)
  }
  return payload as T
}

async function postJson<T>(url: string, body: unknown, method: 'POST' | 'DELETE' = 'POST'): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed: ${response.status}`) as GitWorktreeApiError
    error.status = response.status
    throw attachStructuredErrorFields(error, payload)
  }
  return payload as T
}

function projectQuery(projectId: string, worktreePath?: string) {
  const base = `projectId=${encodeURIComponent(projectId)}`
  return worktreePath ? `${base}&worktreePath=${encodeURIComponent(worktreePath)}` : base
}

export function getWorkspaceChildren(projectId: string, path = '.', options: { limit?: number; cursor?: string; signal?: AbortSignal; worktreePath?: string } = {}) {
  const params = new URLSearchParams({ projectId, path })
  if (options.worktreePath) params.set('worktreePath', options.worktreePath)
  if (options.limit) params.set('limit', String(options.limit))
  if (options.cursor) params.set('cursor', options.cursor)
  return fetchJson<WorkspaceChildrenResponse>(`/api/workspace/children?${params}`, options.signal)
}

export function searchWorkspace(projectId: string, query: string, options: { limit?: number; signal?: AbortSignal; worktreePath?: string } = {}) {
  const params = new URLSearchParams({ projectId, query })
  if (options.worktreePath) params.set('worktreePath', options.worktreePath)
  if (options.limit) params.set('limit', String(options.limit))
  return fetchJson<WorkspaceSearchResponse>(`/api/workspace/search?${params}`, options.signal)
}

export function getWorkspaceFile(projectId: string, path: string, signal?: AbortSignal, worktreePath?: string) {
  return fetchJson<WorkspaceFileResponse>(`/api/workspace/file?${projectQuery(projectId, worktreePath)}&path=${encodeURIComponent(path)}`, signal)
}

/** 轻量元信息探测（不读文件内容），用于校验本地文件缓存快照。 */
export function getWorkspaceFileMeta(projectId: string, path: string, signal?: AbortSignal, worktreePath?: string) {
  return fetchJson<WorkspaceFileMetaResponse>(`/api/workspace/file?${projectQuery(projectId, worktreePath)}&path=${encodeURIComponent(path)}&meta=1`, signal)
}

export function resolveWorkspacePath(projectId: string, path: string, worktreePath?: string) {
  return postJson<WorkspaceResolvedPathResponse>('/api/workspace/resolve-path', {
    projectId,
    path,
    ...(worktreePath ? { worktreePath } : {}),
  })
}

/**
 * 读取 `run_command` 的命令日志（`<dataDir>/logs/commands/*.log`）。
 *
 * 日志在工作区之外，`/api/workspace/file` 会以 403 拒绝，因此走独立的受限端点；
 * 服务端用与 `read_file` 相同的 isCommandLogPath 判定，只放行命令日志目录。
 */
export function getCommandLog(sessionId: string, path: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ path })
  return fetchJson<CommandLogResponse>(`/api/agents/${encodeURIComponent(sessionId)}/command-log?${params}`, signal)
}

export type WorkspaceExternalOpenTarget = 'explorer' | 'vscode' | 'idea'

export function openWorkspaceExternal(projectId: string, path: string, target: WorkspaceExternalOpenTarget | 'presentation', worktreePath?: string) {
  return postJson<{ ok: true; opened: 'file' | 'directory'; target: typeof target }>(
    '/api/workspace/open-external',
    { projectId, path, target, ...(worktreePath ? { worktreePath } : {}) },
  )
}

export function openLocalFilesystemPath(path: string) {
  return postJson<{ ok: true; opened: 'file' | 'directory'; mode: 'default-app' | 'file-manager' }>(
    '/api/filesystem/open-local',
    { path },
  )
}

export async function downloadWorkspacePresentation(projectId: string, path: string) {
  const params = new URLSearchParams({ projectId, path })
  const response = await fetch(`/api/workspace/presentation-download?${params}`, { cache: 'no-store' })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error || `HTTP ${response.status}`)
  }
  return response.blob()
}

const GIT_STATUS_TIMEOUT_MS = 20_000

const GIT_STATUS_CACHE_TTL_MS = 1000

type GitStatusCacheEntry = { value: GitStatusResponse; expiresAt: number }

type GitStatusRequest = {
  controller: AbortController
  promise: Promise<GitStatusResponse>
  waiters: number
  settled: boolean
}

const gitStatusRequests = new Map<string, GitStatusRequest>()
const gitStatusCache = new Map<string, GitStatusCacheEntry>()
const gitStatusEpoch = new Map<string, number>()
const gitStatusKeyGeneration = new Map<string, number>()

/**
 * 缓存/在途共享按「项目 + worktree + 模式」分键：light 结果没有 additions/deletions，
 * 不得写入 full 键，也不得被 full 调用方复用；不同 worktree 也不得互相复用。
 */
function gitStatusCacheKey(projectId: string, light: boolean, worktreePath?: string) {
  const scopeKey = worktreePath ? `${projectId}::wt:${worktreePath}` : projectId
  return light ? `${scopeKey}::light` : scopeKey
}

function composeGitStatusSignal(external?: AbortSignal) {
  const controller = new AbortController()
  const abortWith = (reason: unknown) => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  const timer = setTimeout(() => {
    abortWith(new DOMException('Git status request timed out', 'TimeoutError'))
  }, GIT_STATUS_TIMEOUT_MS)
  const onExternalAbort = () => abortWith(external?.reason)
  if (external) {
    if (external.aborted) abortWith(external.reason)
    else external.addEventListener('abort', onExternalAbort)
  }
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer)
      external?.removeEventListener('abort', onExternalAbort)
    },
  }
}

function readGitStatusCache(cacheKey: string) {
  const entry = gitStatusCache.get(cacheKey)
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) {
    gitStatusCache.delete(cacheKey)
    return undefined
  }
  return entry.value
}

function writeGitStatusCache(cacheKey: string, value: GitStatusResponse) {
  gitStatusCache.set(cacheKey, { value, expiresAt: Date.now() + GIT_STATUS_CACHE_TTL_MS })
}

/** Git 写操作会改变仓库状态：立即失效缓存、摘除写前在途索引并自增 epoch，避免旧快照写回或被后续请求搭便车。 */
function invalidateGitStatusCache(projectId: string) {
  for (const key of [...gitStatusCache.keys()]) {
    if (key === projectId || key.startsWith(`${projectId}::`)) {
      gitStatusCache.delete(key)
    }
  }
  for (const key of [...gitStatusRequests.keys()]) {
    if (key === projectId || key.startsWith(`${projectId}::`)) {
      gitStatusRequests.delete(key)
    }
  }
  gitStatusEpoch.set(projectId, (gitStatusEpoch.get(projectId) ?? 0) + 1)
}

function acquireGitStatusRequest(projectId: string, cacheKey: string, url: string) {
  const existing = gitStatusRequests.get(cacheKey)
  if (existing && !existing.controller.signal.aborted) return existing

  const controller = new AbortController()
  const composed = composeGitStatusSignal(controller.signal)
  const epoch = gitStatusEpoch.get(projectId) ?? 0
  const generation = (gitStatusKeyGeneration.get(cacheKey) ?? 0) + 1
  gitStatusKeyGeneration.set(cacheKey, generation)
  const request: GitStatusRequest = {
    controller,
    promise: Promise.resolve({ isGitRepository: false, files: [] }),
    waiters: 0,
    settled: false,
  }
  request.promise = (async () => {
    try {
      const value = await fetchJson<GitStatusResponse>(url, composed.signal)
      if (
        (gitStatusEpoch.get(projectId) ?? 0) === epoch &&
        gitStatusKeyGeneration.get(cacheKey) === generation
      ) {
        writeGitStatusCache(cacheKey, value)
      }
      return value
    } finally {
      request.settled = true
      composed.dispose()
      if (gitStatusRequests.get(cacheKey) === request) gitStatusRequests.delete(cacheKey)
    }
  })()
  request.promise.catch(() => undefined)
  gitStatusRequests.set(cacheKey, request)
  return request
}

/**
 * 登记一个调用方：调用方 signal 只决定「该调用方是否继续等待」，
 * 任一调用方 abort 不影响其他调用方仍在等待的共享请求。
 */
function joinGitStatusRequest(cacheKey: string, request: GitStatusRequest, signal?: AbortSignal) {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Git status request aborted', 'AbortError'))
  }
  request.waiters += 1
  let released = false
  let rejectWaiter: (reason: unknown) => void = () => undefined
  const waiterAborted = new Promise<never>((_, reject) => { rejectWaiter = reject })
  const release = () => {
    if (released) return
    released = true
    signal?.removeEventListener('abort', onWaiterAbort)
    request.waiters -= 1
    if (request.waiters > 0 || request.settled || request.controller.signal.aborted) return
    if (gitStatusRequests.get(cacheKey) === request) gitStatusRequests.delete(cacheKey)
    request.controller.abort(new DOMException('All git status callers aborted', 'AbortError'))
  }
  const onWaiterAbort = () => {
    release()
    rejectWaiter(signal?.reason ?? new DOMException('Git status request aborted', 'AbortError'))
  }
  signal?.addEventListener('abort', onWaiterAbort)
  return Promise.race([request.promise, waiterAborted]).finally(release)
}

/**
 * 读取 git status。
 *
 * - 同 projectId + 同模式复用共享在途请求（同项目最多 1 条连接），各调用方按引用计数独立退出。
 * - 可选 `{ force: true }` 绕过短 TTL 缓存并摘除已有在途索引，供手动刷新使用。
 * - 可选 `{ light: true }` 请求 `light=1`（跳过服务端 numstat 与行数统计）；
 *   非 force 模式下若命中未过期 full 缓存或存在在途 full 请求，则直接复用超集结果，
 *   但 light 结果仍独立缓存，绝不写入或污染 full 缓存。
 */
export function getGitStatus(
  projectId: string,
  signal?: AbortSignal,
  options: { force?: boolean; light?: boolean; worktreePath?: string } = {},
) {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Git status request aborted', 'AbortError'))
  }
  const light = options.light === true
  const worktreePath = options.worktreePath
  const cacheKey = gitStatusCacheKey(projectId, light, worktreePath)
  const fullKey = gitStatusCacheKey(projectId, false, worktreePath)
  if (options.force) {
    gitStatusCache.delete(cacheKey)
    gitStatusRequests.delete(cacheKey)
  } else {
    const cached = readGitStatusCache(cacheKey) ?? (light ? readGitStatusCache(fullKey) : undefined)
    if (cached) return Promise.resolve(cached)
    if (light) {
      const existingFull = gitStatusRequests.get(fullKey)
      if (existingFull && !existingFull.controller.signal.aborted) {
        return joinGitStatusRequest(fullKey, existingFull, signal)
      }
    }
  }
  const url = `/api/git/status?${projectQuery(projectId, worktreePath)}${light ? '&light=1' : ''}`
  return joinGitStatusRequest(cacheKey, acquireGitStatusRequest(projectId, cacheKey, url), signal)
}

/**
 * Git 写操作会改变仓库状态：请求发出前与结束后均失效 status 缓存并摘除在途索引，
 * 避免写前或写中途发起的 status 读取拿到旧快照或回填缓存（不改变 postJson 本身行为）。
 */
function gitPostJson<T>(url: string, body: { projectId: string; [key: string]: unknown }) {
  invalidateGitStatusCache(body.projectId)
  return postJson<T>(url, body).finally(() => invalidateGitStatusCache(body.projectId))
}

const GIT_FILE_DIFF_TIMEOUT_MS = 10_000

export function getGitFileDiff(projectId: string, path: string, signal?: AbortSignal, worktreePath?: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Git file diff request timed out', 'TimeoutError'))
  }, GIT_FILE_DIFF_TIMEOUT_MS)
  const onExternalAbort = () => {
    if (!controller.signal.aborted) controller.abort(signal?.reason)
  }
  if (signal) {
    if (signal.aborted) onExternalAbort()
    else signal.addEventListener('abort', onExternalAbort)
  }
  return fetchJson<GitFileDiffResponse>(
    `/api/git/file-diff?${projectQuery(projectId, worktreePath)}&path=${encodeURIComponent(path)}`,
    controller.signal,
  ).finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onExternalAbort)
  })
}

export function stageGitFile(projectId: string, path: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/stage', { projectId, path, ...(worktreePath ? { worktreePath } : {}) })
}

export function stageAllGitChanges(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/stage-all', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function unstageGitFile(projectId: string, path: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/unstage', { projectId, path, ...(worktreePath ? { worktreePath } : {}) })
}

export function unstageAllGitChanges(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/unstage-all', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function restoreGitFile(projectId: string, path: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/restore', { projectId, path, ...(worktreePath ? { worktreePath } : {}) })
}

export function restoreGitPaths(projectId: string, paths: string[], worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/restore-paths', { projectId, paths, ...(worktreePath ? { worktreePath } : {}) })
}

export function restoreAllGitChanges(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/restore-all', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function fetchGitRemote(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/fetch', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function pullGitBranch(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/pull', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function getGitBranches(projectId: string, worktreePath?: string, signal?: AbortSignal) {
  return fetchJson<GitBranchesResponse>(`/api/git/branches?${projectQuery(projectId, worktreePath)}`, signal)
}

export function checkoutGitBranch(projectId: string, branch: string, worktreePath?: string) {
  return gitPostJson<GitCheckoutResponse>('/api/git/checkout', { projectId, branch, ...(worktreePath ? { worktreePath } : {}) })
}

export function createGitBranch(projectId: string, branch: string, worktreePath?: string) {
  return gitPostJson<GitCreateBranchResponse>('/api/git/create-branch', { projectId, branch, ...(worktreePath ? { worktreePath } : {}) })
}

export function getGitLog(projectId: string, worktreePath?: string, options: GitLogQueryOptions = {}) {
  const params = new URLSearchParams({ projectId })
  if (worktreePath) params.set('worktreePath', worktreePath)
  if (options.branch && options.branch !== 'all') params.set('branch', options.branch)
  if (options.author) params.set('author', options.author)
  if (options.search) params.set('search', options.search)
  if (typeof options.skip === 'number' && options.skip > 0) params.set('skip', String(options.skip))
  if (typeof options.limit === 'number' && options.limit > 0) params.set('limit', String(options.limit))
  return fetchJson<GitLogResponse>(`/api/git/log?${params}`, options.signal)
}

export function getGitCommitDetail(projectId: string, hash: string, worktreePath?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ projectId, hash })
  if (worktreePath) params.set('worktreePath', worktreePath)
  return fetchJson<GitCommitDetailResponse>(`/api/git/commit-detail?${params}`, signal)
}

export function getGitCommitFileDiff(projectId: string, hash: string, path: string, worktreePath?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ projectId, hash, path })
  if (worktreePath) params.set('worktreePath', worktreePath)
  return fetchJson<GitCommitFileDiffResponse>(`/api/git/commit-file-diff?${params}`, signal)
}

import type { Api, Model } from '@earendil-works/pi-ai'
import { modelReferenceFromModel } from '@/lib/model-reference'

export function generateGitCommitMessage(
  projectId: string,
  model: unknown,
  thinkingLevel: unknown,
  includeUnstaged: boolean,
  worktreePath?: string,
  options: { paths?: string[] } = {},
) {
  return postJson<{ message: string }>('/api/git/generate-commit-message', {
    projectId,
    ...(worktreePath ? { worktreePath } : {}),
    modelRef: model && typeof model === 'object' ? modelReferenceFromModel(model as Model<Api>) : undefined,
    model,
    thinkingLevel,
    includeUnstaged,
    ...(options.paths ? { paths: options.paths } : {}),
  })
}

export function commitGitChanges(
  projectId: string,
  message: string,
  includeUnstaged: boolean,
  worktreePath?: string,
  options: { paths?: string[]; amend?: boolean } = {},
) {
  return gitPostJson<GitOperationResponse>('/api/git/commit', {
    projectId,
    message,
    includeUnstaged,
    ...(worktreePath ? { worktreePath } : {}),
    ...(options.paths ? { paths: options.paths } : {}),
    ...(options.amend ? { amend: true } : {}),
  })
}

export function pushGitBranch(projectId: string, worktreePath?: string) {
  return gitPostJson<GitOperationResponse>('/api/git/push', { projectId, ...(worktreePath ? { worktreePath } : {}) })
}

export function commitAndPushGitChanges(
  projectId: string,
  message: string,
  includeUnstaged: boolean,
  worktreePath?: string,
  options: { paths?: string[]; amend?: boolean } = {},
) {
  return gitPostJson<GitCommitPushResponse>('/api/git/commit-and-push', {
    projectId,
    message,
    includeUnstaged,
    ...(worktreePath ? { worktreePath } : {}),
    ...(options.paths ? { paths: options.paths } : {}),
    ...(options.amend ? { amend: true } : {}),
  })
}

export function getGitWorktrees(projectId: string, signal?: AbortSignal) {
  return fetchJson<GitWorktreesResponse>(`/api/git/worktrees?${projectQuery(projectId)}`, signal)
}

export function getGitWorktreeSafety(projectId: string, worktreePath: string, baseBranch?: string) {
  const params = new URLSearchParams({ projectId, worktreePath })
  if (baseBranch) params.set('baseBranch', baseBranch)
  return fetchJson<GitWorktreeSafetyResponse>(`/api/git/worktrees/safety?${params}`)
}

export function createGitWorktreeApi(
  projectId: string,
  options: { branch?: string; baseBranch?: string; copyIgnoredFiles?: string[]; setupCommand?: string } = {},
) {
  invalidateGitStatusCache(projectId)
  return postJson<GitWorktreeCreateResponse>('/api/git/worktrees', {
    projectId,
    ...options,
  })
}

export function removeGitWorktreeApi(
  projectId: string,
  worktreePath: string,
  options: { force?: boolean; deleteBranch?: boolean; baseBranch?: string } = {},
) {
  invalidateGitStatusCache(projectId)
  return postJson<GitWorktreeRemoveResponse>(
    '/api/git/worktrees',
    { projectId, worktreePath, ...options },
    'DELETE',
  )
}

export function mergeGitWorktreeApi(
  projectId: string,
  worktreePath: string,
  options: {
    targetBranch?: string
    strategy?: 'merge' | 'squash'
    commitMessage?: string
    removeAfter?: boolean
    deleteBranchAfter?: boolean
  } = {},
) {
  invalidateGitStatusCache(projectId)
  return postJson<GitWorktreeMergeResponse>('/api/git/worktrees/merge', {
    projectId,
    worktreePath,
    ...options,
  })
}

export function pruneGitWorktreesApi(projectId: string) {
  invalidateGitStatusCache(projectId)
  return postJson<GitWorktreesResponse>('/api/git/worktrees/prune', { projectId })
}

export function getGitWorktreeRootInfo(signal?: AbortSignal) {
  return fetchJson<GitWorktreeRootInfoResponse>('/api/git/worktrees/root', signal)
}

export function openGitWorktreeRootFolder() {
  return postJson<{ ok: boolean; path: string }>('/api/git/worktrees/open-root', {})
}
