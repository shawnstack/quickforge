import { promises as fs } from 'node:fs'
import {
  resolveWorkspacePath,
  assertSafeWorkspacePath,
  toWorkspaceRelative,
} from '../utils/workspace.mjs'
import { readStore } from '../storage.mjs'
import { streamSimpleWithAiHttpLogging } from '../ai-http-logger.mjs'
import {
  assertCompletedAssistantMessage,
  runAuxiliaryModelWithFormatRetry,
} from '../ai-stream-retry.mjs'
import { DEFAULT_AI_MAX_RETRIES, AI_GIT_COMMIT_MESSAGE_TOTAL_TIMEOUT_MS } from '../ai-provider-options.mjs'
import { logger } from '../utils/logger.mjs'
import { git, assertGitRepository, assertAttachedGitHead } from './workspace-git/process.mjs'
import { invalidateGitStatusInFlight, listGitStatus } from './workspace-git/query.mjs'

export { git, runWithGitBackend, isGitRepository, readGitFile } from './workspace-git/process.mjs'
export {
  assertValidBranchName,
  invalidateGitStatusInFlight,
  listGitBranches,
  listGitStatus,
} from './workspace-git/query.mjs'
export {
  listGitLog,
  getGitCommitDetail,
  getGitCommitFileDiff,
} from './workspace-git/history.mjs'

/** 写操作结束后立即失效写前在途查询再读取状态，确保返回写后快照且不让并发读复用旧快照。 */
function listFreshGitStatus(context) {
  invalidateGitStatusInFlight(context)
  return listGitStatus(context)
}

const MAX_COMMIT_MESSAGE_CHARS = 4000

export function normalizeCommitMessage(value) {
  const raw = String(value || '').trim()
  if (!raw) {
    const error = new Error('Commit message is required')
    error.statusCode = 400
    throw error
  }
  const message = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (message.length > MAX_COMMIT_MESSAGE_CHARS) {
    const error = new Error(`Commit message is too long (${message.length} characters, limit ${MAX_COMMIT_MESSAGE_CHARS})`)
    error.statusCode = 400
    throw error
  }
  return message
}

async function hasStagedChanges(context) {
  const result = await git(['diff', '--cached', '--quiet'], context.workspaceRoot, { allowFailure: true })
  return result.code === 1
}

async function normalizeGitOperationPaths(context, values) {
  if (!Array.isArray(values)) return []
  const unique = new Set()
  for (const raw of values) {
    unique.add(await normalizeGitOperationPath(context, raw))
  }
  return [...unique]
}

/** 支持传统 stage 模式与 IDEA 勾选路径模式（paths + amend）的 Git 提交。 */
export async function commitGitChanges(context, message, includeUnstaged, options = {}) {
  await assertGitRepository(context)
  await assertAttachedGitHead(context)
  const commitMessage = normalizeCommitMessage(message)
  const amend = Boolean(options?.amend)
  const hasExplicitPaths = Array.isArray(options?.paths)
  const hasHead = await hasHeadCommit(context.workspaceRoot)

  if (amend && !hasHead) {
    const error = new Error('Cannot amend without an existing commit')
    error.statusCode = 400
    throw error
  }

  if (hasExplicitPaths) {
    const selectedPaths = await normalizeGitOperationPaths(context, options.paths)
    if (selectedPaths.length === 0) {
      if (!amend) {
        const error = new Error('No files selected to commit')
        error.statusCode = 400
        throw error
      }
      await git(['commit', '--amend', '--only', '-m', commitMessage], context.workspaceRoot)
      return listFreshGitStatus(context)
    }

    const status = await listGitStatus(context)
    const fileByPath = new Map(status.files.map((file) => [file.path, file]))
    const commitTargets = []
    const untrackedPaths = []
    for (const selectedPath of selectedPaths) {
      const changed = fileByPath.get(selectedPath)
      if (!changed) continue
      if (changed.oldPath) commitTargets.push(changed.oldPath)
      commitTargets.push(changed.path)
      if (changed.status === 'untracked') untrackedPaths.push(changed.path)
    }
    const uniqueTargets = [...new Set(commitTargets)]
    if (uniqueTargets.length === 0) {
      const error = new Error('No matching changes to commit')
      error.statusCode = 400
      throw error
    }

    if (!hasHead) {
      await unstagePaths(context.workspaceRoot, ['.'], false)
      await git(['add', '-A', '--', ...uniqueTargets], context.workspaceRoot)
      await git(['commit', '-m', commitMessage], context.workspaceRoot)
      return listFreshGitStatus(context)
    }

    if (untrackedPaths.length > 0) {
      await git(['add', '--', ...untrackedPaths], context.workspaceRoot)
    }
    const commitArgs = ['commit', '--only']
    if (amend) commitArgs.push('--amend')
    commitArgs.push('-m', commitMessage, '--', ...uniqueTargets)
    await git(commitArgs, context.workspaceRoot)
    return listFreshGitStatus(context)
  }

  if (includeUnstaged) await git(['add', '-A'], context.workspaceRoot)
  if (!amend && !(await hasStagedChanges(context))) {
    const error = new Error('No staged changes to commit')
    error.statusCode = 400
    throw error
  }
  const args = ['commit']
  if (amend) args.push('--amend')
  args.push('-m', commitMessage)
  await git(args, context.workspaceRoot)
  return listFreshGitStatus(context)
}

async function normalizeGitOperationPath(context, value) {
  const relativePath = typeof value === 'string' ? value.trim().replace(/\\/g, '/') : ''
  if (!relativePath || relativePath === '.') {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }
  const file = resolveWorkspacePath(relativePath, context)
  await assertSafeWorkspacePath(file, context, { allowSensitive: true, ignoreMissing: true })
  return toWorkspaceRelative(file, context)
}

export async function stageGitPath(context, value) {
  await assertGitRepository(context)
  const relativePath = await normalizeGitOperationPath(context, value)
  await git(['add', '-A', '--', relativePath], context.workspaceRoot)
  return listFreshGitStatus(context)
}

export async function stageAllGitChanges(context) {
  await assertGitRepository(context)
  await git(['add', '-A'], context.workspaceRoot)
  return listFreshGitStatus(context)
}

async function hasHeadCommit(workspaceRoot) {
  const result = await git(['rev-parse', '--verify', '--quiet', 'HEAD'], workspaceRoot, { allowFailure: true })
  return result.code === 0
}

/** 有 HEAD 时走 restore --staged；unborn HEAD 无根提交时改用 rm --cached 取消暂存。 */
async function unstagePaths(workspaceRoot, targets, hasHead) {
  if (hasHead) {
    await git(['restore', '--staged', '--', ...targets], workspaceRoot)
    return
  }
  await git(['rm', '--cached', '-r', '--force', '--ignore-unmatch', '--', ...targets], workspaceRoot)
}

export async function unstageGitPath(context, value) {
  await assertGitRepository(context)
  const relativePath = await normalizeGitOperationPath(context, value)
  const hasHead = await hasHeadCommit(context.workspaceRoot)
  await unstagePaths(context.workspaceRoot, [relativePath], hasHead)
  return listFreshGitStatus(context)
}

export async function unstageAllGitChanges(context) {
  await assertGitRepository(context)
  const hasHead = await hasHeadCommit(context.workspaceRoot)
  await unstagePaths(context.workspaceRoot, ['.'], hasHead)
  return listFreshGitStatus(context)
}

export async function restoreGitPath(context, value) {
  await assertGitRepository(context)
  const relativePath = await normalizeGitOperationPath(context, value)
  const status = await listGitStatus(context)
  const changedFile = status.files.find((file) => file.path === relativePath || file.oldPath === relativePath)
  if (!changedFile) return status

  if (changedFile.status === 'untracked') {
    const file = resolveWorkspacePath(changedFile.path, context)
    if (context?.backend?.isRemote) {
      await context.backend.rm(file, { recursive: true, force: true, allowSensitive: true })
    } else {
      await assertSafeWorkspacePath(file, context, { allowSensitive: true, ignoreMissing: true })
      await fs.rm(file, { recursive: true, force: true })
    }
    return listFreshGitStatus(context)
  }

  const hasHead = await hasHeadCommit(context.workspaceRoot)
  const targets = [...new Set([changedFile.path, changedFile.oldPath].filter(Boolean))]
  if (changedFile.staged) {
    await unstagePaths(context.workspaceRoot, targets, hasHead)
  }

  if (!hasHead || changedFile.status === 'added') {
    await git(['clean', '-fd', '--', changedFile.path], context.workspaceRoot)
    return listFreshGitStatus(context)
  }

  if (changedFile.oldPath) {
    await git(['restore', '--worktree', '--', changedFile.oldPath], context.workspaceRoot)
    await git(['clean', '-fd', '--', changedFile.path], context.workspaceRoot)
  } else {
    await git(['restore', '--worktree', '--', changedFile.path], context.workspaceRoot)
  }
  return listFreshGitStatus(context)
}

export async function restoreAllGitChanges(context) {
  await assertGitRepository(context)
  const hasHead = await hasHeadCommit(context.workspaceRoot)
  await unstagePaths(context.workspaceRoot, ['.'], hasHead)
  if (hasHead) {
    await git(['restore', '--worktree', '--', '.'], context.workspaceRoot)
  }
  await git(['clean', '-fd'], context.workspaceRoot)
  return listFreshGitStatus(context)
}

export async function restoreGitPaths(context, values) {
  await assertGitRepository(context)
  const paths = await normalizeGitOperationPaths(context, values)
  if (paths.length === 0) {
    const error = new Error('paths is required')
    error.statusCode = 400
    throw error
  }
  for (const relativePath of paths) {
    await restoreGitPath(context, relativePath)
  }
  return listFreshGitStatus(context)
}

export async function fetchGitRemote(context) {
  await assertGitRepository(context)
  await git(['fetch', '--prune'], context.workspaceRoot)
  return listFreshGitStatus(context)
}

export async function pullGitBranch(context) {
  await assertGitRepository(context)
  await assertAttachedGitHead(context)
  await git(['pull'], context.workspaceRoot)
  return listFreshGitStatus(context)
}

export async function pushGitBranch(context) {
  await assertGitRepository(context)
  await assertAttachedGitHead(context)
  await git(['push'], context.workspaceRoot)
  return listFreshGitStatus(context)
}

async function getApiKey(provider) {
  try {
    const keys = await readStore('provider-keys')
    return keys?.[provider] || undefined
  } catch {
    return undefined
  }
}

function trimForPrompt(text, max = 14000) {
  const raw = String(text || '').trim()
  if (raw.length <= max) return raw
  return `${raw.slice(0, max)}\n\n[Diff truncated]`
}

function normalizeAiCommitMessage(text) {
  const raw = String(text || '').trim()
    .replace(/^```(?:text)?/i, '')
    .replace(/```$/i, '')
    .trim()
  const lines = raw.split('\n').map((line) => line.trimEnd())
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const message = lines.join('\n').trim().slice(0, 2000)
  if (!message) {
    const error = new Error('AI did not generate a commit message')
    error.statusCode = 502
    throw error
  }
  return message
}

export async function generateGitCommitMessage(context, model, thinkingLevel = 'off', includeUnstaged = false, options = {}) {
  await assertGitRepository(context)
  if (!model) {
    const error = new Error('Please configure a default model first')
    error.statusCode = 400
    throw error
  }

  const status = await listGitStatus(context)
  if (!status.counts?.total) {
    const error = new Error('No Git changes to summarize')
    error.statusCode = 400
    throw error
  }

  const hasExplicitPaths = Array.isArray(options?.paths) && options.paths.length > 0
  let selectedFiles
  let cachedStat
  let cachedDiff
  let worktreeStat = ''
  let worktreeDiff = ''

  if (hasExplicitPaths) {
    const normalizedPaths = await normalizeGitOperationPaths(context, options.paths)
    const selectedSet = new Set(normalizedPaths)
    selectedFiles = status.files.filter((file) => selectedSet.has(file.path))
    if (!selectedFiles.length) {
      const error = new Error('No selected changes to summarize')
      error.statusCode = 400
      throw error
    }
    const diffTargets = [...new Set(selectedFiles.flatMap((file) => [file.oldPath, file.path].filter(Boolean)))]
    const hasHead = await hasHeadCommit(context.workspaceRoot)
    if (hasHead) {
      cachedStat = (await git(['diff', 'HEAD', '--stat', '--', ...diffTargets], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
      cachedDiff = (await git(['diff', 'HEAD', '--', ...diffTargets], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
    } else {
      cachedStat = (await git(['diff', '--cached', '--stat', '--', ...diffTargets], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
      cachedDiff = (await git(['diff', '--cached', '--', ...diffTargets], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
    }
  } else {
    cachedStat = (await git(['diff', '--cached', '--stat'], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
    cachedDiff = (await git(['diff', '--cached'], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
    worktreeStat = includeUnstaged
      ? (await git(['diff', '--stat'], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
      : ''
    worktreeDiff = includeUnstaged
      ? (await git(['diff'], context.workspaceRoot, { allowFailure: true })).stdout.toString('utf8')
      : ''
    selectedFiles = includeUnstaged ? status.files : status.files.filter((file) => file.staged)
    if (!selectedFiles.length) {
      const error = new Error('No staged changes to summarize')
      error.statusCode = 400
      throw error
    }
  }
  const files = selectedFiles.map((file) => `- ${file.status}${file.staged ? ' staged' : ''}${file.unstaged ? ' unstaged' : ''}: ${file.oldPath ? `${file.oldPath} -> ` : ''}${file.path}`).join('\n')
  const systemPrompt = `You generate Git commit messages.
Return only the commit message, no Markdown, no explanation.
Use Conventional Commit style when possible, for example: feat: add git tools summary.
Keep the subject under 72 characters. Add a short body only if it is useful.`
  const userPrompt = `Current branch: ${status.branch || 'unknown'}

Changed files:
${files}

Staged diff stat:
${cachedStat || '(none)'}

Staged diff:
${trimForPrompt(cachedDiff)}

Unstaged diff stat:
${worktreeStat || '(none)'}

Unstaged diff:
${trimForPrompt(worktreeDiff)}`

  try {
    const apiKey = await getApiKey(model.provider)
    return await runAuxiliaryModelWithFormatRetry({
      totalTimeoutMs: AI_GIT_COMMIT_MESSAGE_TOTAL_TIMEOUT_MS,
      run: async ({ remainingTimeoutMs }) => {
        const stream = streamSimpleWithAiHttpLogging(
          model,
          {
            systemPrompt,
            messages: [{ role: 'user', content: userPrompt, timestamp: Date.now() }],
            tools: [],
          },
          {
            apiKey,
            maxTokens: 500,
            temperature: 0,
            reasoning: thinkingLevel === 'off' ? undefined : thinkingLevel,
            maxRetries: DEFAULT_AI_MAX_RETRIES,
            maxRetryDelayMs: 60000,
            totalTimeoutMs: remainingTimeoutMs,
          },
        )
        const message = assertCompletedAssistantMessage(
          await stream.result(),
          'AI commit message generation failed',
        )
        const content = Array.isArray(message.content)
          ? message.content.filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n')
          : ''
        try {
          return { retry: false, value: normalizeAiCommitMessage(content) }
        } catch (emptyError) {
          return { retry: true, error: emptyError }
        }
      },
    })
  } catch (error) {
    if (error?.statusCode) throw error
    logger.warn('AI commit message generation failed:', error?.message || error)
    const wrapped = new Error(`AI generation failed: ${error?.message || 'check model configuration and API key'}`)
    wrapped.statusCode = 502
    throw wrapped
  }
}

export async function commitAndPushGitChanges(context, message, includeUnstaged, options = {}) {
  const committedStatus = await commitGitChanges(context, message, includeUnstaged, options)
  try {
    const pushedStatus = await pushGitBranch(context)
    return { ...pushedStatus, committed: true, pushed: true }
  } catch (error) {
    return {
      ...committedStatus,
      committed: true,
      pushed: false,
      pushError: error?.message || 'Push failed',
    }
  }
}
