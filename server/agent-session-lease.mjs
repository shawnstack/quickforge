import { agentSessions } from './agent-session-store.mjs'
import { emitSessionEvent } from './agent-session-events.mjs'
import { createSessionLeaseStore } from './session-lease.mjs'

function publishToSession(sessionId, lease) {
  const session = agentSessions.get(sessionId)
  if (!session) return
  emitSessionEvent(session, { type: 'session_lease', lease })
}

const store = createSessionLeaseStore({ publish: publishToSession })

/** 获取或续约租约。 */
export function acquireSessionLease(sessionId, clientId) {
  return store.acquire(sessionId, clientId)
}

/** 主动接管租约（用户显式点击「在此窗口接管」）。 */
export function takeOverSessionLease(sessionId, clientId) {
  return store.forceTake(sessionId, clientId)
}

/** 释放租约（只允许持有者）。 */
export function releaseSessionLease(sessionId, clientId) {
  return store.release(sessionId, clientId)
}

/** 只读查询当前有效租约。 */
export function getSessionLease(sessionId) {
  return store.get(sessionId)
}

/** 写权限判定，供写路由的统一守卫使用。 */
export function canWriteSession(sessionId, clientId) {
  return store.canWrite(sessionId, clientId)
}

/** 会话销毁时清理租约（`destroyAgent`）。 */
export function clearSessionLease(sessionId, options) {
  return store.clear(sessionId, options)
}
