import path from 'node:path'
import { execFile as defaultExecFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isLoopbackAddress } from './utils/network.mjs'

const execFile = promisify(defaultExecFile)

export const PASTED_FILE_PATHS_MAX_NAMES = 128
export const PASTED_FILE_PATHS_MAX_OUTPUT_BYTES = 256 * 1024
export const PASTED_FILE_PATHS_TIMEOUT_MS = 1500

// Deliberately fixed: there is no user-controlled text in this command. It asks
// Windows Forms for the file-drop clipboard format only; text/HTML/image clipboard
// contents are never read. JSON is used so paths are not split on spaces.
export const POWERSHELL_FILE_DROP_COMMAND = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $data=[Windows.Forms.Clipboard]::GetDataObject(); if ($null -eq $data -or -not $data.GetDataPresent([Windows.Forms.DataFormats]::FileDrop,$false)) { exit 0 }; ConvertTo-Json -Compress -InputObject @($data.GetData([Windows.Forms.DataFormats]::FileDrop,$false))"

const WINDOWS_POWERSHELL_SUFFIX = path.win32.join('System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const FORWARDED_HEADER_RE = /^(?:forwarded$|x-forwarded-|x-real-ip$|via$)/i

function emptyResult() {
  return { paths: [] }
}

function systemPowerShellPath(env = process.env, platform = process.platform) {
  if (platform !== 'win32') return null
  const systemRoot = typeof env.SystemRoot === 'string' && env.SystemRoot.trim()
    ? env.SystemRoot
    : 'C:\\Windows'
  const executable = path.win32.normalize(path.win32.join(systemRoot, WINDOWS_POWERSHELL_SUFFIX))
  return path.win32.isAbsolute(executable) && path.win32.basename(executable).toLowerCase() === 'powershell.exe'
    ? executable
    : null
}

function isValidFileDropPath(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 32 * 1024
    && path.win32.isAbsolute(value)
}

function parseFileDropOutput(stdout) {
  if (typeof stdout !== 'string' || stdout.length === 0) return []
  let parsed
  try {
    parsed = JSON.parse(stdout.trim())
  } catch {
    return []
  }
  const paths = Array.isArray(parsed) ? parsed : [parsed]
  if (paths.length > PASTED_FILE_PATHS_MAX_NAMES || paths.some((value) => !isValidFileDropPath(value))) return []
  return paths
}

function isSafeRequestedBasename(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 32 * 1024
    && path.win32.basename(value) === value
    && value !== '.'
    && value !== '..'
}

function hasValidRequestedNames(names) {
  return Array.isArray(names)
    && names.length <= PASTED_FILE_PATHS_MAX_NAMES
    && names.every(isSafeRequestedBasename)
}

export function matchPastedFilePaths(names, paths) {
  if (!hasValidRequestedNames(names)) {
    return emptyResult()
  }
  if (!Array.isArray(paths) || paths.length !== names.length || paths.some((value) => !isValidFileDropPath(value))) return emptyResult()
  for (let index = 0; index < names.length; index += 1) {
    if (path.win32.basename(paths[index]) !== names[index]) return emptyResult()
  }
  return { paths: [...paths] }
}

let clipboardReadInFlight = false

export async function readPastedFilePaths({
  platform = process.platform,
  env = process.env,
  execFileImpl = execFile,
} = {}) {
  if (platform !== 'win32' || clipboardReadInFlight) return []
  const executable = systemPowerShellPath(env, platform)
  if (!executable) return []

  clipboardReadInFlight = true
  try {
    const { stdout } = await execFileImpl(executable, [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-Command',
      POWERSHELL_FILE_DROP_COMMAND,
    ], {
      windowsHide: true,
      shell: false,
      timeout: PASTED_FILE_PATHS_TIMEOUT_MS,
      maxBuffer: PASTED_FILE_PATHS_MAX_OUTPUT_BYTES,
      encoding: 'utf8',
    })
    return parseFileDropOutput(stdout)
  } catch {
    // Clipboard access is intentionally best-effort. Do not log or include
    // PowerShell's error text: it can contain clipboard file paths.
    return []
  } finally {
    clipboardReadInFlight = false
  }
}

function parseLoopbackHost(value, expectedPort) {
  if (typeof value !== 'string' || value.includes(',') || value.includes('@')) return false
  try {
    const parsed = new URL(`http://${value}`)
    const port = parsed.port || '80'
    return ['localhost', '127.0.0.1'].includes(parsed.hostname)
      && port === String(expectedPort)
      && parsed.pathname === '/'
      && !parsed.search
      && !parsed.hash
  } catch {
    return false
  }
}

function parseLoopbackOrigin(value, allowedPorts) {
  if (typeof value !== 'string' || value === 'null') return null
  try {
    const parsed = new URL(value)
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
    if (parsed.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(parsed.hostname)) return null
    if (!allowedPorts.has(port) || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) return null
    return parsed.origin
  } catch {
    return null
  }
}

function isSafeBrowserRequest(req, { port, vitePort } = {}) {
  if (!req?.socket || !isLoopbackAddress(req.socket.remoteAddress)) return false
  if (!parseLoopbackHost(req.headers?.host, port)) return false
  for (const headerName of Object.keys(req.headers || {})) {
    if (FORWARDED_HEADER_RE.test(headerName)) return false
  }

  const allowedPorts = new Set([String(port)])
  if (Number.isInteger(Number(vitePort)) && Number(vitePort) > 0) allowedPorts.add(String(vitePort))
  const hasOrigin = typeof req.headers?.origin === 'string'
  const hasReferer = typeof req.headers?.referer === 'string'
  const origin = hasOrigin ? parseLoopbackOrigin(req.headers.origin, allowedPorts) : null
  let referer = null
  if (hasReferer) {
    try {
      referer = parseLoopbackOrigin(new URL(req.headers.referer).origin, allowedPorts)
    } catch {
      referer = null
    }
  }
  if (!hasOrigin || !hasReferer || !origin || origin !== referer) return false
  if (/^\/share(?:\/|$)/.test(new URL(req.headers.referer).pathname)) return false
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false
  // The loopback-only Vite dev proxy rewrites Host to the API socket's Host.
  return origin === `http://${req.headers.host}` || (vitePort && vitePort !== port && new URL(origin).port === String(vitePort))
}

export function assertPastedFilePathsRequest(req, context) {
  if (!isSafeBrowserRequest(req, context)) {
    const error = new Error('Pasted file paths require a same-origin loopback browser request')
    error.statusCode = 403
    error.errorCode = 'pasted_file_paths_loopback_required'
    throw error
  }
  if (req.headers?.['x-quickforge-action'] !== 'paste-file-paths') {
    const error = new Error('Forbidden action')
    error.statusCode = 403
    error.errorCode = 'pasted_file_paths_action_required'
    throw error
  }
}

export async function resolvePastedFilePaths(names, options = {}) {
  if (!hasValidRequestedNames(names) || names.length === 0) return emptyResult()
  try {
    const paths = await (options.readFilePaths || readPastedFilePaths)(options)
    return matchPastedFilePaths(names, paths)
  } catch {
    // Keep clipboard/provider failures indistinguishable from an unsupported or
    // mismatched clipboard. In particular, never surface provider error text,
    // which may contain one of the clipboard paths.
    return emptyResult()
  }
}
