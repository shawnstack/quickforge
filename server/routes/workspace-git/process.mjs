import { spawn } from 'node:child_process'
import { killProcessTree } from '../workspace-request-control.mjs'

const DEFAULT_GIT_TIMEOUT_MS = 2 * 60 * 1000

function gitAbortError() {
  return Object.assign(new Error('git request aborted'), { code: 'ABORT_ERR', name: 'AbortError' })
}

export function git(args, cwd, options = {}) {
  const signal = options.signal
  if (signal?.aborted) return Promise.reject(gitAbortError())
  return new Promise((resolve, reject) => {
    const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : DEFAULT_GIT_TIMEOUT_MS
    const child = spawn('git', args, {
      cwd,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'Never',
      },
    })
    const stdout = []
    const stderr = []
    let settled = false
    const onAbort = () => {
      killProcessTree(child)
      finish(() => reject(gitAbortError()))
    }
    const finish = (callback) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', onAbort)
      callback()
    }
    const timeout = setTimeout(() => {
      killProcessTree(child)
      finish(() => {
        const error = new Error(`git ${args.join(' ')} timed out after ${timeoutMs}ms`)
        error.statusCode = 504
        error.code = 'GIT_TIMEOUT'
        reject(error)
      })
    }, timeoutMs)
    timeout.unref?.()
    signal?.addEventListener('abort', onAbort)

    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
    child.once('error', (error) => finish(() => reject(error)))
    child.once('close', (code) => finish(() => {
      const out = Buffer.concat(stdout)
      const err = Buffer.concat(stderr).toString('utf8').trim()
      if (code === 0 || options.allowFailure) {
        resolve({ code, stdout: out, stderr: err })
      } else {
        const error = new Error(err || `git ${args.join(' ')} failed`)
        error.statusCode = 400
        reject(error)
      }
    }))
  })
}

export async function isGitRepository(workspaceRoot, signal) {
  const result = await git(['rev-parse', '--is-inside-work-tree'], workspaceRoot, { allowFailure: true, signal })
  return result.code === 0 && result.stdout.toString('utf8').trim() === 'true'
}

export async function currentGitHead(workspaceRoot, signal) {
  const result = await git(['branch', '--show-current'], workspaceRoot, { allowFailure: true, signal })
  const branch = result.stdout.toString('utf8').trim()
  if (branch) return { branch, detached: false }
  const head = await git(['rev-parse', '--short', 'HEAD'], workspaceRoot, { allowFailure: true, signal })
  const commit = head.stdout.toString('utf8').trim()
  return { branch: commit ? `HEAD ${commit}` : undefined, detached: Boolean(commit) }
}

export async function assertGitRepository(context) {
  if (await isGitRepository(context.workspaceRoot)) return
  const error = new Error('Not a Git repository')
  error.statusCode = 400
  throw error
}

export async function assertAttachedGitHead(context) {
  const head = await currentGitHead(context.workspaceRoot)
  if (!head.detached) return head
  const error = new Error('Cannot commit or push while HEAD is detached')
  error.statusCode = 400
  throw error
}

export async function readGitFile(workspaceRoot, ref, relativePath, signal) {
  const result = await git(['show', `${ref}:${relativePath}`], workspaceRoot, { allowFailure: true, signal })
  return result.code === 0 ? result.stdout.toString('utf8') : ''
}
