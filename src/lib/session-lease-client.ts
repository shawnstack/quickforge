const CLIENT_ID_STORAGE_KEY = 'quickforge:client-id'

export const LEASE_HEARTBEAT_MS = 20_000

export type SessionLeaseStatus = 'owner' | 'observer' | 'unknown'

export type SessionLeaseFailure = 'network' | 'server' | 'auth' | 'unsupported'

export type SessionLeaseSnapshot = {
  status: SessionLeaseStatus
  holder: string | null
  isOwner: boolean
  expiresAt?: string
  degraded: boolean
  failure?: SessionLeaseFailure
  failureStatus?: number
}

const UNKNOWN_SNAPSHOT: SessionLeaseSnapshot = {
  status: 'unknown',
  holder: null,
  isOwner: false,
  degraded: false,
}

let cachedClientId: string | null = null

function randomId(): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID()
  return `qf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 本标签页的稳定标识。sessionStorage 的作用域正好是「一个标签页」：
 * 刷新保持不变（不会把自己的租约抢成第二个持有者），新标签页/新设备拿到
 * 新值（因此会正确地被判定为旁观者）。
 */
export function getClientId(): string {
  if (cachedClientId) return cachedClientId
  try {
    const stored = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(CLIENT_ID_STORAGE_KEY) : null
    if (stored && stored.trim()) {
      cachedClientId = stored.trim()
      return cachedClientId
    }
    const created = randomId()
    sessionStorage?.setItem(CLIENT_ID_STORAGE_KEY, created)
    cachedClientId = created
    return cachedClientId
  } catch {
    cachedClientId = randomId()
    return cachedClientId
  }
}

/** 测试用：清掉缓存的 clientId。 */
export function resetClientIdCache(): void {
  cachedClientId = null
}

export function leaseSnapshotFromWire(lease: { clientId?: string; expiresAt?: string } | null | undefined, clientId = getClientId()): SessionLeaseSnapshot {
  if (!lease || typeof lease.clientId !== 'string' || !lease.clientId) {
    return { status: 'owner', holder: null, isOwner: true, degraded: false }
  }
  const isOwner = lease.clientId === clientId
  return {
    status: isOwner ? 'owner' : 'observer',
    holder: lease.clientId,
    isOwner,
    expiresAt: lease.expiresAt,
    degraded: false,
  }
}

export type LeaseRequestResult =
  | { ok: true; snapshot: SessionLeaseSnapshot }
  | { ok: false; snapshot: SessionLeaseSnapshot }

function leaseUrl(baseUrl: string, sessionId: string): string {
  return `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/lease`
}

/**
 * 把失败响应分类成 `SessionLeaseFailure`。
 *
 * 404/405/501 是「服务端没有这个端点」，必须与并发冲突、认证失败区分开：
 * 老版本服务端本来就没有租约，它对写请求的判定是「无租约即可写」，所以客户端
 * 跟着照旧可写才是正确行为，把它当成降级会凭空禁掉一个根本没在竞争的会话。
 */
function failureFromStatus(status: number): SessionLeaseFailure {
  if (status === 404 || status === 405 || status === 501) return 'unsupported'
  if (status === 401 || status === 403) return 'auth'
  return 'server'
}

async function requestLease(
  baseUrl: string,
  sessionId: string,
  options: { method: 'POST' | 'DELETE'; takeover?: boolean },
): Promise<LeaseRequestResult> {
  const clientId = getClientId()
  try {
    const response = await fetch(leaseUrl(baseUrl, sessionId), {
      method: options.method,
      headers: {
        'content-type': 'application/json',
        'x-quickforge-client-id': clientId,
      },
      body: options.method === 'POST' ? JSON.stringify({ clientId, takeover: options.takeover === true }) : undefined,
      cache: 'no-store',
      ...(options.method === 'DELETE' ? { keepalive: true } : {}),
    })
    const payload = await response.json().catch(() => null) as
      | { lease?: { clientId?: string; expiresAt?: string } | null }
      | null
    if (response.ok) {
      return { ok: true, snapshot: leaseSnapshotFromWire(payload?.lease, clientId) }
    }
    if (response.status === 409) {
      return { ok: false, snapshot: leaseSnapshotFromWire(payload?.lease, clientId) }
    }
    const failure = failureFromStatus(response.status)
    if (failure === 'unsupported') {
      return {
        ok: false,
        snapshot: { status: 'owner', holder: null, isOwner: true, degraded: false, failure, failureStatus: response.status },
      }
    }
    return {
      ok: false,
      snapshot: { ...UNKNOWN_SNAPSHOT, degraded: true, failure, failureStatus: response.status },
    }
  } catch {
    return { ok: false, snapshot: { ...UNKNOWN_SNAPSHOT, degraded: true, failure: 'network' } }
  }
}

/** 获取或续约租约。 */
export function acquireLease(baseUrl: string, sessionId: string): Promise<LeaseRequestResult> {
  return requestLease(baseUrl, sessionId, { method: 'POST' })
}

/** 主动接管租约（用户点「在此窗口接管」）。 */
export function takeOverLease(baseUrl: string, sessionId: string): Promise<LeaseRequestResult> {
  return requestLease(baseUrl, sessionId, { method: 'POST', takeover: true })
}

/** 释放租约（关闭页面/切换会话时）。只允许持有者释放，旁观者调用是 no-op。 */
export function releaseLease(baseUrl: string, sessionId: string): Promise<LeaseRequestResult> {
  return requestLease(baseUrl, sessionId, { method: 'DELETE' })
}
