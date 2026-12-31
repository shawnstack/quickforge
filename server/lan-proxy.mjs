import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { lanAccessCookieName } from './lan-access-store.mjs'
import {
  getConnectedHostForProxy,
  markConnectedHostReachable,
  markConnectedHostRevoked,
  markConnectedHostUnreachable,
} from './lan-pairing-service.mjs'
import { isLanPeerHostname } from './utils/network.mjs'
import { logger } from './utils/logger.mjs'

const FORBIDDEN_UPSTREAM_PREFIXES = [
  '/api/lan-access',
  '/api/lan-proxy',
]

const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'cookie',
  'origin',
  'referer',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
])

const STRIPPED_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'connection',
  'keep-alive',
  'transfer-encoding',
])

function parseLanProxyPath(pathname) {
  const match = /^\/api\/lan-proxy\/([^/]+)(\/.*)$/.exec(String(pathname || ''))
  if (!match) return null
  const hostId = decodeURIComponent(match[1])
  const upstreamPath = match[2]
  if (!hostId || !upstreamPath.startsWith('/api/')) return null
  return { hostId, upstreamPath }
}

function isForbiddenUpstreamPath(upstreamPath) {
  return FORBIDDEN_UPSTREAM_PREFIXES.some(
    (prefix) => upstreamPath === prefix || upstreamPath.startsWith(`${prefix}/`),
  )
}

function resolveUpstreamTarget(hostId, upstreamPath, search, { allowLoopback = false } = {}) {
  const hostRecord = getConnectedHostForProxy(hostId)
  if (!hostRecord) {
    const error = new Error('Connected LAN host not found.')
    error.statusCode = 404
    error.errorCode = 'LAN_HOST_NOT_FOUND'
    throw error
  }
  if (hostRecord.status !== 'active') {
    const error = new Error('LAN host authorization is no longer active.')
    error.statusCode = 401
    error.errorCode = 'LAN_HOST_REVOKED'
    throw error
  }
  if (hostRecord.expiresAt && Date.parse(hostRecord.expiresAt) <= Date.now()) {
    markConnectedHostRevoked(hostRecord.id)
    const error = new Error('LAN host authorization has expired.')
    error.statusCode = 401
    error.errorCode = 'LAN_HOST_REVOKED'
    throw error
  }
  let targetUrl
  try {
    targetUrl = new URL(`${upstreamPath}${search || ''}`, hostRecord.baseUrl)
  } catch {
    const error = new Error('Invalid LAN host URL.')
    error.statusCode = 502
    throw error
  }
  if (!['http:', 'https:'].includes(targetUrl.protocol) || !isLanPeerHostname(targetUrl.hostname, { allowLoopback })) {
    const error = new Error('Blocked non-LAN proxy target.')
    error.statusCode = 403
    throw error
  }
  return { hostRecord, targetUrl }
}

/**
 * 本机向已获授权局域网主机的透明 HTTP / SSE 代理：
 * 仅允许本机请求调用；注入单向配对令牌 Cookie；上游返回 401 时立即标记失效并通知前端切回本机。
 */
export async function handleLanProxyApi(req, res, url, context = {}) {
  if (!context.isLocalRequest) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: 'LAN proxy is only available from the local host.' }))
    return
  }

  const parsed = parseLanProxyPath(url.pathname)
  if (!parsed) {
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: 'Invalid LAN proxy path.' }))
    return
  }
  if (isForbiddenUpstreamPath(parsed.upstreamPath)) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: 'Access to remote LAN pairing settings is forbidden.' }))
    return
  }

  let target
  try {
    target = resolveUpstreamTarget(parsed.hostId, parsed.upstreamPath, url.search, {
      allowLoopback: context.allowLoopback === true,
    })
  } catch (error) {
    const status = error?.statusCode || 500
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    if (error?.errorCode === 'LAN_HOST_REVOKED' || error?.errorCode === 'LAN_HOST_NOT_FOUND') {
      headers['x-quickforge-lan-host-revoked'] = '1'
    }
    res.writeHead(status, headers)
    res.end(JSON.stringify({ error: error?.message || 'LAN proxy failed', code: error?.errorCode }))
    return
  }

  const { hostRecord, targetUrl } = target
  const forwardHeaders = {}
  for (const [key, value] of Object.entries(req.headers || {})) {
    const lower = key.toLowerCase()
    if (STRIPPED_REQUEST_HEADERS.has(lower) || value === undefined) continue
    forwardHeaders[lower] = value
  }
  forwardHeaders.host = targetUrl.host
  forwardHeaders.cookie = `${lanAccessCookieName()}=${encodeURIComponent(hostRecord.token)}`
  forwardHeaders['x-quickforge-lan-proxy'] = '1'

  const transport = targetUrl.protocol === 'https:' ? https : http

  await new Promise((resolve) => {
    let settled = false
    let clientAborted = false
    let activeProxyRes = null
    const finish = () => {
      if (settled) return
      settled = true
      resolve()
    }

    const proxyReq = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        headers: forwardHeaders,
      },
      (proxyRes) => {
        activeProxyRes = proxyRes
        if (clientAborted) {
          proxyRes.destroy()
          finish()
          return
        }
        const statusCode = proxyRes.statusCode || 502
        const responseHeaders = {}
        for (const [key, value] of Object.entries(proxyRes.headers || {})) {
          const lower = key.toLowerCase()
          if (STRIPPED_RESPONSE_HEADERS.has(lower) || value === undefined) continue
          responseHeaders[lower] = value
        }
        if (statusCode === 401) {
          markConnectedHostRevoked(hostRecord.id)
          responseHeaders['x-quickforge-lan-host-revoked'] = '1'
        } else {
          markConnectedHostReachable(hostRecord.id, { baseUrl: hostRecord.baseUrl })
        }
        const contentType = String(proxyRes.headers?.['content-type'] || '').toLowerCase()
        if (contentType.includes('text/event-stream')) {
          responseHeaders['cache-control'] = 'no-cache, no-store, must-revalidate'
          responseHeaders['x-accel-buffering'] = 'no'
          res.setTimeout?.(0)
        }
        res.writeHead(statusCode, responseHeaders)
        proxyRes.pipe(res)
        proxyRes.on('end', finish)
        proxyRes.on('error', () => {
          if (!res.writableEnded) res.end()
          finish()
        })
      },
    )

    proxyReq.on('error', (error) => {
      if (clientAborted) {
        finish()
        return
      }
      markConnectedHostUnreachable(hostRecord.id, { baseUrl: hostRecord.baseUrl })
      logger.warn('LAN proxy upstream request failed', {
        hostId: hostRecord.id,
        target: targetUrl.origin,
        error: error?.message || String(error),
      })
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({
          error: `Unable to reach paired LAN host "${hostRecord.name}" (${hostRecord.baseUrl}).`,
          code: 'LAN_HOST_UNREACHABLE',
        }))
      } else if (!res.writableEnded) {
        res.end()
      }
      finish()
    })

    // 注意：Node.js 16+ 中 req 在读完请求体后会立刻触发 close（此时响应尚未返回），
    // 不能监听 req.on('close') 来判断断连，必须监听 res.on('close') + !res.writableEnded。
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true
        activeProxyRes?.destroy()
        proxyReq.destroy()
      }
      finish()
    })

    req.on('error', () => {
      clientAborted = true
      activeProxyRes?.destroy()
      proxyReq.destroy()
      finish()
    })

    if (req.method === 'GET' || req.method === 'HEAD' || req.readableEnded) {
      proxyReq.end()
    } else {
      req.pipe(proxyReq)
    }
  })
}

/** 本机向已获授权局域网主机的 WebSocket 升级隧道（目前仅放行 /api/browser/stream）。 */
export function handleLanProxyUpgrade(req, socket, head, url, { allowLoopback = false } = {}) {
  const parsed = parseLanProxyPath(url.pathname)
  if (!parsed || parsed.upstreamPath !== '/api/browser/stream') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
    socket.destroy()
    return
  }

  let target
  try {
    target = resolveUpstreamTarget(parsed.hostId, parsed.upstreamPath, url.search, { allowLoopback })
  } catch (error) {
    const code = error?.statusCode === 401 ? '401 Unauthorized' : '404 Not Found'
    socket.write(`HTTP/1.1 ${code}\r\n\r\n`)
    socket.destroy()
    return
  }

  const { hostRecord, targetUrl } = target
  const port = Number(targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80))
  const upstreamSocket = net.connect(port, targetUrl.hostname, () => {
    markConnectedHostReachable(hostRecord.id, { baseUrl: hostRecord.baseUrl })
    const headerLines = [`GET ${targetUrl.pathname}${targetUrl.search} HTTP/1.1`, `Host: ${targetUrl.host}`]
    for (const [key, value] of Object.entries(req.headers || {})) {
      const lower = key.toLowerCase()
      if (lower === 'host' || lower === 'cookie' || lower === 'origin' || value === undefined) continue
      headerLines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
    }
    headerLines.push(`Cookie: ${lanAccessCookieName()}=${encodeURIComponent(hostRecord.token)}`)
    upstreamSocket.write(`${headerLines.join('\r\n')}\r\n\r\n`)
    if (head && head.length > 0) upstreamSocket.write(head)
    upstreamSocket.pipe(socket)
    socket.pipe(upstreamSocket)
  })

  const teardown = () => {
    if (!upstreamSocket.destroyed) upstreamSocket.destroy()
    if (!socket.destroyed) socket.destroy()
  }
  upstreamSocket.on('error', teardown)
  socket.on('error', teardown)
}
