import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { normalizePosixPath } from '../workspace-backend/path-ops.mjs'
import { createRemoteSshWorkspaceBackend } from '../workspace-backend/remote-ssh-backend.mjs'
import { generateWorktreeBranchName, safeSegment } from '../worktree-helpers.mjs'

function createWorktreeError(message, statusCode = 400, errorCode, extra = {}) {
  const err = new Error(message)
  err.statusCode = statusCode
  if (errorCode) err.errorCode = errorCode
  Object.assign(err, extra)
  return err
}

function sameRemotePath(a, b) {
  if (!a || !b) return false
  return normalizePosixPath(a) === normalizePosixPath(b)
}

function parseRemoteWorktreePorcelain(stdoutText) {
  const text = String(stdoutText || '').replace(/\r\n/g, '\n')
  const blocks = text.split(/\n\n+/).map((b) => b.trim()).filter(Boolean)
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
        entry.path = normalizePosixPath(line.slice('worktree '.length).trim())
      } else if (line.startsWith('HEAD ')) {
        entry.head = line.slice('HEAD '.length).trim()
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim()
        entry.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
      } else if (line === 'detached') {
        entry.detached = true
      } else if (line === 'bare') {
        entry.bare = true
      } else if (line === 'locked') {
        entry.locked = true
      } else if (line.startsWith('locked ')) {
        entry.locked = true
        entry.lockedReason = line.slice('locked '.length).trim()
      } else if (line === 'prunable') {
        entry.prunable = true
      } else if (line.startsWith('prunable ')) {
        entry.prunable = true
        entry.prunableReason = line.slice('prunable '.length).trim()
      }
    }
    if (entry.path) worktrees.push(entry)
  }
  return worktrees
}

async function isRemoteGitRepo(backend, cwd, signal) {
  const res = await backend.execGit(['rev-parse', '--is-inside-work-tree'], { cwd, allowFailure: true, signal })
  return res.code === 0 && res.stdout.toString('utf8').trim() === 'true'
}

async function remoteCurrentBranch(backend, cwd, signal) {
  const sym = await backend.execGit(['symbolic-ref', '--short', 'HEAD'], { cwd, allowFailure: true, signal })
  if (sym.code === 0) {
    const name = sym.stdout.toString('utf8').trim()
    if (name) return name
  }
  return 'HEAD'
}

async function remoteBranchExists(backend, cwd, branch) {
  const res = await backend.execGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd, allowFailure: true })
  return res.code === 0
}

async function remotePathExists(backend, targetPath) {
  try {
    await backend.stat(targetPath, { unscoped: true, allowSensitive: true })
    return true
  } catch {
    return false
  }
}

async function remoteWorktreesRoot(backend) {
  const info = await backend.inspect()
  const home = normalizePosixPath(info?.homedir || '/tmp')
  return path.posix.join(home, '.quickforge-server', 'worktrees')
}

async function remoteWorktreeDirtyCount(backend, wtPath, signal) {
  const res = await backend.execGit(['status', '--porcelain=v1', '-z'], { cwd: wtPath, allowFailure: true, signal })
  if (res.code !== 0) return 0
  return res.stdout.toString('utf8').split('\0').filter((token) => token.length > 0).length
}

async function remoteAheadBehind(backend, mainRoot, branch, baseBranch, signal) {
  if (!branch || !baseBranch || branch === baseBranch) return { ahead: 0, behind: 0 }
  const res = await backend.execGit(['rev-list', '--left-right', '--count', `${baseBranch}...${branch}`], {
    cwd: mainRoot,
    allowFailure: true,
    signal,
  })
  if (res.code !== 0) return { ahead: 0, behind: 0 }
  const parts = res.stdout.toString('utf8').trim().split(/\s+/).map((n) => Number.parseInt(n, 10))
  return {
    behind: Number.isFinite(parts[0]) ? parts[0] : 0,
    ahead: Number.isFinite(parts[1]) ? parts[1] : 0,
  }
}

/** List all Git worktrees on a remote SSH host via qf-remote. */
export async function listRemoteGitWorktrees(context, options = {}) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  const signal = options.signal
  if (!(await isRemoteGitRepo(backend, mainRoot, signal))) {
    return { isGitRepository: false, mainBranch: undefined, worktrees: [] }
  }
  const res = await backend.execGit(['worktree', 'list', '--porcelain'], { cwd: mainRoot, signal })
  const raw = parseRemoteWorktreePorcelain(res.stdout.toString('utf8'))
  const mainBranch = await remoteCurrentBranch(backend, mainRoot, signal)
  const managedRoot = await remoteWorktreesRoot(backend)
  const managedPrefix = `${managedRoot.replace(/\/+$/, '')}/`

  const worktrees = await Promise.all(raw.map(async (entry) => {
    const exists = await remotePathExists(backend, entry.path)
    const dirtyCount = exists ? await remoteWorktreeDirtyCount(backend, entry.path, signal) : 0
    const { ahead, behind } = !entry.isMain && entry.branch
      ? await remoteAheadBehind(backend, mainRoot, entry.branch, mainBranch, signal)
      : { ahead: 0, behind: 0 }
    return {
      ...entry,
      exists,
      managed: !entry.isMain && entry.path.startsWith(managedPrefix),
      dirtyCount,
      ahead,
      behind,
    }
  }))

  return {
    isGitRepository: true,
    mainBranch: mainBranch === 'HEAD' ? undefined : mainBranch,
    worktrees,
  }
}

/** Create an isolated Git worktree on the remote SSH machine under ~/.quickforge-server/worktrees/. */
export async function createRemoteGitWorktree(context, options = {}) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  if (!(await isRemoteGitRepo(backend, mainRoot))) {
    throw createWorktreeError('This remote project is not a Git repository', 400, 'NOT_A_GIT_REPOSITORY')
  }

  const listRes = await backend.execGit(['worktree', 'list', '--porcelain'], { cwd: mainRoot })
  const existing = parseRemoteWorktreePorcelain(listRes.stdout.toString('utf8'))
  const defaultBase = await remoteCurrentBranch(backend, mainRoot)
  const requestedBase = typeof options.baseBranch === 'string' && options.baseBranch.trim()
    ? options.baseBranch.trim()
    : defaultBase
  const requestedBranch = typeof options.branch === 'string' && options.branch.trim()
    ? options.branch.trim()
    : generateWorktreeBranchName()

  const validBranch = await backend.execGit(['check-ref-format', '--branch', requestedBranch], { cwd: mainRoot, allowFailure: true })
  if (validBranch.code !== 0) {
    throw createWorktreeError(`Invalid branch name: ${requestedBranch}`, 400, 'INVALID_BRANCH_NAME')
  }

  const checkedOut = existing.find((entry) => entry.branch && entry.branch === requestedBranch)
  if (checkedOut) {
    throw createWorktreeError(
      `Branch "${requestedBranch}" is already checked out in ${checkedOut.isMain ? 'the main workspace' : checkedOut.path}`,
      409,
      'BRANCH_ALREADY_CHECKED_OUT',
      { existingPath: checkedOut.path, branch: requestedBranch },
    )
  }

  const shortId = randomBytes(3).toString('hex')
  const projectSeg = safeSegment(context.project?.id || context.project?.name, 'project', 36)
  const branchSeg = safeSegment(requestedBranch.replace(/\//g, '-'), 'wt', 32)
  const managedRoot = await remoteWorktreesRoot(backend)
  const targetPath = options.customPath
    ? normalizePosixPath(options.customPath)
    : path.posix.join(managedRoot, projectSeg, `${shortId}-${branchSeg}`)

  const { rpc } = await backend.ensureConnected()
  await rpc.call('fs.mkdir', { path: path.posix.dirname(targetPath), recursive: true })

  if (await remoteBranchExists(backend, mainRoot, requestedBranch)) {
    await backend.execGit(['worktree', 'add', targetPath, requestedBranch], { cwd: mainRoot })
  } else {
    const args = ['worktree', 'add', '-b', requestedBranch, targetPath]
    if (requestedBase && requestedBase !== 'HEAD') args.push(requestedBase)
    await backend.execGit(args, { cwd: mainRoot })
  }

  return {
    path: targetPath,
    branch: requestedBranch,
    baseBranch: requestedBase === 'HEAD' ? undefined : requestedBase,
    managed: targetPath.startsWith(`${managedRoot.replace(/\/+$/, '')}/`),
    createdAt: new Date().toISOString(),
    bootstrap: { copiedFiles: [], skippedFiles: [], setup: null },
  }
}

/** Inspect dirty files and unmerged commits for a remote SSH Git worktree before removal. */
export async function inspectRemoteWorktreeSafety(context, worktreePath, baseBranch) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  const listed = await listRemoteGitWorktrees(context)
  const matched = listed.worktrees.find((wt) => sameRemotePath(wt.path, worktreePath))
  if (!matched) {
    throw createWorktreeError('Worktree does not belong to this remote project', 403, 'INVALID_WORKTREE_PATH')
  }
  const effectiveBase = baseBranch || listed.mainBranch
  const { ahead } = matched.branch && effectiveBase
    ? await remoteAheadBehind(backend, mainRoot, matched.branch, effectiveBase)
    : { ahead: 0 }
  return {
    path: matched.path,
    branch: matched.branch,
    exists: matched.exists,
    dirtyCount: matched.dirtyCount,
    unmergedCommits: ahead,
    baseBranch: effectiveBase,
    safeToDelete: !matched.isMain && matched.dirtyCount === 0 && ahead === 0,
  }
}

/** Remove a remote SSH Git worktree and optionally delete its branch. */
export async function removeRemoteGitWorktree(context, worktreePath, options = {}) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  const safety = await inspectRemoteWorktreeSafety(context, worktreePath, options.baseBranch)
  if (!options.force && (safety.dirtyCount > 0 || safety.unmergedCommits > 0)) {
    throw createWorktreeError(
      'Remote worktree has uncommitted changes or unmerged commits',
      409,
      'WORKTREE_NOT_CLEAN',
      { dirtyCount: safety.dirtyCount, unmergedCommits: safety.unmergedCommits, branch: safety.branch },
    )
  }
  const args = ['worktree', 'remove', ...(options.force ? ['--force'] : []), safety.path]
  await backend.execGit(args, { cwd: mainRoot })
  let deletedBranch = false
  if (options.deleteBranch && safety.branch) {
    const res = await backend.execGit(['branch', options.force ? '-D' : '-d', safety.branch], { cwd: mainRoot, allowFailure: true })
    deletedBranch = res.code === 0
  }
  return { ok: true, removedPath: safety.path, branch: safety.branch, deletedBranch }
}

/** Prune stale worktree metadata on a remote SSH Git repository. */
export async function pruneRemoteGitWorktrees(context) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  await backend.execGit(['worktree', 'prune'], { cwd: mainRoot })
  return { ok: true }
}

/** Merge or squash-merge a remote SSH worktree branch back into targetBranch on the remote machine. */
export async function mergeRemoteGitWorktree(context, worktreePath, options = {}) {
  const backend = context.backend
  const mainRoot = context.mainWorkspaceRoot || context.workspaceRoot
  const safety = await inspectRemoteWorktreeSafety(context, worktreePath, options.targetBranch)
  if (!safety.branch) {
    throw createWorktreeError('Cannot merge a detached remote worktree', 400, 'DETACHED_WORKTREE')
  }
  if (safety.dirtyCount > 0) {
    throw createWorktreeError('Commit or discard changes in the remote worktree before merging', 409, 'WORKTREE_DIRTY', { dirtyCount: safety.dirtyCount })
  }
  const targetBranch = options.targetBranch || safety.baseBranch || await remoteCurrentBranch(backend, mainRoot)
  if (targetBranch && targetBranch !== 'HEAD') {
    await backend.execGit(['checkout', targetBranch], { cwd: mainRoot })
  }
  const strategy = options.strategy === 'squash' ? 'squash' : 'merge'
  if (strategy === 'squash') {
    await backend.execGit(['merge', '--squash', safety.branch], { cwd: mainRoot })
    const msg = (options.commitMessage || `Merge worktree branch ${safety.branch}`).trim()
    await backend.execGit(['commit', '-m', msg], { cwd: mainRoot })
  } else {
    const args = ['merge', '--no-ff', safety.branch]
    if (options.commitMessage) args.push('-m', options.commitMessage)
    await backend.execGit(args, { cwd: mainRoot })
  }
  let removedWorktree = false
  let deletedBranch = false
  if (options.removeAfter) {
    const removed = await removeRemoteGitWorktree(context, safety.path, {
      force: true,
      deleteBranch: options.deleteBranchAfter === true,
      baseBranch: targetBranch,
    })
    removedWorktree = true
    deletedBranch = removed.deletedBranch
  }
  return { ok: true, targetBranch, mergedBranch: safety.branch, strategy, removedWorktree, deletedBranch }
}

/** Create an isolated remote worktree and derived WorkspaceContext for a subagent. */
export async function createSubagentRemoteWorktree(parentContext) {
  const created = await createRemoteGitWorktree(parentContext, {
    branch: generateWorktreeBranchName('qf-sub'),
  })
  const backend = createRemoteSshWorkspaceBackend({
    hostId: parentContext.remote?.hostId || parentContext.backend?.hostId,
    remotePath: created.path,
    hostProfile: parentContext.remote ? {
      id: parentContext.remote.hostId,
      name: parentContext.remote.hostName,
      readOnly: parentContext.remote.readOnly,
      disallowYolo: parentContext.remote.disallowYolo,
    } : undefined,
  })
  return {
    worktree: created,
    projectContext: {
      ...parentContext,
      workspaceRoot: created.path,
      mainWorkspaceRoot: parentContext.mainWorkspaceRoot || parentContext.workspaceRoot,
      isWorktree: true,
      worktreePath: created.path,
      worktreeBranch: created.branch,
      backend,
    },
  }
}

/** Settle an isolated remote subagent worktree: auto-remove if clean, keep if modified/committed. */
export async function settleSubagentRemoteWorktree(parentContext, wt) {
  const safety = await inspectRemoteWorktreeSafety(parentContext, wt.path, wt.baseBranch)
  if (safety.exists && safety.dirtyCount === 0 && safety.unmergedCommits === 0) {
    await removeRemoteGitWorktree(parentContext, wt.path, {
      force: true,
      deleteBranch: true,
      baseBranch: wt.baseBranch,
    })
    return { path: wt.path, branch: wt.branch, baseBranch: wt.baseBranch, cleaned: true, dirtyCount: 0, unmergedCommits: 0 }
  }
  return { path: wt.path, branch: wt.branch, baseBranch: wt.baseBranch, cleaned: false, dirtyCount: safety.dirtyCount, unmergedCommits: safety.unmergedCommits }
}
