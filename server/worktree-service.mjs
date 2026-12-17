import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { projectContextFromId } from './project-config.mjs'
import {
  applyExecutionTargetOverride,
  createRemoteSshWorkspaceBackend,
  normalizePosixPath,
} from './workspace-backend/index.mjs'
import { listRemoteGitWorktrees } from './ssh/remote-worktree.mjs'
import { git, isGitRepository, assertValidBranchName } from './routes/workspace-git-service.mjs'
import { stopBackgroundCommandTasksForCwd } from './tools/process-control.mjs'
import { destroyTerminalSessionsForCwd } from './terminal/terminal-manager.mjs'
import { logger } from './utils/logger.mjs'
import {
  getWorktreesRoot, resolveWorktreesRoot, normalizeWorktreePath, sameWorktreePath,
  canonicalPathForCompare, isManagedWorktreePath, safeSegment, generateWorktreeBranchName,
  parseWorktreeListPorcelain, runWorktreeBootstrap, createWorktreeError, pathExists,
  countDirtyFiles, aheadBehindCount, branchExists, currentMainBranch,
} from './worktree-helpers.mjs'
import {
  DEFAULT_WORKTREE_SETTINGS, normalizeProjectWorktreeConfig, normalizeWorktreeSettings, readWorktreeSettings,
} from './worktree-settings.mjs'

export {
  getWorktreesRoot, resolveWorktreesRoot, normalizeWorktreePath, sameWorktreePath,
  isManagedWorktreePath, generateWorktreeBranchName, parseWorktreeListPorcelain,
}

const WINDOWS_REMOVE_RETRIES = 3
const WINDOWS_REMOVE_RETRY_DELAY_MS = 180

export async function listRawGitWorktrees(mainWorkspaceRoot, signal) {
  if (!(await isGitRepository(mainWorkspaceRoot, signal))) return []
  const result = await git(['worktree', 'list', '--porcelain'], mainWorkspaceRoot, { signal })
  return parseWorktreeListPorcelain(result.stdout.toString('utf8'))
}

export async function listGitWorktrees(mainWorkspaceRoot, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(mainWorkspaceRoot, signal))) {
    return { isGitRepository: false, mainBranch: undefined, worktrees: [] }
  }

  const rawList = await listRawGitWorktrees(mainWorkspaceRoot, signal)
  const mainEntry = rawList.find((item) => item.isMain)
  const mainBranch = mainEntry?.branch || await currentMainBranch(mainWorkspaceRoot, signal)
  const settings = options.worktreeSettings
    ? normalizeWorktreeSettings(options.worktreeSettings)
    : await readWorktreeSettings()
  const extraRoots = settings.rootDir ? [settings.rootDir] : []

  const enriched = await Promise.all(rawList.map(async (entry) => {
    const exists = await pathExists(entry.path)
    const managed = !entry.isMain && isManagedWorktreePath(entry.path, extraRoots)
    let dirtyCount = 0
    let ahead = 0
    let behind = 0

    if (exists && !entry.bare) {
      dirtyCount = await countDirtyFiles(entry.path, signal)
      if (!entry.isMain && mainBranch && mainBranch !== 'HEAD' && entry.branch !== mainBranch) {
        const diff = await aheadBehindCount(entry.path, mainBranch, signal)
        ahead = diff.ahead
        behind = diff.behind
      }
    }

    return {
      ...entry,
      exists,
      managed,
      dirtyCount,
      ahead,
      behind,
    }
  }))

  return {
    isGitRepository: true,
    mainBranch: mainBranch === 'HEAD' ? undefined : mainBranch,
    worktrees: enriched,
  }
}

/**
 * Verify that `worktreePath` is a registered worktree of the Git repository at
 * `mainWorkspaceRoot`. Prevents arbitrary filesystem paths from being injected
 * through workspace/git/terminal APIs.
 */
export async function assertValidProjectWorktree(mainWorkspaceRoot, worktreePath, options = {}) {
  const { allowMissing = false, signal } = options
  if (!worktreePath || typeof worktreePath !== 'string') {
    throw createWorktreeError('worktreePath is required', 400, 'WORKTREE_PATH_REQUIRED')
  }

  const rawList = await listRawGitWorktrees(mainWorkspaceRoot, signal)
  if (rawList.length === 0) {
    throw createWorktreeError('This project is not a Git repository', 400, 'NOT_A_GIT_REPOSITORY')
  }

  const requestedCanon = await canonicalPathForCompare(worktreePath)
  const requestedNorm = normalizeWorktreePath(worktreePath)

  let matched = null
  for (const entry of rawList) {
    if (normalizeWorktreePath(entry.path) === requestedNorm) {
      matched = entry
      break
    }
    const entryCanon = await canonicalPathForCompare(entry.path)
    if (entryCanon && entryCanon === requestedCanon) {
      matched = entry
      break
    }
  }

  if (!matched) {
    throw createWorktreeError('Worktree does not belong to this project', 403, 'INVALID_WORKTREE_PATH')
  }

  const exists = await pathExists(matched.path)
  if (!exists && !allowMissing) {
    throw createWorktreeError('Worktree directory no longer exists on disk', 404, 'WORKTREE_MISSING', {
      worktreePath: matched.path,
      branch: matched.branch,
    })
  }

  return { ...matched, exists }
}

/** Derive a RemoteSshWorkspaceBackend rooted at a validated remote worktree path. */
export function deriveRemoteWorktreeBackend(baseContext, worktreePath) {
  const normalizedPath = normalizePosixPath(worktreePath)
  if (typeof baseContext?.backend?.withWorkspaceRoot === 'function') {
    return baseContext.backend.withWorkspaceRoot(normalizedPath)
  }
  const r = baseContext?.remote
  return createRemoteSshWorkspaceBackend({
    hostId: r?.hostId || baseContext?.backend?.hostId,
    remotePath: normalizedPath,
    hostProfile: r ? { id: r.hostId, name: r.hostName, readOnly: r.readOnly, disallowYolo: r.disallowYolo } : undefined,
  })
}

/** Verify that `worktreePath` is a registered worktree of a remote SSH Git repository. */
export async function assertValidRemoteProjectWorktree(baseContext, worktreePath, options = {}) {
  const { allowMissing = false, signal } = options
  if (!worktreePath || typeof worktreePath !== 'string' || !worktreePath.trim()) {
    throw createWorktreeError('worktreePath is required', 400, 'WORKTREE_PATH_REQUIRED')
  }
  const listed = await listRemoteGitWorktrees(baseContext, { signal })
  if (!listed?.isGitRepository || !Array.isArray(listed.worktrees) || listed.worktrees.length === 0) {
    throw createWorktreeError('This remote project is not a Git repository', 400, 'NOT_A_GIT_REPOSITORY')
  }
  const requestedNorm = normalizePosixPath(worktreePath.trim())
  const matched = listed.worktrees.find((entry) => normalizePosixPath(entry.path) === requestedNorm)
  if (!matched) throw createWorktreeError('Worktree does not belong to this remote project', 403, 'INVALID_WORKTREE_PATH')
  if (!matched.exists && !allowMissing) {
    throw createWorktreeError('Worktree directory no longer exists on remote host', 404, 'WORKTREE_MISSING', { worktreePath: matched.path, branch: matched.branch })
  }
  return matched
}

/**
 * Resolve workspace context for a project with optional worktree override.
 * When `worktreePath` is absent or points to the main project root, returns the
 * standard `projectContextFromId(projectId)` context unchanged.
 */
export async function resolveWorkspaceContext(projectId, worktreePath, options = {}) {
  const baseContext = await applyExecutionTargetOverride(await projectContextFromId(projectId), options)
  const trimmed = typeof worktreePath === 'string' ? worktreePath.trim() : ''
  if (baseContext?.isRemote) {
    const mainRoot = normalizePosixPath(baseContext.mainWorkspaceRoot || baseContext.workspaceRoot || '/')
    if (!trimmed || normalizePosixPath(trimmed) === mainRoot) return baseContext
    const matched = await assertValidRemoteProjectWorktree(baseContext, trimmed, options)
    return {
      ...baseContext,
      workspaceRoot: matched.path,
      mainWorkspaceRoot: mainRoot,
      isWorktree: !matched.isMain,
      worktreePath: matched.path,
      worktreeBranch: matched.branch,
      backend: deriveRemoteWorktreeBackend(baseContext, matched.path),
    }
  }
  if (!trimmed || sameWorktreePath(trimmed, baseContext.workspaceRoot)) return baseContext
  const matched = await assertValidProjectWorktree(baseContext.workspaceRoot, trimmed, options)
  return {
    ...baseContext,
    workspaceRoot: matched.path,
    mainWorkspaceRoot: baseContext.workspaceRoot,
    isWorktree: !matched.isMain,
    worktreePath: matched.path,
    worktreeBranch: matched.branch,
  }
}

export async function createGitWorktree(project, options = {}) {
  if (!project?.path) {
    throw createWorktreeError('Project path is required', 400, 'PROJECT_PATH_REQUIRED')
  }
  const mainWorkspaceRoot = path.resolve(project.path)
  if (!(await isGitRepository(mainWorkspaceRoot))) {
    throw createWorktreeError('This project is not a Git repository', 400, 'NOT_A_GIT_REPOSITORY')
  }

  const settings = options.worktreeSettings
    ? normalizeWorktreeSettings(options.worktreeSettings)
    : await readWorktreeSettings()
  const projectWorktreeConfig = normalizeProjectWorktreeConfig(project.worktree)
  const extraRoots = settings.rootDir ? [settings.rootDir] : []
  const rawExisting = await listRawGitWorktrees(mainWorkspaceRoot)
  const defaultBaseBranch = projectWorktreeConfig.defaultBaseBranch || (await currentMainBranch(mainWorkspaceRoot))
  const requestedBase = typeof options.baseBranch === 'string' && options.baseBranch.trim()
    ? options.baseBranch.trim()
    : defaultBaseBranch

  const requestedBranch = typeof options.branch === 'string' && options.branch.trim()
    ? await assertValidBranchName(mainWorkspaceRoot, options.branch.trim())
    : generateWorktreeBranchName(options.branchPrefix || settings.branchPrefix || DEFAULT_WORKTREE_SETTINGS.branchPrefix)

  const checkedOutIn = rawExisting.find((entry) => entry.branch && entry.branch === requestedBranch)
  if (checkedOutIn) {
    throw createWorktreeError(
      `Branch "${requestedBranch}" is already checked out in ${checkedOutIn.isMain ? 'the main workspace' : checkedOutIn.path}`,
      409,
      'BRANCH_ALREADY_CHECKED_OUT',
      { existingPath: checkedOutIn.path, branch: requestedBranch },
    )
  }

  const shortId = randomBytes(3).toString('hex')
  const projectSeg = safeSegment(project.id || project.name, 'project', 36)
  const branchSeg = safeSegment(requestedBranch.replace(/\//g, '-'), 'wt', 32)
  const targetPath = options.customPath
    ? path.resolve(options.customPath)
    : path.join(resolveWorktreesRoot(settings.rootDir), projectSeg, `${shortId}-${branchSeg}`)

  await fs.mkdir(path.dirname(targetPath), { recursive: true })

  const localBranchAlreadyExists = await branchExists(mainWorkspaceRoot, requestedBranch)
  if (localBranchAlreadyExists) {
    await git(['worktree', 'add', targetPath, requestedBranch], mainWorkspaceRoot)
  } else {
    const args = ['worktree', 'add', '-b', requestedBranch, targetPath]
    if (requestedBase && requestedBase !== 'HEAD') args.push(requestedBase)
    await git(args, mainWorkspaceRoot)
  }

  const managed = isManagedWorktreePath(targetPath, extraRoots)
  let bootstrap = { copiedFiles: [], skippedFiles: [], setup: null }
  if (options.runBootstrap !== false) {
    bootstrap = await runWorktreeBootstrap(mainWorkspaceRoot, targetPath, {
      copyIgnoredFiles: options.copyIgnoredFiles ?? projectWorktreeConfig.copyIgnoredFiles,
      setupCommand: options.setupCommand ?? projectWorktreeConfig.setupCommand,
    })
  }

  const createdAt = new Date().toISOString()
  logger.info('Created git worktree', {
    projectId: project.id,
    path: targetPath,
    branch: requestedBranch,
    baseBranch: requestedBase === 'HEAD' ? undefined : requestedBase,
    managed,
  })

  return {
    path: targetPath,
    branch: requestedBranch,
    baseBranch: requestedBase === 'HEAD' ? undefined : requestedBase,
    managed,
    createdAt,
    bootstrap,
  }
}

export async function inspectWorktreeSafety(mainWorkspaceRoot, worktreePath, baseBranch) {
  const matched = await assertValidProjectWorktree(mainWorkspaceRoot, worktreePath, { allowMissing: true })
  if (!matched.exists) {
    return {
      exists: false,
      isMain: matched.isMain,
      branch: matched.branch,
      dirtyCount: 0,
      unmergedCommits: 0,
    }
  }

  const dirtyCount = await countDirtyFiles(matched.path)
  const compareBase = baseBranch || await currentMainBranch(mainWorkspaceRoot)
  let unmergedCommits = 0
  if (compareBase && compareBase !== 'HEAD' && matched.branch !== compareBase) {
    const diff = await aheadBehindCount(matched.path, compareBase)
    unmergedCommits = diff.ahead
  }

  return {
    exists: true,
    isMain: matched.isMain,
    branch: matched.branch,
    dirtyCount,
    unmergedCommits,
  }
}

export function releaseWorktreeHandles(worktreePath) {
  const stoppedCommands = stopBackgroundCommandTasksForCwd(worktreePath)
  const closedTerminals = destroyTerminalSessionsForCwd(worktreePath)
  return { stoppedCommands, closedTerminals }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function removeGitWorktree(mainWorkspaceRoot, worktreePath, options = {}) {
  const { force = false, deleteBranch = false, baseBranch, onBeforeRemove } = options
  const safety = await inspectWorktreeSafety(mainWorkspaceRoot, worktreePath, baseBranch)
  if (safety.isMain) {
    throw createWorktreeError('Cannot remove the main workspace worktree', 400, 'CANNOT_REMOVE_MAIN_WORKTREE')
  }

  if (safety.exists && !force && (safety.dirtyCount > 0 || safety.unmergedCommits > 0)) {
    throw createWorktreeError(
      'Worktree has uncommitted changes or unmerged commits',
      409,
      'WORKTREE_DIRTY_OR_UNMERGED',
      {
        dirtyCount: safety.dirtyCount,
        unmergedCommits: safety.unmergedCommits,
        branch: safety.branch,
      },
    )
  }

  const resolvedTarget = path.resolve(worktreePath)
  if (typeof onBeforeRemove === 'function') {
    await onBeforeRemove(resolvedTarget)
  }
  const released = releaseWorktreeHandles(resolvedTarget)

  if (!safety.exists) {
    await git(['worktree', 'prune'], mainWorkspaceRoot)
  } else {
    const removeArgs = ['worktree', 'remove']
    if (force) removeArgs.push('--force')
    removeArgs.push(resolvedTarget)

    const attempts = process.platform === 'win32' ? WINDOWS_REMOVE_RETRIES : 1
    let lastError = null
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0 || (process.platform === 'win32' && (released.stoppedCommands > 0 || released.closedTerminals > 0))) {
        await delay(WINDOWS_REMOVE_RETRY_DELAY_MS)
      }
      try {
        await git(removeArgs, mainWorkspaceRoot)
        lastError = null
        break
      } catch (error) {
        lastError = error
      }
    }
    if (lastError) throw lastError
  }

  let deletedBranch = null
  if (deleteBranch && safety.branch) {
    const deleteFlag = force ? '-D' : '-d'
    const branchResult = await git(['branch', deleteFlag, safety.branch], mainWorkspaceRoot, { allowFailure: true })
    if (branchResult.code === 0) deletedBranch = safety.branch
  }

  logger.info('Removed git worktree', {
    mainWorkspaceRoot,
    removedPath: resolvedTarget,
    deletedBranch,
    force,
    released,
  })

  return {
    ok: true,
    removedPath: resolvedTarget,
    deletedBranch,
    released,
  }
}

export async function pruneGitWorktrees(mainWorkspaceRoot) {
  if (!(await isGitRepository(mainWorkspaceRoot))) {
    throw createWorktreeError('This project is not a Git repository', 400, 'NOT_A_GIT_REPOSITORY')
  }
  await git(['worktree', 'prune'], mainWorkspaceRoot)
  return listGitWorktrees(mainWorkspaceRoot)
}

async function listConflictedFiles(cwd) {
  const result = await git(['diff', '--name-only', '--diff-filter=U'], cwd, { allowFailure: true })
  if (result.code !== 0) return []
  return result.stdout.toString('utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

export async function mergeGitWorktree(mainWorkspaceRoot, worktreePath, options = {}) {
  const {
    targetBranch: requestedTargetBranch,
    strategy = 'merge',
    commitMessage,
    removeAfter = false,
    deleteBranchAfter = false,
    onBeforeRemove,
  } = options

  if (strategy !== 'merge' && strategy !== 'squash') {
    throw createWorktreeError('Invalid merge strategy; expected "merge" or "squash"', 400, 'INVALID_MERGE_STRATEGY')
  }

  const matched = await assertValidProjectWorktree(mainWorkspaceRoot, worktreePath)
  if (matched.isMain) {
    throw createWorktreeError('Cannot merge the main workspace into itself', 400, 'CANNOT_MERGE_MAIN_WORKTREE')
  }
  if (!matched.branch) {
    throw createWorktreeError('Worktree is in detached HEAD state and has no branch to merge', 400, 'WORKTREE_DETACHED_HEAD')
  }

  const wtDirtyCount = await countDirtyFiles(matched.path)
  if (wtDirtyCount > 0) {
    throw createWorktreeError(
      'Worktree has uncommitted changes. Commit or discard them before merging.',
      409,
      'WORKTREE_HAS_UNCOMMITTED_CHANGES',
      { dirtyCount: wtDirtyCount },
    )
  }

  const mainDirtyCount = await countDirtyFiles(mainWorkspaceRoot)
  if (mainDirtyCount > 0) {
    throw createWorktreeError(
      'Main workspace has uncommitted changes. Commit or stash them before merging.',
      409,
      'MAIN_WORKSPACE_DIRTY',
      { dirtyCount: mainDirtyCount },
    )
  }

  const currentMain = await currentMainBranch(mainWorkspaceRoot)
  const targetBranch = typeof requestedTargetBranch === 'string' && requestedTargetBranch.trim()
    ? await assertValidBranchName(mainWorkspaceRoot, requestedTargetBranch.trim())
    : currentMain

  if (!targetBranch || targetBranch === 'HEAD') {
    throw createWorktreeError('Main workspace is in detached HEAD state; specify a target branch.', 400, 'MAIN_DETACHED_HEAD')
  }
  if (targetBranch === matched.branch) {
    throw createWorktreeError('Target branch cannot be the same as the worktree branch', 400, 'SAME_BRANCH_MERGE')
  }

  if (currentMain !== targetBranch) {
    await git(['checkout', targetBranch], mainWorkspaceRoot)
  }

  const aheadInfo = await aheadBehindCount(matched.path, targetBranch)
  if (aheadInfo.ahead === 0) {
    let removedWorktree = false
    let deletedBranch = null
    if (removeAfter) {
      const removal = await removeGitWorktree(mainWorkspaceRoot, matched.path, {
        force: true,
        deleteBranch: deleteBranchAfter,
        baseBranch: targetBranch,
        onBeforeRemove,
      })
      removedWorktree = removal.ok
      deletedBranch = removal.deletedBranch
    }
    return {
      ok: true,
      alreadyUpToDate: true,
      mergedBranch: matched.branch,
      targetBranch,
      strategy,
      commitHash: null,
      removedWorktree,
      deletedBranch,
    }
  }

  if (strategy === 'merge') {
    const mergeArgs = ['merge', '--no-ff', matched.branch]
    if (typeof commitMessage === 'string' && commitMessage.trim()) {
      mergeArgs.push('-m', commitMessage.trim())
    } else {
      mergeArgs.push('--no-edit')
    }
    const result = await git(mergeArgs, mainWorkspaceRoot, { allowFailure: true })
    if (result.code !== 0) {
      const conflicts = await listConflictedFiles(mainWorkspaceRoot)
      await git(['merge', '--abort'], mainWorkspaceRoot, { allowFailure: true })
      throw createWorktreeError(
        conflicts.length > 0
          ? `Merge conflicts in ${conflicts.length} file(s); merge was aborted to keep main workspace clean.`
          : (result.stderr || 'Git merge failed'),
        409,
        conflicts.length > 0 ? 'MERGE_CONFLICT' : 'MERGE_FAILED',
        { conflicts, mergedBranch: matched.branch, targetBranch },
      )
    }
  } else {
    const squashResult = await git(['merge', '--squash', matched.branch], mainWorkspaceRoot, { allowFailure: true })
    if (squashResult.code !== 0) {
      const conflicts = await listConflictedFiles(mainWorkspaceRoot)
      await git(['reset', '--merge'], mainWorkspaceRoot, { allowFailure: true })
      throw createWorktreeError(
        conflicts.length > 0
          ? `Squash merge conflicts in ${conflicts.length} file(s); merge was aborted to keep main workspace clean.`
          : (squashResult.stderr || 'Git squash merge failed'),
        409,
        conflicts.length > 0 ? 'MERGE_CONFLICT' : 'MERGE_FAILED',
        { conflicts, mergedBranch: matched.branch, targetBranch },
      )
    }
    const message = typeof commitMessage === 'string' && commitMessage.trim()
      ? commitMessage.trim()
      : `Merge worktree branch ${matched.branch}`
    await git(['commit', '-m', message], mainWorkspaceRoot)
  }

  const headHashResult = await git(['rev-parse', '--short', 'HEAD'], mainWorkspaceRoot, { allowFailure: true })
  const commitHash = headHashResult.code === 0 ? headHashResult.stdout.toString('utf8').trim() : null

  let removedWorktree = false
  let deletedBranch = null
  if (removeAfter) {
    const removal = await removeGitWorktree(mainWorkspaceRoot, matched.path, {
      force: true,
      deleteBranch: deleteBranchAfter,
      baseBranch: targetBranch,
      onBeforeRemove,
    })
    removedWorktree = removal.ok
    deletedBranch = removal.deletedBranch
  }

  logger.info('Merged git worktree into target branch', {
    mainWorkspaceRoot,
    mergedBranch: matched.branch,
    targetBranch,
    strategy,
    commitHash,
    removedWorktree,
    deletedBranch,
  })

  return {
    ok: true,
    alreadyUpToDate: false,
    mergedBranch: matched.branch,
    targetBranch,
    strategy,
    commitHash,
    removedWorktree,
    deletedBranch,
  }
}
