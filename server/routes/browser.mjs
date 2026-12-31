import { WebSocketServer } from 'ws'
import { getBrowserHost, peekBrowserHost } from '../browser/index.mjs'
import {
  clearSessionBrowserHistory,
  getSessionBrowserHistory,
  parseMainAgentBrowserSessionId,
} from '../browser/history-repository.mjs'
import { readJsonBody, sendJson } from '../utils/response.mjs'

const wsServer = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 })
const MAX_FRAME_BUFFERED_BYTES = 8 * 1024 * 1024

function methodNotAllowed() {
  const error = new Error('Method not allowed')
  error.statusCode = 405
  return error
}

function sendSocketJson(ws, payload) {
  if (ws.readyState !== ws.OPEN) return
  if (payload?.type === 'frame' && ws.bufferedAmount > MAX_FRAME_BUFFERED_BYTES) return
  try {
    ws.send(JSON.stringify(payload))
  } catch {
    return
  }
}

async function handleClientCommand(host, message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return
  switch (message.type) {
    case 'navigate':
      if (typeof message.url === 'string') await host.navigateManual(message.url)
      return
    case 'back':
      await host.goBack()
      return
    case 'forward':
      await host.goForward()
      return
    case 'reload':
      await host.reload()
      return
    case 'stop':
      await host.stopLoading()
      return
    case 'viewport':
      await host.setViewport({
        width: message.width,
        height: message.height,
        deviceScaleFactor: message.deviceScaleFactor,
      })
      return
    case 'zoom':
      await host.setZoom(message.zoom)
      return
    case 'mouse':
      await host.dispatchMouse({
        type: message.eventType,
        x: message.x,
        y: message.y,
        button: message.button,
        buttons: message.buttons,
        clickCount: message.clickCount,
        modifiers: message.modifiers,
      })
      return
    case 'wheel':
      await host.dispatchWheel({
        x: message.x,
        y: message.y,
        deltaX: message.deltaX,
        deltaY: message.deltaY,
      })
      return
    case 'key':
      await host.dispatchKey({
        type: message.eventType,
        key: message.key,
        code: message.code,
        text: message.text,
        modifiers: message.modifiers,
        windowsVirtualKeyCode: message.windowsVirtualKeyCode,
        nativeVirtualKeyCode: message.nativeVirtualKeyCode,
        commands: message.commands,
      })
      return
    case 'insertText':
      if (typeof message.text === 'string') await host.insertText(message.text)
      return
    default:
      return
  }
}

function resolveHistorySessionId(url) {
  const direct = url.searchParams.get('sessionId')
  if (typeof direct === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(direct.trim())) {
    return direct.trim()
  }
  return parseMainAgentBrowserSessionId(url.searchParams.get('browserSessionId') || '')
}

/** 处理 `/api/browser/*` REST 控制与状态查询接口。 */
export async function handleBrowserApi(req, res, url, { host } = {}) {
  const method = String(req.method || 'GET').toUpperCase()
  const pathname = url.pathname

  if (pathname === '/api/browser/history') {
    const sessionId = resolveHistorySessionId(url)
    if (!sessionId) {
      const error = new Error('Invalid or missing agent browser sessionId')
      error.statusCode = 400
      throw error
    }
    const browserSessionId = `agent-browser:${sessionId}`
    if (method === 'GET') {
      const limit = url.searchParams.get('limit')
      const offset = url.searchParams.get('offset')
      const history = await getSessionBrowserHistory(sessionId, {
        ...(limit !== null ? { limit: Number(limit) } : {}),
        ...(offset !== null ? { offset: Number(offset) } : {}),
      })
      const existingHost = host || peekBrowserHost(browserSessionId)
      const liveState = existingHost ? existingHost.getState() : null
      sendJson(res, 200, {
        ...history,
        liveRunning: Boolean(liveState?.running),
        liveState,
      })
      return
    }
    if (method === 'DELETE') {
      const cleared = await clearSessionBrowserHistory(sessionId)
      const existingHost = host || peekBrowserHost(browserSessionId)
      existingHost?.broadcastEvent?.({ type: 'history_cleared', sessionId, browserSessionId })
      sendJson(res, 200, { ok: true, ...cleared })
      return
    }
    throw methodNotAllowed()
  }

  const resolvedHost = host || getBrowserHost(url.searchParams.get('browserSessionId') || 'user-browser')

  if (pathname === '/api/browser/status') {
    if (method !== 'GET') throw methodNotAllowed()
    sendJson(res, 200, resolvedHost.getState())
    return
  }

  if (pathname === '/api/browser/navigate') {
    if (method !== 'POST') throw methodNotAllowed()
    const body = await readJsonBody(req, 16 * 1024)
    const result = await resolvedHost.navigateManual(body?.url)
    sendJson(res, result?.ok === false ? 400 : 200, { ...result, state: resolvedHost.getState() })
    return
  }

  if (pathname === '/api/browser/back') {
    if (method !== 'POST') throw methodNotAllowed()
    const result = await resolvedHost.goBack()
    sendJson(res, 200, { ...result, state: resolvedHost.getState() })
    return
  }

  if (pathname === '/api/browser/forward') {
    if (method !== 'POST') throw methodNotAllowed()
    const result = await resolvedHost.goForward()
    sendJson(res, 200, { ...result, state: resolvedHost.getState() })
    return
  }

  if (pathname === '/api/browser/reload') {
    if (method !== 'POST') throw methodNotAllowed()
    const result = await resolvedHost.reload()
    sendJson(res, 200, { ...result, state: resolvedHost.getState() })
    return
  }

  if (pathname === '/api/browser/stop') {
    if (method !== 'POST') throw methodNotAllowed()
    const result = await resolvedHost.stopLoading()
    sendJson(res, 200, { ...result, state: resolvedHost.getState() })
    return
  }

  if (pathname === '/api/browser/zoom') {
    if (method !== 'POST') throw methodNotAllowed()
    const body = await readJsonBody(req, 4 * 1024)
    const state = await resolvedHost.setZoom(body?.zoom)
    sendJson(res, 200, { ok: true, state })
    return
  }

  if (pathname === '/api/browser/close') {
    if (method !== 'POST') throw methodNotAllowed()
    await resolvedHost.discardSession()
    sendJson(res, 200, { ok: true, state: resolvedHost.getState() })
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}

/** 处理 `/api/browser/stream` WebSocket 升级：下推实时画面与状态，接收键鼠/IME/导航指令。 */
export function handleBrowserUpgrade(req, socket, head, { host } = {}) {
  const requestUrl = new URL(req.url || '/api/browser/stream', `http://${req.headers.host || '127.0.0.1'}`)
  const resolvedHost = host || getBrowserHost(requestUrl.searchParams.get('browserSessionId') || 'user-browser')
  wsServer.handleUpgrade(req, socket, head, (ws) => {
    const unsubscribe = resolvedHost.subscribe((payload) => {
      sendSocketJson(ws, payload)
    })

    ws.on('message', (raw) => {
      let message
      try {
        message = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'))
      } catch {
        return
      }
      void handleClientCommand(resolvedHost, message).catch((error) => {
        sendSocketJson(ws, {
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      })
    })

    const cleanup = () => {
      unsubscribe()
    }
    ws.on('close', cleanup)
    ws.on('error', cleanup)
  })
}
