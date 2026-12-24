import { fetchJsonWithTimeout } from '../server-agent-http'
import type {
  ServerRollbackResult,
  ServerTurnRollbackPreview,
  ServerTurnRollbackResult,
} from '../server-agent-types'
import type { ServerAgentCore } from './core'
import { serverErrorMessage, type ServerErrorPayload } from './errors'

function isTurnRollbackPreview(value: unknown): value is ServerTurnRollbackPreview {
  if (!value || typeof value !== 'object') return false
  const preview = value as ServerTurnRollbackPreview
  return typeof preview.revision === 'string'
    && Array.isArray(preview.turnIds) && preview.turnIds.every((turnId) => typeof turnId === 'string')
    && Array.isArray(preview.files) && preview.files.every((file) => file
      && typeof file.path === 'string'
      && typeof file.safe === 'boolean'
      && (file.reason === null || typeof file.reason === 'string')
      && (file.action === 'restore' || file.action === 'delete'))
}

function isTurnRollbackResult(value: unknown): value is ServerTurnRollbackResult {
  if (!value || typeof value !== 'object') return false
  const result = value as ServerTurnRollbackResult
  return (result.status === 'completed' || result.status === 'partial')
    && Array.isArray(result.rolledBack) && result.rolledBack.every((file) => file
      && typeof file.path === 'string'
      && (file.action === 'restore' || file.action === 'delete'))
    && Array.isArray(result.conflicts) && result.conflicts.every((file) => file
      && typeof file.path === 'string'
      && (file.reason === null || typeof file.reason === 'string'))
}

/** 轮级回滚 API 错误：附 HTTP status（WorkspaceApiError 风格），供 UI 区分 409 等语义。 */
function turnRollbackApiError(status: number, message: string): Error & { status: number } {
  const error = new Error(message) as Error & { status: number }
  error.status = status
  return error
}

export type AgentHttpTarget = {
  baseUrl: string
  sessionId: string
  writeHeaders: () => Record<string, string>
}

/** 每轮产物卡「撤销本轮」预检：只读安全检查；执行必须使用预检返回的 revision。 */
export async function fetchTurnRollbackPreview(target: AgentHttpTarget, turnIds: string[], signal?: AbortSignal): Promise<ServerTurnRollbackPreview> {
  if (turnIds.length === 0) return Promise.reject(new Error('Turn rollback requires at least one turn id'))
  const url = `${target.baseUrl}/api/agents/${encodeURIComponent(target.sessionId)}/rollback-turn/preview?turnIds=${encodeURIComponent(turnIds.join(','))}`
  const { response, body } = await fetchJsonWithTimeout<ServerTurnRollbackPreview & ServerErrorPayload>(url, 30_000, { signal })
  if (!response.ok || !isTurnRollbackPreview(body)) {
    throw turnRollbackApiError(response.status, serverErrorMessage(body ?? null, `Failed to preview turn rollback: HTTP ${response.status}`))
  }
  return body
}

/**
 * 轮级撤销执行：200 = completed/partial；409 = revision 过期（预览已失效）；
 * 500 = 失败。网络/超时异常无法确认服务端是否已写入，同样按错误抛出（带 status）。
 */
export async function executeTurnRollback(target: AgentHttpTarget, turnIds: string[], revision: string, signal?: AbortSignal): Promise<ServerTurnRollbackResult> {
  if (turnIds.length === 0) return Promise.reject(new Error('Turn rollback requires at least one turn id'))
  const url = `${target.baseUrl}/api/agents/${encodeURIComponent(target.sessionId)}/rollback-turn`
  const { response, body } = await fetchJsonWithTimeout<ServerTurnRollbackResult & ServerErrorPayload>(url, 60_000, {
    method: 'POST',
    headers: { ...target.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ turnIds, revision }),
    signal,
  })
  if (response.ok && isTurnRollbackResult(body)) return body
  throw turnRollbackApiError(response.status, serverErrorMessage(body ?? null, `Turn rollback result unconfirmed: HTTP ${response.status}`))
}

/** 回滚按绝对下标请求；HTTP 与 SSE 都可能返回截断后的尾部窗口。 */
export async function rollbackSession(core: ServerAgentCore, messageIndex: number): Promise<ServerRollbackResult> {
  if (!core.canWrite()) throw new Error('Another window is writing to this session')
  const absoluteIndex = core.messageBaseSeq + messageIndex
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/rollback`
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...core.writeHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ messageIndex: absoluteIndex }),
  })
  const payload = await res.json().catch(() => null) as (ServerRollbackResult & ServerErrorPayload) | null
  if (!res.ok) throw new Error(serverErrorMessage(payload, `Failed to roll back: HTTP ${res.status}`))
  acceptRolledBackHistory(core, payload?.session)
  return payload as ServerRollbackResult
}

function acceptRolledBackHistory(core: ServerAgentCore, session?: ServerRollbackResult['session']): void {
  if (core.disposed || !Array.isArray(session?.messages)) return
  const { messages, messagesAfter: baseSeq = 0, logVersion, stateVersion } = session
  if (logVersion !== undefined && logVersion < core.messageLogVersion) return
  if (stateVersion !== undefined && stateVersion < core.lastServerStateVersion) return
  if (stateVersion !== undefined) core.lastServerStateVersion = stateVersion
  core.applyLog({ kind: 'replace', baseSeq, messages, logVersion })
  core.acceptFullGoalIterationMarkerSnapshot(messages, baseSeq)
  core.state.contextUsage = session.contextUsage ?? null
  if (session.contextCompaction !== undefined) core.state.contextCompaction = session.contextCompaction
  core.state.streamingMessage = undefined
  core.stateVersion++
  core.notifyMessageMetadataChanged()
}

/**
 * 本地乐观截断尾部（重试的「先剪再续」半步）。
 *
 * 只截**窗口内的尾部**，`baseSeq` 语义不变，所以可以走 `applyLog` 的
 * snapshot 而对齐坐标；这里刻意不广播：这次操作的权威结果由紧随其后的
 * `continue()` 服务端帧给出，提前通知会让列表在流式开始前白抖一次。
 */
export function trimTrailingMessages(core: ServerAgentCore, keepCount: number): void {
  const limit = Number.isFinite(keepCount) ? Math.max(0, Math.trunc(keepCount)) : core.state.messages.length
  const count = Math.min(limit, core.state.messages.length)
  if (count === core.state.messages.length) return
  core.applyLog({
    kind: 'replace',
    baseSeq: core.messageBaseSeq,
    messages: core.state.messages.slice(0, count),
  })
}
