import type { ActiveAgentStatus } from '../server-agent-types'

const ACTIVE_AGENT_STATUS_DEDUPE_MS = 200

let activeAgentStatusInflight: {
  baseUrl: string
  startedAt: number
  promise: Promise<ActiveAgentStatus[]>
} | null = null

export function fetchActiveAgentStatuses(baseUrl = ''): Promise<ActiveAgentStatus[]> {
  const now = Date.now()
  const inflight = activeAgentStatusInflight
  if (inflight && inflight.baseUrl === baseUrl && now - inflight.startedAt < ACTIVE_AGENT_STATUS_DEDUPE_MS) {
    return inflight.promise
  }

  const promise = (async (): Promise<ActiveAgentStatus[]> => {
    const res = await fetch(`${baseUrl}/api/agents`, { cache: 'no-store' })
    if (!res.ok) return []
    const payload = await res.json().catch(() => null) as { sessions?: ActiveAgentStatus[] } | null
    return Array.isArray(payload?.sessions) ? payload.sessions : []
  })()

  activeAgentStatusInflight = { baseUrl, startedAt: now, promise }
  void promise.finally(() => {
    if (activeAgentStatusInflight?.promise === promise) activeAgentStatusInflight = null
  })
  return promise
}
