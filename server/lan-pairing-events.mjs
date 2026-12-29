const SSE_HEARTBEAT_MS = 25_000

/** 本机局域网配对 SSE 事件中心：集中管理订阅者、事件广播、心跳保活与清理。 */
export function createLanPairingEventHub() {
  const subscribers = new Set()
  let heartbeatTimer = null

  function broadcast(type, payload) {
    if (subscribers.size === 0) return
    const chunk = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of Array.from(subscribers)) {
      try {
        if (res.writableEnded || res.destroyed) {
          subscribers.delete(res)
          continue
        }
        res.write(chunk)
      } catch {
        subscribers.delete(res)
      }
    }
  }

  function subscribe(req, res, initialSnapshot) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store, must-revalidate',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    subscribers.add(res)
    res.write(`event: snapshot\ndata: ${JSON.stringify(initialSnapshot)}\n\n`)

    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        if (subscribers.size === 0) {
          clearInterval(heartbeatTimer)
          heartbeatTimer = null
          return
        }
        for (const client of Array.from(subscribers)) {
          try {
            if (client.writableEnded || client.destroyed) {
              subscribers.delete(client)
              continue
            }
            client.write(': ping\n\n')
          } catch {
            subscribers.delete(client)
          }
        }
      }, SSE_HEARTBEAT_MS)
      heartbeatTimer.unref?.()
    }

    res.on('close', () => {
      subscribers.delete(res)
    })
  }

  function closeAll() {
    for (const res of subscribers) {
      try { res.end() } catch { /* ignore */ }
    }
    subscribers.clear()
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
  }

  return { broadcast, subscribe, closeAll }
}
