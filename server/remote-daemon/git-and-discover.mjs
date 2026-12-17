import { spawn, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { RPC_ERROR_CODES, createRpcError } from './protocol.mjs'

const DEFAULT_GIT_TIMEOUT_MS = 2 * 60 * 1000
const DEFAULT_MAX_GIT_OUTPUT_BYTES = 32 * 1024 * 1024
const MAX_INSTRUCTION_BYTES = 512 * 1024

function probeCommand(bin, args = ['--version']) {
  try {
    const res = spawnSync(bin, args, { encoding: 'utf8', timeout: 3000, windowsHide: true })
    if (res.status === 0) {
      return (res.stdout || res.stderr || '').trim().split(/\r?\n/)[0] || 'available'
    }
  } catch {
    return null
  }
  return null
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
    const maxOutputBytes = Number.isFinite(Number(options.maxOutputBytes)) && Number(options.maxOutputBytes) > 0
      ? Number(options.maxOutputBytes)
      : DEFAULT_MAX_GIT_OUTPUT_BYTES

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

async function readTextIfPresent(filePath) {
  try {
    const stat = await fs.stat(filePath)
    if (!stat.isFile() || stat.size > MAX_INSTRUCTION_BYTES) return null
    return await fs.readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

async function listMarkdownFiles(dirPath) {
  const results = []
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
    const full = path.join(dirPath, entry.name)
    const content = await readTextIfPresent(full)
    if (content !== null) {
      results.push({ name: entry.name, path: full, content })
    }
  }
  return results
}

async function discoverSkills(workspaceRoot) {
  const dirs = [
    path.join(workspaceRoot, '.quickforge', 'skills'),
    path.join(workspaceRoot, '.claude', 'skills'),
    path.join(workspaceRoot, '.ai', 'skills'),
  ]
  const found = []
  for (const dir of dirs) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const skillFile = path.join(dir, entry.name, 'SKILL.md')
      const content = await readTextIfPresent(skillFile)
      if (content !== null) {
        found.push({
          name: entry.name,
          dir: path.join(dir, entry.name),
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
    'system.inspect': async () => ({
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
        git: probeCommand('git', ['--version']),
        rg: probeCommand('rg', ['--version']),
        python3: probeCommand('python3', ['--version']),
      },
    }),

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
      const workspaceRoot = path.resolve(String(params?.workspaceRoot || ''))
      if (!workspaceRoot) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'workspaceRoot is required')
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
        const content = await readTextIfPresent(full)
        if (content !== null) {
          instructions.push({ source: rel.replace(/\\/g, '/'), content })
        }
      }

      const [skills, qfCommands, claudeCommands, qfAgents, claudeAgents] = await Promise.all([
        discoverSkills(workspaceRoot),
        listMarkdownFiles(path.join(workspaceRoot, '.quickforge', 'commands')),
        listMarkdownFiles(path.join(workspaceRoot, '.claude', 'commands')),
        listMarkdownFiles(path.join(workspaceRoot, '.quickforge', 'agents')),
        listMarkdownFiles(path.join(workspaceRoot, '.claude', 'agents')),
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
