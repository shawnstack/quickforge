import os from 'node:os'
import path from 'node:path'
import { readFile } from 'node:fs/promises'

export const DEFAULT_CANDIDATE_PORTS = [5176, 32176]
export const DEFAULT_REQUEST_TIMEOUT_MS = 20000

export const ALLOWED_THINKING_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh']
export const ALLOWED_ACCESS_MODES = ['default', 'full-access']
export const DEFAULT_SPAWN_ACCESS_MODE = 'full-access'

export function stripTrailingSlash(value) {
  return String(value).replace(/\/+$/, '')
}

export function parseArgs(argv) {
  const options = {}
  const positional = []
  const priorSpawnValues = { model: [], thinking: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--') {
      positional.push(...argv.slice(index + 1))
      break
    }
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const key = token.slice(2)
    if (key === 'access-mode' && Object.hasOwn(options, key)) throw new Error('Duplicate --access-mode')
    if (Object.hasOwn(priorSpawnValues, key) && Object.hasOwn(options, key)) priorSpawnValues[key].push(options[key])
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      options[key] = true
    } else {
      options[key] = next
      index += 1
    }
  }
  if (positional[0] === 'spawn') {
    for (const [key, prior] of Object.entries(priorSpawnValues)) {
      if (prior.length) options[key] = [...prior, options[key]]
    }
  }
  return { options, positional }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function optionString(options, name) {
  const value = options[name]
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function requiredOption(options, name, hint) {
  const value = optionString(options, name)
  if (!value) throw new Error(`missing ${hint || `--${name}`}`)
  return value
}

function resolveDataDir() {
  return process.env.QUICKFORGE_DATA_DIR
    ? path.resolve(process.env.QUICKFORGE_DATA_DIR)
    : path.join(os.homedir(), '.quickforge')
}

async function readPidFromFile() {
  const dataDir = resolveDataDir()
  try {
    const raw = await readFile(path.join(dataDir, 'quickforge.pid'), 'utf8')
    const pid = Number.parseInt(raw.trim(), 10)
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function sameDirectory(left, right) {
  if (!left || !right) return false
  try { return path.resolve(left) === path.resolve(right) } catch { return false }
}

export async function request(baseUrl, method, apiPath, body, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, extraHeaders = null) {
  const headers = body === undefined
    ? { accept: 'application/json' }
    : { accept: 'application/json', 'content-type': 'application/json' }
  if (extraHeaders && typeof extraHeaders === 'object') Object.assign(headers, extraHeaders)
  const response = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  let parsed
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = { raw: text.slice(0, 2000) }
  }
  if (!response.ok) {
    const errorCode = parsed?.errorCode ? ` (${parsed.errorCode})` : ''
    const message = parsed?.error || parsed?.message || response.statusText
    const error = new Error(`${method} ${apiPath} -> ${response.status}${errorCode}: ${message}`)
    error.status = response.status
    error.errorCode = parsed?.errorCode
    throw error
  }
  return parsed
}

export async function resolveBaseUrl(options) {
  const explicit = options.api || process.env.QUICKFORGE_API_BASE
  if (explicit && explicit !== true) return { baseUrl: stripTrailingSlash(explicit), warnings: [] }

  const envPort = Number.parseInt(process.env.QUICKFORGE_PORT || '', 10)
  const candidates = Number.isInteger(envPort) && envPort > 0
    ? [envPort, ...DEFAULT_CANDIDATE_PORTS.filter((port) => port !== envPort)]
    : DEFAULT_CANDIDATE_PORTS
  const expectedPid = await readPidFromFile()
  const expectedDataDir = resolveDataDir()

  const found = []
  for (const port of candidates) {
    const baseUrl = `http://127.0.0.1:${port}`
    try {
      const health = await request(baseUrl, 'GET', '/api/health')
      if (health?.ok === true) found.push({ baseUrl, health })
    } catch {
      continue
    }
  }

  if (found.length === 0) {
    const tried = candidates.map((port) => `127.0.0.1:${port}`).join(', ')
    throw new Error(
      `Cannot find a running QuickForge local API (tried ${tried}). `
      + 'If it listens on a custom host/port, pass --api http://127.0.0.1:<port>.',
    )
  }

  const byPid = expectedPid ? found.find((item) => Number(item.health.pid) === expectedPid) : null
  if (byPid) return { baseUrl: byPid.baseUrl, warnings: [] }

  const byDataDir = found.find((item) => sameDirectory(item.health.dataDir, expectedDataDir))
  if (byDataDir) {
    const warnings = expectedPid && Number(byDataDir.health.pid) !== expectedPid
      ? [`pid file says ${expectedPid} but the API reports ${byDataDir.health.pid} (stale pid file, or a second instance) — pass --api if unsure`]
      : []
    return { baseUrl: byDataDir.baseUrl, warnings }
  }

  const warnings = []
  if (found.length > 1) warnings.push(`multiple QuickForge instances responded (${found.map((item) => item.baseUrl).join(', ')}); picked ${found[0].baseUrl}`)
  if (expectedPid) warnings.push(`pid file says ${expectedPid} but the API reports ${found[0].health.pid}; passing --api explicitly is safer`)
  return { baseUrl: found[0].baseUrl, warnings }
}

export function requireSelfSessionId(options) {
  const sessionId = options.sessionId || process.env.QUICKFORGE_SESSION_ID
  if (!sessionId || sessionId === true) {
    throw new Error('No session id: pass --sessionId, or run inside a QuickForge agent (QUICKFORGE_SESSION_ID).')
  }
  return sessionId
}

export async function readModelCatalog(client) {
  const payload = await client.get('/api/models/catalog')
  if (Array.isArray(payload)) return payload
  return Array.isArray(payload?.models) ? payload.models : []
}

export function modelRefFromCatalogEntry(entry) {
  if (entry?.quickforgeModelRef) return entry.quickforgeModelRef
  return {
    version: 1,
    source: 'legacy-custom',
    provider: entry?.provider,
    modelId: entry?.id,
    api: entry?.api,
    baseUrl: entry?.baseUrl,
  }
}
