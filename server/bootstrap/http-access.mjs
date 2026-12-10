import { renderLanUnlockPage } from '../routes/lan-access.mjs'
import { serveStatic } from '../routes/static.mjs'
import { handleTerminalUpgrade } from '../routes/terminal.mjs'
import { agentEvents } from '../agent-session-events.mjs'
import { isLoopbackAddress } from '../utils/network.mjs'
import { parseCookies } from '../share-store.mjs'
import { lanAccessCookieName, verifyLanAccessToken } from '../lan-access-store.mjs'

function parseHostHeader(value) {
  if (!value) return null
  try {
    const parsed = new URL(`http://${value}`)
    return { hostname: parsed.hostname, port: parsed.port }
  } catch {
    return null
  }
}

function isLanAccessBootstrapPath(pathname) {
  return pathname === '/api/health'
    || pathname === '/api/lan-access/status'
    || pathname === '/api/lan-access/unlock'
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

async function isAuthorizedRemoteRequest(req) {
  const token = parseCookies(req.headers.cookie).get(lanAccessCookieName())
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

// 识别 SSE/NDJSON 长连接响应，避免被慢请求统计误报。
export function isStreamingResponse(res) {
  try {
    const contentType = res.getHeader('content-type')
    if (!contentType) return false
    const value = String(contentType).toLowerCase()
    return value.includes('text/event-stream') || value.includes('application/x-ndjson')
  } catch {
    return false
  }
}

// 构建 Host 校验、CORS 预检、局域网鉴权与静态/分享兜底响应策略。
export function createHttpAccessPolicy({ host, port, vitePort, shareLanEnabled }) {
  function isAllowedCorsOrigin(origin) {
    try {
      const parsed = new URL(origin)
      if (!['http:', 'https:'].includes(parsed.protocol)) return false
      if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) return false
      const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
      return originPort === String(port) || originPort === String(vitePort)
    } catch {
      return false
    }
  }

  function isAllowedHostHeader(value) {
    const parsed = parseHostHeader(value)
    if (!parsed) return false
    const allowedHosts = new Set(['localhost', '127.0.0.1', host])
    if (process.env.QUICKFORGE_ALLOW_REMOTE === '1' || shareLanEnabled) {
      allowedHosts.add('0.0.0.0')
      allowedHosts.add(parsed.hostname)
    }
    const expectedPort = String(port)
    const hostPort = parsed.port || '80'
    return allowedHosts.has(parsed.hostname) && hostPort === expectedPort
  }

  function isAllowedRequestHost(req) {
    return isAllowedHostHeader(req.headers.host)
  }

  function applyCorsAndPreflight(req, res) {
    const origin = req.headers.origin
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'content-type, x-quickforge-action')
      res.setHeader('Access-Control-Max-Age', '86400')
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(origin && !isAllowedCorsOrigin(origin) ? 403 : 204)
      res.end()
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

    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`)
      if (url.pathname.startsWith('/api/terminal/sessions/')) {
        handleTerminalUpgrade(req, socket, head, url, {
          isLocalRequest: isLoopbackAddress(req.socket.remoteAddress),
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
