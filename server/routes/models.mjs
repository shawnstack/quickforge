import os from 'node:os'
import { streamSimpleWithAiHttpLogging } from '../ai-http-logger.mjs'
import { AI_TEST_CONNECTION_TOTAL_TIMEOUT_MS } from '../ai-provider-options.mjs'
import { listModelCatalog } from '../model-catalog.mjs'
import { getRuntimeInfo } from '../runtime-info.mjs'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { readStore } from '../storage.mjs'
import { logger } from '../utils/logger.mjs'

function requestError(message, statusCode = 400) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function normalizeHostname(value) {
  const trimmed = String(value || '').trim().toLowerCase()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function isLoopbackOrWildcardHostname(hostname) {
  return hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname === '::1'
    || hostname === '0:0:0:0:0:0:0:1'
    || hostname === '0.0.0.0'
    || hostname === '::'
    || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)
    || hostname.startsWith('::ffff:127.')
    || hostname.startsWith('::ffff:7f')
}

// 收集当前 QuickForge 服务自身的监听主机与端口，用于阻断自回环 SSRF。
function collectSelfServerTargets(req, url) {
  const hosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::'])
  const ports = new Set()

  const runtime = getRuntimeInfo()
  if (runtime?.port) ports.add(String(runtime.port))
  if (runtime?.host) hosts.add(normalizeHostname(runtime.host))

  const localPort = req?.socket?.localPort
  if (Number.isInteger(localPort) && localPort > 0) ports.add(String(localPort))

  const hostHeader = typeof req?.headers?.host === 'string' ? req.headers.host.trim() : ''
  if (hostHeader) {
    try {
      const parsedHost = new URL(`http://${hostHeader}`)
      if (parsedHost.hostname) hosts.add(normalizeHostname(parsedHost.hostname))
      ports.add(parsedHost.port || '80')
    } catch {
      undefined
    }
  } else if (url?.port) {
    ports.add(url.port)
  }

  const interfaces = os.networkInterfaces() || {}
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (!entry || entry.internal || typeof entry.address !== 'string') continue
      const address = entry.address.split('%')[0]
      const normalized = normalizeHostname(address)
      if (normalized) hosts.add(normalized)
    }
  }

  return { hosts, ports }
}

// 校验模型探测目标 baseUrl：仅允许 http/https，禁止 query/hash 截断与指向本服务自身的 SSRF。
function validateProbeBaseUrl(rawBaseUrl, req, url) {
  const trimmed = typeof rawBaseUrl === 'string' ? rawBaseUrl.trim() : ''
  if (!trimmed) throw requestError('baseUrl is required', 400)
  if (trimmed.includes('#') || trimmed.includes('?')) {
    throw requestError('baseUrl must not contain query parameters or hash fragments', 400)
  }

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    throw requestError('Invalid baseUrl', 400)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw requestError('baseUrl must use http or https protocol', 400)
  }
  if (parsed.hash || parsed.search) {
    throw requestError('baseUrl must not contain query parameters or hash fragments', 400)
  }

  const targetHostname = normalizeHostname(parsed.hostname)
  const targetPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
  const { hosts, ports } = collectSelfServerTargets(req, url)
  if ((isLoopbackOrWildcardHostname(targetHostname) || hosts.has(targetHostname)) && ports.has(targetPort)) {
    throw requestError('baseUrl cannot target the QuickForge server itself', 400)
  }

  return parsed
}

async function getApiKey(provider) {
  try {
    const keys = await readStore('provider-keys')
    return keys?.[provider] || undefined
  } catch {
    return undefined
  }
}

// 采集服务端已配置的 provider 合法 origin 集合，防止将已存密钥发送到任意第三方地址。
async function collectConfiguredProviderOrigins(providerName) {
  const normalizedName = typeof providerName === 'string' ? providerName.trim() : ''
  const origins = new Set()
  if (!normalizedName) return origins

  const store = await readStore('custom-providers').catch(() => ({}))
  const entries = Array.isArray(store)
    ? store.map((provider, index) => [String(index), provider])
    : Object.entries(store || {})

  const addOrigin = (rawUrl) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return
    try {
      const parsed = new URL(rawUrl.trim())
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin)
      }
    } catch {
      undefined
    }
  }

  for (const [key, provider] of entries) {
    if (!provider || typeof provider !== 'object') continue
    const matchesProvider = key === normalizedName
      || provider.id === normalizedName
      || provider.name === normalizedName
    if (matchesProvider) {
      addOrigin(provider.baseUrl)
    }
    if (Array.isArray(provider.models)) {
      for (const entry of provider.models) {
        if (!entry || typeof entry !== 'object') continue
        if (matchesProvider || entry.provider === normalizedName) {
          addOrigin(entry.baseUrl)
        }
      }
    }
  }

  return origins
}

// 未显式传 apiKey 时仅允许把服务端已存密钥发往与已配置 provider 同 origin 的地址。
async function resolveTestConnectionApiKey(model, apiKeyOverride, parsedBaseUrl) {
  if (apiKeyOverride) return apiKeyOverride
  const storedKey = await getApiKey(model?.provider)
  if (!storedKey) return undefined

  const allowedOrigins = await collectConfiguredProviderOrigins(model?.provider)
  if (!allowedOrigins.has(parsedBaseUrl.origin)) {
    throw requestError('Testing a custom baseUrl requires an explicit apiKey', 400)
  }
  return storedKey
}

// Send a minimal one-token request to verify the endpoint is reachable and the
// API key is valid. Returns { ok: true } on success; throws on failure.
async function probeModelConnection(model, apiKey) {
  const stream = streamSimpleWithAiHttpLogging(
    model,
    {
      systemPrompt: 'You are a connectivity test. Reply with a single word.',
      messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }],
      tools: [],
    },
    {
      apiKey,
      maxTokens: 16,
      temperature: 0,
      reasoning: undefined,
      maxRetries: 0,
      maxRetryDelayMs: 30000,
      totalTimeoutMs: AI_TEST_CONNECTION_TOTAL_TIMEOUT_MS,
    },
  )
  const message = await stream.result()
  if (message?.stopReason === 'error' || message?.stopReason === 'aborted') {
    throw new Error(message.errorMessage || `Model request ${message.stopReason}`)
  }
  return { ok: true }
}

const PROVIDER_PROBE_TIMEOUT_MS = 15_000

function readProviderProbeBody(body) {
  const baseUrl = typeof body?.baseUrl === 'string' ? body.baseUrl.trim() : ''
  const protocol = body?.protocol === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions'
  const apiKey =
    typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : undefined
  const headers = {}
  if (body?.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)) {
    for (const [key, value] of Object.entries(body.headers)) {
      if (typeof value === 'string' && value.trim()) headers[key] = value.trim()
    }
  }
  return { baseUrl, protocol, apiKey, headers }
}

// Provider-level model discovery: list models from the server's /models endpoint.
// Works for OpenAI-compatible services and the Anthropic Messages API; does not
// require any locally configured model (unlike /api/models/test-connection).
async function fetchProviderModelIds({ baseUrl, protocol, apiKey, headers }) {
  const base = baseUrl.replace(/\/+$/, '')
  const requestHeaders = { accept: 'application/json', ...headers }
  if (protocol === 'anthropic-messages') {
    if (apiKey) requestHeaders['x-api-key'] = apiKey
    requestHeaders['anthropic-version'] = requestHeaders['anthropic-version'] || '2023-06-01'
  } else if (apiKey) {
    requestHeaders.authorization = `Bearer ${apiKey}`
  }

  const response = await fetch(`${base}/models`, {
    headers: requestHeaders,
    signal: AbortSignal.timeout(PROVIDER_PROBE_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
  }
  const payload = await response.json().catch(() => null)
  const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : []
  const ids = []
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : entry?.id
    if (typeof id === 'string' && id.trim()) ids.push(id.trim())
  }
  return ids
}

export async function handleModelsApi(req, res, url, context = {}) {
  if (req.method === 'GET' && url.pathname === '/api/models/catalog') {
    sendJson(res, 200, { models: await listModelCatalog({ context }) })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/models/test-connection') {
    const body = await readJsonBody(req)
    const model = body?.model
    const apiKeyOverride =
      typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : undefined

    if (!model || !model.id || !model.baseUrl) {
      throw requestError('model and baseUrl are required')
    }

    const parsedBaseUrl = validateProbeBaseUrl(model.baseUrl, req, url)
    const apiKey = await resolveTestConnectionApiKey(model, apiKeyOverride, parsedBaseUrl)

    try {
      const result = await probeModelConnection(model, apiKey)
      sendJson(res, 200, result)
    } catch (error) {
      logger.warn('Model connection test failed:', error?.message || error)
      sendJson(res, 200, { ok: false, error: error?.message || String(error) })
    }
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/models/provider-discover') {
    const body = readProviderProbeBody(await readJsonBody(req))
    if (!body.baseUrl) throw requestError('baseUrl is required')
    validateProbeBaseUrl(body.baseUrl, req, url)

    try {
      const models = await fetchProviderModelIds(body)
      sendJson(res, 200, { ok: true, models })
    } catch (error) {
      logger.warn('Provider discover failed:', error?.message || error)
      sendJson(res, 200, { ok: false, error: error?.message || String(error) })
    }
    return
  }

  throw requestError('Not found', 404)
}
