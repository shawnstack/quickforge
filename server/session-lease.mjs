export const SESSION_LEASE_TTL_MS = 60_000

const MAX_CLIENT_ID_LENGTH = 128

function normalizeClientId(clientId) {
  if (typeof clientId !== 'string') return null
  const trimmed = clientId.trim()
  if (!trimmed || trimmed.length > MAX_CLIENT_ID_LENGTH) return null
  return trimmed
}

function readClock(now) {
  return Number.isFinite(now) ? now : Date.now()
}

/**
 * 创建一把会话租约表。返回的全是纯同步函数，因此「检查 + 写入」之间没有
 * await 空窗，天然原子。
 *
 * @param {{ publish?: (sessionId: string, lease: object|null) => void, ttlMs?: number }} [options]
 */
export function createSessionLeaseStore(options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : SESSION_LEASE_TTL_MS
  const publish = typeof options.publish === 'function' ? options.publish : () => {}
  const leases = new Map()
  let nextFence = 1

  function snapshot(entry) {
    if (!entry) return null
    return {
      clientId: entry.clientId,
      acquiredAt: entry.acquiredAt,
      renewedAt: entry.renewedAt,
      expiresAt: new Date(entry.expiresAtMs).toISOString(),
      fence: entry.fence,
    }
  }

  /**
   * 广播失败绝不能让写入失败：租约是并发保护，不是可用性依赖。
   */
  function emit(sessionId, lease) {
    try {
      publish(sessionId, lease)
    } catch {
      // 事件总线（会话已销毁 / 监听器抛错）不应影响租约本身的正确性。
    }
  }

  function isExpired(entry, now) {
    return !entry || now >= entry.expiresAtMs
  }

  function take(sessionId, clientId, now) {
    const at = readClock(now)
    const entry = {
      clientId,
      acquiredAt: new Date(at).toISOString(),
      renewedAt: new Date(at).toISOString(),
      expiresAtMs: at + ttlMs,
      fence: nextFence++,
    }
    leases.set(sessionId, entry)
    return entry
  }

  /**
   * 获取或续约租约。
   *
   * @returns {{ ok: true, lease: object, acquired: boolean }
   *   | { ok: false, lease: object, reason: 'held', holder: string }}
   */
  function acquire(sessionId, rawClientId, now) {
    const clientId = normalizeClientId(rawClientId)
    if (!clientId) return { ok: false, reason: 'invalid', lease: null, holder: null }
    const at = readClock(now)
    const current = leases.get(sessionId)

    if (!current || isExpired(current, at)) {
      const lease = take(sessionId, clientId, at)
      emit(sessionId, snapshot(lease))
      return { ok: true, lease: snapshot(lease), acquired: true }
    }

    if (current.clientId === clientId) {
      current.renewedAt = new Date(at).toISOString()
      current.expiresAtMs = at + ttlMs
      return { ok: true, lease: snapshot(current), acquired: false }
    }

    return { ok: false, reason: 'held', lease: snapshot(current), holder: current.clientId }
  }

  /**
   * 主动接管（用户点「在此窗口接管」）。无条件覆盖当前持有者并广播。
   */
  function forceTake(sessionId, rawClientId, now) {
    const clientId = normalizeClientId(rawClientId)
    if (!clientId) return { ok: false, reason: 'invalid', lease: null }
    const lease = take(sessionId, clientId, now)
    emit(sessionId, snapshot(lease))
    return { ok: true, lease: snapshot(lease), acquired: true }
  }

  /**
   * 释放租约。只允许持有者释放，避免旁观者关闭页面时把持有者的写权限打掉。
   */
  function release(sessionId, rawClientId) {
    const clientId = normalizeClientId(rawClientId)
    const current = leases.get(sessionId)
    if (!current) return { ok: true, released: false }
    if (current.clientId !== clientId) {
      return { ok: false, reason: 'held', holder: current.clientId, released: false }
    }
    leases.delete(sessionId)
    emit(sessionId, null)
    return { ok: true, released: true }
  }

  /**
   * 只读查询：过期租约按「无人持有」返回，避免调用方读到已失效的持有者。
   */
  function get(sessionId, now) {
    const current = leases.get(sessionId)
    if (!current) return null
    if (isExpired(current, readClock(now))) return null
    return snapshot(current)
  }

  /**
   * 写权限判定。无租约 → 允许（沿用旧行为）；有租约 → 必须持有者本人。
   * 这是所有写路由的统一守卫口径。
   */
  function canWrite(sessionId, rawClientId, now) {
    const current = get(sessionId, now)
    if (!current) return { ok: true, takeover: false }
    const clientId = normalizeClientId(rawClientId)
    if (clientId && clientId === current.clientId) return { ok: true, takeover: false }
    return { ok: false, holder: current.clientId, lease: current }
  }

  /**
   * 会话销毁时清理（`destroyAgent`）。带 fence 释放，避免「旧连接的迟到释放
   * 清掉新会话租约」这一类跨代误释放。force 为 true 时无条件删除。
   */
  function clear(sessionId, { fence, force = false } = {}) {
    const current = leases.get(sessionId)
    if (!current) return false
    if (!force) {
      if (!Number.isFinite(fence) || current.fence !== fence) return false
    }
    leases.delete(sessionId)
    emit(sessionId, null)
    return true
  }

  /** 仅用于测试/诊断。 */
  function size() {
    return leases.size
  }

  return { acquire, forceTake, release, get, canWrite, clear, size, ttlMs }
}
