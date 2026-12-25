import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { fetchJsonWithTimeout } from '../server-agent-http'
import { STATE_REQUEST_TIMEOUT_MS } from './core'

export type SessionMessagesPage = { messages: AgentMessage[]; count: number; hasMore: boolean; logVersion?: number }

export async function fetchSessionMessagesPage(baseUrl: string, sessionId: string, after: number): Promise<SessionMessagesPage | null> {
  const url = `${baseUrl}/api/agents/${encodeURIComponent(sessionId)}/messages?after=${after}`
  const { response, body } = await fetchJsonWithTimeout<Partial<SessionMessagesPage> & { after?: number }>(url, STATE_REQUEST_TIMEOUT_MS)
  if (!response.ok || !Array.isArray(body?.messages) || (body.after !== undefined && body.after !== after)) return null
  return { messages: body.messages, count: body.count ?? after + body.messages.length, hasMore: Boolean(body.hasMore), logVersion: body.logVersion }
}

export async function fetchAllSessionMessages(baseUrl: string, sessionId: string): Promise<AgentMessage[]> {
  const all: AgentMessage[] = []
  let after = 0
  for (let guard = 0; guard < 128; guard += 1) {
    const page = await fetchSessionMessagesPage(baseUrl, sessionId, after)
    if (!page) break
    all.push(...page.messages)
    if (!page.hasMore || page.messages.length === 0) break
    after += page.messages.length
  }
  return all
}
