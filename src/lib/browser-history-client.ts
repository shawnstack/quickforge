import { getDirectBackendBaseUrl } from './backend-url'

export type PersistedBrowserHighlight = {
  x: number
  y: number
  viewportWidth: number
  viewportHeight: number
  kind: 'click' | 'type'
}

export type PersistedBrowserState = {
  sessionId: string
  browserSessionId: string
  lastUrl: string
  lastTitle: string
  lastScreenshotAssetId: string | null
  lastScreenshotUrl: string | null
  lastTool: string | null
  lastError: string | null
  stepCount: number
  updatedAt: number
}

export type PersistedBrowserAction = {
  id: string
  sessionId: string
  browserSessionId: string
  seq: number
  toolName: string
  status: 'ok' | 'error'
  args: Record<string, unknown>
  resultSummary: string
  url: string
  title: string
  screenshotAssetId: string | null
  screenshotUrl: string | null
  highlight: PersistedBrowserHighlight | null
  durationMs: number
  createdAt: number
}

export type BrowserHistoryResponse = {
  sessionId: string
  browserSessionId: string
  state: PersistedBrowserState | null
  actions: PersistedBrowserAction[]
  totalActions: number
  hasMore: boolean
  liveRunning: boolean
}

export const OPEN_AGENT_BROWSER_EVENT = 'quickforge:open-agent-browser'

export type OpenAgentBrowserDetail = {
  sessionId?: string
  browserSessionId?: string
}

/** 触发跨组件事件以打开或聚焦当前会话的 AI 浏览器标签。 */
export function dispatchOpenAgentBrowser(detail: OpenAgentBrowserDetail = {}) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<OpenAgentBrowserDetail>(OPEN_AGENT_BROWSER_EVENT, { detail }))
}

/** 从 `agent-browser:<sessionId>` 中提取主会话 ID（排除 subagent 临时上下文）。 */
export function extractMainAgentBrowserSessionId(browserSessionId: string | undefined): string | null {
  if (typeof browserSessionId !== 'string') return null
  const trimmed = browserSessionId.trim()
  if (!trimmed.startsWith('agent-browser:')) return null
  const rest = trimmed.slice('agent-browser:'.length)
  if (!rest || rest.includes(':subagent:')) return null
  return rest
}

/** 按 id/seq 去重并按 seq 倒序合并浏览器操作记录，确保实时推送与异步分页互不覆盖。 */
export function mergeBrowserActions(
  existing: PersistedBrowserAction[],
  incoming: PersistedBrowserAction[],
): PersistedBrowserAction[] {
  const byKey = new Map<string, PersistedBrowserAction>()
  for (const item of existing) {
    if (!item?.id) continue
    byKey.set(item.id, item)
  }
  for (const item of incoming) {
    if (!item?.id) continue
    const prev = byKey.get(item.id)
    if (!prev || item.seq >= prev.seq) {
      byKey.set(item.id, item)
    }
  }
  return [...byKey.values()].sort((a, b) => {
    if (b.seq !== a.seq) return b.seq - a.seq
    return b.createdAt - a.createdAt
  })
}

/** 合并新旧持久化状态，避免晚到的旧快照把更新后的步数或最新截图覆盖回去。 */
export function pickNewerBrowserState(
  current: PersistedBrowserState | null,
  candidate: PersistedBrowserState | null,
): PersistedBrowserState | null {
  if (!candidate) return current
  if (!current) return candidate
  if (candidate.stepCount > current.stepCount) return candidate
  if (candidate.stepCount < current.stepCount) return current
  if (candidate.updatedAt >= current.updatedAt) return candidate
  return current
}

/** 将后端返回的相对图片路径解析为当前环境可直接访问的完整地址。 */
export function resolveBrowserAssetUrl(assetUrl: string | null | undefined): string | null {
  if (typeof assetUrl !== 'string' || !assetUrl) return null
  if (/^https?:\/\//i.test(assetUrl)) return assetUrl
  return `${getDirectBackendBaseUrl()}${assetUrl}`
}

/** 查询指定 AI 浏览器会话的持久化最后状态与操作轨迹。 */
export async function fetchBrowserHistory(
  browserSessionId: string,
  options: { limit?: number; offset?: number; signal?: AbortSignal } = {},
): Promise<BrowserHistoryResponse | null> {
  if (typeof fetch !== 'function') return null
  const params = new URLSearchParams({ browserSessionId })
  if (typeof options.limit === 'number' && Number.isFinite(options.limit)) {
    params.set('limit', String(Math.max(1, Math.floor(options.limit))))
  }
  if (typeof options.offset === 'number' && Number.isFinite(options.offset)) {
    params.set('offset', String(Math.max(0, Math.floor(options.offset))))
  }
  const base = getDirectBackendBaseUrl()
  const response = await fetch(`${base}/api/browser/history?${params.toString()}`, {
    cache: 'no-store',
    signal: options.signal,
  })
  if (!response.ok) return null
  const payload = await response.json().catch(() => null)
  if (!payload || typeof payload !== 'object') return null
  return payload as BrowserHistoryResponse
}

/** 清空指定 AI 浏览器会话的持久化状态与操作轨迹。 */
export async function clearBrowserHistory(browserSessionId: string): Promise<boolean> {
  if (typeof fetch !== 'function') return false
  const params = new URLSearchParams({ browserSessionId })
  const base = getDirectBackendBaseUrl()
  const response = await fetch(`${base}/api/browser/history?${params.toString()}`, {
    method: 'DELETE',
    cache: 'no-store',
  })
  return response.ok
}
