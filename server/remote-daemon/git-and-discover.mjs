import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  MAX_RPC_BASE64_PAYLOAD_BYTES,
  MAX_RPC_LINE_BYTES,
  RPC_ERROR_CODES,
  createRpcError,
  isSensitiveRelativePath,
} from './protocol.mjs'

const DEFAULT_GIT_TIMEOUT_MS = 2 * 60 * 1000
const DEFAULT_MAX_GIT_OUTPUT_BYTES = 32 * 1024 * 1024
const MAX_INSTRUCTION_BYTES = 512 * 1024
const PROBE_TIMEOUT_MS = 3000
const MAX_PROBE_BYTES = 8 * 1024

function discoverIsInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (
    rel !== '..'
    && !rel.startsWith(`..${path.sep}`)
    && !rel.startsWith('../')
    && !rel.startsWith('..\\')
    && !path.isAbsolute(rel)
  )
}

function discoverToRelativePosix(root, target) {
  return path.relative(root, target).replace(/\\/g, '/') || '.'
}

function probeCommand(bin, args = ['--version'], timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch {
      resolve(null)
      return
    }
    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { done(null); return }
      done(null)
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (chunk) => {
      if (settled || outBytes >= MAX_PROBE_BYTES) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = MAX_PROBE_BYTES - outBytes
      out.push(buf.length > remaining ? buf.subarray(0, remaining) : buf)
      outBytes += Math.min(buf.length, remaining)
    })
    child.stderr?.on('data', (chunk) => {
      if (settled || errBytes >= MAX_PROBE_BYTES) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = MAX_PROBE_BYTES - errBytes
      err.push(buf.length > remaining ? buf.subarray(0, remaining) : buf)
      errBytes += Math.min(buf.length, remaining)
    })
    child.once('error', () => done(null))
    child.once('close', (code) => {
      if (code === 0) {
        const text = (Buffer.concat(out).toString('utf8') || Buffer.concat(err).toString('utf8')).trim()
        done(text.split(/\r?\n/)[0] || 'available')
        return
      }
      done(null)
    })
  })
}

function runGitProcess(args, cwd, options = {}, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createRpcError(RPC_ERROR_CODES.CANCELLED, 'git request aborted', { code: 'ABORT_ERR' }))
      return
    }
    const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : DEFAULT_GIT_TIMEOUT_MS
    const requestedMaxOutput = Number.isFinite(Number(options.maxOutputBytes)) && Number(options.maxOutputBytes) > 0
      ? Number(options.maxOutputBytes)
      : DEFAULT_MAX_GIT_OUTPUT_BYTES
    const maxOutputBytes = Math.min(MAX_RPC_BASE64_PAYLOAD_BYTES, requestedMaxOutput)

    const child = spawn('git', args, {
      cwd,
      shell: false,
      windowsHide: true,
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
    let outputBytes = 0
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
      done(() => reject(createRpcError(RPC_ERROR_CODES.CANCELLED, 'git request aborted', { code: 'ABORT_ERR' })))
    }

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch { return }
      done(() => reject(createRpcError(RPC_ERROR_CODES.TIMEOUT, `git ${args.join(' ')} timed out after ${timeoutMs}ms`, {
        statusCode: 504,
        code: 'GIT_TIMEOUT',
      })))
    }, timeoutMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort)

    const append = (target, chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      outputBytes += buf.length
      if (outputBytes > maxOutputBytes) {
        try { child.kill('SIGTERM') } catch { return }
        done(() => reject(createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, `git output exceeded ${maxOutputBytes} bytes`, {
          statusCode: 413,
          code: 'GIT_OUTPUT_LIMIT',
        })))
        return
      }
      target.push(buf)
    }

    child.stdout.on('data', (chunk) => append(stdout, chunk))
    child.stderr.on('data', (chunk) => append(stderr, chunk))

    child.once('error', (error) => done(() => {
      if (options.allowFailure) {
        resolve({
          code: -1,
          stdoutBase64: '',
          stderr: error?.message || 'git spawn failed',
          errorCode: error?.code,
        })
        return
      }
      reject(createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, error?.code === 'ENOENT'
        ? 'Git is not installed or unavailable in PATH'
        : (error?.message || String(error)), {
        statusCode: error?.code === 'ENOENT' ? 503 : 500,
        code: error?.code,
        errorCode: error?.code === 'ENOENT' ? 'GIT_NOT_AVAILABLE' : undefined,
      }))
    }))

    child.once('close', (code) => done(() => {
      const outBuf = Buffer.concat(stdout)
      const errText = Buffer.concat(stderr).toString('utf8').trim()
      if (code === 0 || options.allowFailure) {
        const estimatedFrameBytes = Math.ceil(outBuf.length / 3) * 4 + Buffer.byteLength(errText, 'utf8') * 2 + 4096
        if (estimatedFrameBytes > MAX_RPC_LINE_BYTES) {
          reject(createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, `git output exceeded RPC frame limit (${MAX_RPC_LINE_BYTES} bytes)`, {
            statusCode: 413,
            code: 'GIT_OUTPUT_LIMIT',
          }))
          return
        }
        resolve({
          code: code ?? 0,
          stdoutBase64: outBuf.toString('base64'),
          stderr: errText,
        })
        return
      }
      reject(createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, errText || `git ${args.join(' ')} failed with exit code ${code}`, {
        statusCode: 400,
        code,
        stderr: errText,
      }))
    }))
  })
}

async function readTextIfPresent(filePath, workspaceReal) {
  try {
    const fileReal = await fs.realpath(filePath)
    if (!discoverIsInside(workspaceReal, fileReal)) return null
    const rel = discoverToRelativePosix(workspaceReal, fileReal)
    if (isSensitiveRelativePath(rel)) return null
    const stat = await fs.stat(fileReal)
    if (!stat.isFile() || stat.size > MAX_INSTRUCTION_BYTES) return null
    return await fs.readFile(fileReal, 'utf8')
  } catch {
    return null
  }
}

async function listMarkdownFiles(dirPath, workspaceReal) {
  const dirReal = await fs.realpath(dirPath).catch(() => null)
  if (!dirReal || !discoverIsInside(workspaceReal, dirReal)) return []
  const results = []
  const entries = await fs.readdir(dirReal, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith('.md')) continue
    if (!entry.isFile() && !entry.isSymbolicLink()) continue
    const full = path.join(dirReal, entry.name)
    const content = await readTextIfPresent(full, workspaceReal)
    if (content !== null) {
      results.push({ name: entry.name, path: full, content })
    }
  }
  return results
}

async function discoverSkills(workspaceRoot, workspaceReal) {
  const dirs = [
    path.join(workspaceRoot, '.quickforge', 'skills'),
    path.join(workspaceRoot, '.claude', 'skills'),
    path.join(workspaceRoot, '.ai', 'skills'),
  ]
  const found = []
  for (const dir of dirs) {
    const dirReal = await fs.realpath(dir).catch(() => null)
    if (!dirReal || !discoverIsInside(workspaceReal, dirReal)) continue
    const entries = await fs.readdir(dirReal, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const entryDir = path.join(dirReal, entry.name)
      const entryReal = await fs.realpath(entryDir).catch(() => null)
      if (!entryReal || !discoverIsInside(workspaceReal, entryReal)) continue
      const entryStat = await fs.stat(entryReal).catch(() => null)
      if (!entryStat?.isDirectory()) continue
      const skillFile = path.join(entryReal, 'SKILL.md')
      const content = await readTextIfPresent(skillFile, workspaceReal)
      if (content !== null) {
        found.push({
          name: entry.name,
          dir: entryReal,
          skillFile,
          content,
        })
      }
    }
  }
  return found
}

/** Build git, workspace discovery, and system inspection RPC handlers for the remote daemon. */
export function createGitAndDiscoverHandlers() {
  return {
    'system.inspect': async () => {
      const [git, rg, python3] = await Promise.all([
        probeCommand('git', ['--version']),
        probeCommand('rg', ['--version']),
        probeCommand('python3', ['--version']),
      ])
      return {
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname(),
        homedir: os.homedir(),
        username: os.userInfo?.().username || process.env.USER || '',
        shell: process.env.SHELL || (process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh'),
        nodeVersion: process.version,
        pid: process.pid,
        pathStyle: process.platform === 'win32' ? 'win32' : 'posix',
        tools: {
          git,
          rg,
          python3,
        },
      }
    },

    'git.exec': async (params, { signal }) => {
      const args = Array.isArray(params?.args) ? params.args.map(String) : []
      const cwd = path.resolve(String(params?.cwd || os.homedir()))
      return runGitProcess(args, cwd, {
        allowFailure: params?.allowFailure === true,
        timeoutMs: params?.timeoutMs,
        maxOutputBytes: params?.maxOutputBytes,
      }, signal)
    },

    'workspace.discover': async (params) => {
      const rawRoot = String(params?.workspaceRoot || '')
      if (!rawRoot) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'workspaceRoot is required')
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
      const instructionCandidates = [
        'AGENTS.md',
        'CLAUDE.md',
        path.join('.claude', 'CLAUDE.md'),
        path.join('.quickforge', 'INSTRUCTIONS.md'),
      ]
      const instructions = []
      for (const rel of instructionCandidates) {
        const full = path.join(workspaceRoot, rel)
        const content = await readTextIfPresent(full, workspaceReal)
        if (content !== null) {
          instructions.push({ source: rel.replace(/\\/g, '/'), content })
        }
      }

      const [skills, qfCommands, claudeCommands, qfAgents, claudeAgents] = await Promise.all([
        discoverSkills(workspaceRoot, workspaceReal),
        listMarkdownFiles(path.join(workspaceRoot, '.quickforge', 'commands'), workspaceReal),
        listMarkdownFiles(path.join(workspaceRoot, '.claude', 'commands'), workspaceReal),
        listMarkdownFiles(path.join(workspaceRoot, '.quickforge', 'agents'), workspaceReal),
        listMarkdownFiles(path.join(workspaceRoot, '.claude', 'agents'), workspaceReal),
      ])

      return {
        workspaceRoot,
        instructions,
        skills,
        commands: [...qfCommands, ...claudeCommands],
        agentProfiles: [...qfAgents, ...claudeAgents],
      }
    },
  }
}
