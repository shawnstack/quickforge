import { fetchJsonWithTimeout } from '@/lib/server-agent-http'

export type ExportPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string; name?: string; preview?: boolean }
  | { type: 'missing' | 'tool' | 'error'; name?: string }

export type ExportRow = {
  seq: number
  timestamp?: number
  role: 'skip' | 'compaction' | 'background' | 'user' | 'assistant' | 'toolResult'
  name?: string
  failed?: boolean
  parts?: ExportPart[]
}

type Page = { sessionId: string; version: string; from: number; total: number; title: string; messages: ExportRow[] }

export async function* historyPages(sessionId: string, signal?: AbortSignal) {
  if (!sessionId || /^(?:\.|\.\.)$|[/\\]/.test(sessionId)) throw new Error('Invalid conversation')
  let from = 0
  let total: number | undefined
  let version: string | undefined
  do {
    const url = `/api/sessions/${encodeURIComponent(sessionId)}/export?from=${from}`
    const { response, body } = await fetchJsonWithTimeout<Page>(url, 60000, { signal, cache: 'no-store', redirect: 'error', credentials: 'same-origin' })
    signal?.throwIfAborted()
    if (!response.ok || !body || body.sessionId !== sessionId || body.from !== from || !Number.isSafeInteger(body.total)
      || !body.version || (total !== undefined && (body.total !== total || body.version !== version))
      || !Array.isArray(body.messages) || !body.messages.length || from + body.messages.length > body.total
      || body.messages.some((row, i) => row?.seq !== from + i)) throw new Error('Incomplete conversation')
    total = body.total
    version = body.version
    from += body.messages.length
    yield body
  } while (from < total)
}
