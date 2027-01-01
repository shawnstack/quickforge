import os from 'node:os'
import { renderLanUnlockPage } from '../routes/lan-access.mjs'
import { serveStatic } from '../routes/static.mjs'
import { handleTerminalUpgrade } from '../routes/terminal.mjs'
import { handleBrowserUpgrade } from '../routes/browser.mjs'
import { handleLanProxyUpgrade } from '../lan-proxy.mjs'
import { agentEvents } from '../agent-session-events.mjs'
import { isLoopbackAddress } from '../utils/network.mjs'
import { parseCookies } from '../share-store.mjs'
import { lanAccessCookieName, verifyLanAccessToken } from '../lan-access-store.mjs'
import { verifyLanPairedClientToken } from '../lan-pairing-service.mjs'

function normalizeHostname(value) {
  const trimmed = String(value || '').trim().toLowerCase()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseHostHeader(value) {
  if (typeof value !== 'string' || !value) return null
  if (/[\s/?#\\@]/.test(value) || value.endsWith(':')) return null
  try {
    const parsed = new URL(`http://${value}`)
    if (parsed.username || parsed.password) return null
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null
    if (!parsed.hostname) return null
    return { hostname: normalizeHostname(parsed.hostname), port: parsed.port }
  } catch {
    return null
  }
}

function isLanAccessBootstrapPath(pathname) {
  return pathname === '/api/health'
    || pathname === '/api/lan-access/status'
    || pathname === '/api/lan-access/unlock'
    || pathname === '/api/lan-access/identity'
    || pathname === '/api/lan-access/pair-requests'
    || pathname.startsWith('/api/lan-access/pair-requests/')
}

function isStaticAssetPath(pathname) {
  return pathname.startsWith('/assets/')
    || pathname.startsWith('/downloads/')
    || pathname === '/favicon.svg'
    || pathname === '/vite.svg'
    || pathname === '/manifest.webmanifest'
}

function isSharePath(pathname) {
  return pathname.startsWith('/share/')
    || pathname.startsWith('/api/shared/')
}

function extractBearerToken(req) {
  const auth = String(req.headers?.authorization || '').trim()
  if (!auth.toLowerCase().startsWith('bearer ')) return ''
  return auth.slice(7).trim()
}

async function isAuthorizedRemoteRequest(req) {
  const cookieToken = parseCookies(req.headers.cookie).get(lanAccessCookieName())
  const token = cookieToken || extractBearerToken(req)
  if (!token) return false
  if (token.startsWith('pair.')) {
    return verifyLanPairedClientToken(token)
  }
  return verifyLanAccessToken(token)
}

function sendLanAuthRequired(res) {
  res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error: 'LAN authentication required' }))
}

function writeAndDestroySocket(socket, statusLine) {
  socket.on('error', () => undefined)
  if (!socket.destroyed) {
    try {
      socket.write(`${statusLine}\r\n\r\n`)
    } catch {
      socket.destroy()
      return
    }
  }
  socket.destroy()
}

// 统计当前 HTTP 服务持有的活跃 TCP 连接数，不支持时返回 null。
export function countActiveSockets(server) {
  if (typeof server?.getConnections !== 'function') return null
  return new Promise((resolve) => {
    server.getConnections((error, count) => {
      if (error) resolve(null)
      else resolve(count)
    })
  })
}

// 统计全局 SSE 事件监听器数量，供诊断接口观测连接泄漏。
export function countGlobalStreams() {
  try {
    return agentEvents.listenerCount('agent_event')
  } catch {
    return null
  }
}

function readResponseContentType(res) {
  if (!res) return ''
  // Node.js res.writeHead(status, headers) writes straight to res._header without
  // populating kOutHeaders when setHeader() was never called, leaving getHeader() undefined.
  if (typeof res._header === 'string' && res._header) {
    const headEnd = res._header.indexOf('\r\n\r\n')
    const headerBlock = headEnd >= 0 ? res._header.slice(0, headEnd) : res._header
    const match = headerBlock.match(/^content-type\s*:\s*([^\r\n]+)/im)
    if (match) return match[1].trim()
  }
  if (typeof res.getHeader === 'function') {
    const header = res.getHeader('content-type')
    if (header !== undefined && header !== null && header !== '') {
      return Array.isArray(header) ? header.join(',') : String(header)
    }
  }
  return ''
}

// 识别 SSE/NDJSON 长连接响应，避免被慢请求统计误报。
export function isStreamingResponse(res) {
  try {
    const contentType = readResponseContentType(res)
    if (!contentType) return false
    const value = contentType.toLowerCase()
    return value.includes('text/event-stream') || value.includes('application/x-ndjson')
  } catch {
    return false
  }
}

// 构建 Host 校验、CORS 预检、局域网鉴权与静态/分享兜底响应策略。
export function createHttpAccessPolicy({
  host,
  port,
  vitePort,
  shareLanEnabled,
  getNetworkInterfaces = os.networkInterfaces,
  env,
}) {
  function collectAllowedHostnames() {
    const activeEnv = env || process.env
    const allowedHosts = new Set(['localhost', '127.0.0.1', '::1'])
    const normalizedBindHost = normalizeHostname(host)
    if (normalizedBindHost) allowedHosts.add(normalizedBindHost)

    const extraHosts = String(activeEnv.QUICKFORGE_ALLOWED_HOSTS || '')
      .split(',')
      .map((item) => normalizeHostname(item))
      .filter(Boolean)
    for (const item of extraHosts) allowedHosts.add(item)

    if (activeEnv.QUICKFORGE_ALLOW_REMOTE === '1' || shareLanEnabled) {
      allowedHosts.add('0.0.0.0')
      const interfaces = getNetworkInterfaces() || {}
      for (const entries of Object.values(interfaces)) {
        for (const entry of entries || []) {
          if (!entry || entry.internal || typeof entry.address !== 'string') continue
          const address = entry.address.split('%')[0]
          const normalized = normalizeHostname(address)
          if (normalized) allowedHosts.add(normalized)
        }
      }
    }

    return allowedHosts
  }

  function isAllowedCorsOrigin(origin) {
    if (typeof origin !== 'string' || !origin) return false
    try {
      const parsed = new URL(origin)
      if (!['http:', 'https:'].includes(parsed.protocol)) return false
      if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return false
      if (!collectAllowedHostnames().has(normalizeHostname(parsed.hostname))) return false
      const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
      return originPort === String(port) || originPort === String(vitePort)
    } catch {
      return false
    }
  }

  function isAllowedHostHeader(value) {
    const parsed = parseHostHeader(value)
    if (!parsed) return false
    const allowedHosts = collectAllowedHostnames()
    const expectedPort = String(port)
    const hostPort = parsed.port || '80'
    return allowedHosts.has(parsed.hostname) && hostPort === expectedPort
  }

  function isAllowedRequestHost(req) {
    return isAllowedHostHeader(req.headers.host)
  }

  function applyCorsAndPreflight(req, res) {
    const origin = req.headers.origin
    const originAllowed = origin ? isAllowedCorsOrigin(origin) : false
    if (origin && originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'content-type, x-quickforge-action')
      res.setHeader('Access-Control-Max-Age', '86400')
    }
    const method = String(req.method || 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      res.writeHead(origin && !originAllowed ? 403 : 204)
      res.end()
      return true
    }
    const isSafeMethod = method === 'GET' || method === 'HEAD'
    if (origin && !originAllowed && !isSafeMethod) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Forbidden origin' }))
      return true
    }
    return false
  }

  async function authorizeRequest(req, res, url, remoteAddress) {
    const isRemoteRequest = !isLoopbackAddress(remoteAddress)
    const remoteAuthorized = isRemoteRequest ? await isAuthorizedRemoteRequest(req) : true

    if (
      isRemoteRequest
      && !remoteAuthorized
      && !isLanAccessBootstrapPath(url.pathname)
      && !isSharePath(url.pathname)
      && !isStaticAssetPath(url.pathname)
    ) {
      if (url.pathname.startsWith('/api/')) {
        sendLanAuthRequired(res)
      } else {
        renderLanUnlockPage(res)
      }
      return { isRemoteRequest, remoteAuthorized, blocked: true }
    }

    if (
      url.pathname.startsWith('/api/')
      && isRemoteRequest
      && !remoteAuthorized
      && !(url.pathname.startsWith('/api/shared/') || url.pathname === '/api/health' || url.pathname.startsWith('/api/lan-access/'))
    ) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Remote API access is limited to shared conversation endpoints.' }))
      return { isRemoteRequest, remoteAuthorized, blocked: true }
    }

    return { isRemoteRequest, remoteAuthorized, blocked: false }
  }

  async function handleNonApiRequest(req, res, url, { isRemoteRequest, remoteAuthorized, isDev }) {
    if (url.pathname.startsWith('/share/')) {
      await serveStatic(req, res, url)
      return
    }

    if (isStaticAssetPath(url.pathname)) {
      await serveStatic(req, res, url)
      return
    }

    if (isRemoteRequest && !remoteAuthorized) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Remote access is limited to shared conversation links.' }))
      return
    }

    if (isDev) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`QuickForge local API server is running. Open the Vite app at http://127.0.0.1:${vitePort}`)
      return
    }

    await serveStatic(req, res, url)
  }

  function handleUpgrade(req, socket, head) {
    if (!isAllowedRequestHost(req)) {
      writeAndDestroySocket(socket, 'HTTP/1.1 403 Forbidden')
      return
    }

    const origin = req.headers?.origin
    if (origin && !isAllowedCorsOrigin(origin)) {
      writeAndDestroySocket(socket, 'HTTP/1.1 403 Forbidden')
      return
    }

    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`)
      if (url.pathname.startsWith('/api/terminal/sessions/')) {
        handleTerminalUpgrade(req, socket, head, url, {
          isLocalRequest: isLoopbackAddress(req.socket.remoteAddress),
        })
        return
      }
      if (url.pathname.startsWith('/api/lan-proxy/')) {
        if (!isLoopbackAddress(req.socket.remoteAddress)) {
          writeAndDestroySocket(socket, 'HTTP/1.1 403 Forbidden')
          return
        }
        handleLanProxyUpgrade(req, socket, head, url)
        return
      }
      if (url.pathname === '/api/browser/stream') {
        const isLocal = isLoopbackAddress(req.socket.remoteAddress)
        if (isLocal) {
          handleBrowserUpgrade(req, socket, head)
          return
        }
        void isAuthorizedRemoteRequest(req)
          .then((authorized) => {
            if (!authorized) {
              writeAndDestroySocket(socket, 'HTTP/1.1 401 Unauthorized')
              return
            }
            handleBrowserUpgrade(req, socket, head)
          })
          .catch(() => {
            writeAndDestroySocket(socket, 'HTTP/1.1 500 Internal Server Error')
          })
        return
      }
      writeAndDestroySocket(socket, 'HTTP/1.1 404 Not Found')
    } catch {
      writeAndDestroySocket(socket, 'HTTP/1.1 400 Bad Request')
    }
  }

  return {
    isAllowedRequestHost,
    applyCorsAndPreflight,
    authorizeRequest,
    handleNonApiRequest,
    handleUpgrade,
  }
}
