const active = new Map()
const waking = new Set()

export function reflectionBusy() {
  return Object.assign(new Error('Bot 正在工作，请稍后再试。'), { statusCode: 409, errorCode: 'BOT_REFLECTION_BUSY' })
}

export function beginHeartbeat(id) {
  if (waking.has(id) || active.has(id)) return false
  waking.add(id)
  return true
}

export function endHeartbeat(id) {
  waking.delete(id)
}

export function reflecting(id) {
  return active.has(id)
}

export async function withReflection(bot, operation) {
  if (reflecting(bot.id) || waking.has(bot.id)) throw reflectionBusy()
  const controller = new AbortController()
  active.set(bot.id, { controller, sessionId: bot.sessionId })
  try {
    return await operation(controller.signal)
  } finally {
    active.delete(bot.id)
  }
}

export function interruptReflectionForSession(sessionId) {
  if (!sessionId || !active.size) return
  for (const item of active.values()) {
    if (item.sessionId === sessionId) item.controller.abort(reflectionBusy())
  }
}

export function cancelReflections() {
  for (const item of active.values()) item.controller.abort(reflectionBusy())
}
