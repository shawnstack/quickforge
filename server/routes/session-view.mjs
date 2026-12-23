import { sendJson, decodeSegment } from '../utils/response.mjs'
import { getSessionState } from '../agent-manager.mjs'
import { agentSessions } from '../agent-session-store.mjs'
import { readSessionStateTail, readSessionMessageAt, readSessionStateRecord, sessionMessagesTailDigest } from '../session-state-service.mjs'
import { createSessionStateRepository } from '../sqlite/session-state-repository.mjs'
import { findSessionAttachment } from '../message-attachment-lookup.mjs'
import { projectStateForClient, sessionAttachmentUrlFor } from '../client-attachments.mjs'
import { sendMessageAttachment } from './message-attachments.mjs'
import { sessionExportPage } from './session-export.mjs'
import { normalizeAccessMode, yoloModeFromAccessMode } from '../agent-access-mode.mjs'
import { logger } from '../utils/logger.mjs'

const DEFAULT_VIEW_TAIL_MESSAGES = 200

/**
 * 只读会话视图通道（`GET /api/sessions/:sessionId/view`）。
 *
 * 存在理由：`GET /api/agents/:id/state`、`/messages`、`POST /restore` 三条
 * 现有读路径在会话不在内存时都会 fallback 到 `restoreAgent`，而 `restoreAgent`
 * 走 `createAgent` 全套——重建 system prompt、扫描 skills、构建工具集、解析
 * 模型、连接 MCP。**只想显示一段历史消息，却要重建一个 Agent 运行时。**
 *
 * 本端点只做存储读取：内存命中原样返回，未命中直接读持久化状态，绝不调用
 * `restoreAgent`。响应形状与 `getSessionState` 对齐，让前端可以复用同一套
 * 解析与渲染逻辑，把「运行时 attach」留到后台单独完成。
 *
 * 边界（刻意不做的事）：
 * - 不返回 `tools`：存储里没有工具定义，而工具卡的图标/label/摘要来自静态
 *   渲染器注册表（按 `toolCall.name` 查），不依赖 `state.tools`；缺失的只是
 *   MCP 卡片的应用期动态注册，运行时 attach 后由现有面板 effect 补齐。
 * - 不返回 `pendingToolApproval` / `pendingAsk`：
 *   这些是进程内状态，历史会话本就没有；一旦 attach 由 `GET /state` 提供。
 * - 不改任何现有端点：`/state`、`/messages`、`/restore` 行为完全不变。
 */

/**
 * 把持久化状态归一为与 `getSessionState` 同形的只读视图。
 * 只补齐渲染必需的字段，其余保持 `undefined` 而不是编造默认值。
 *
 * 注意 `readSessionStateValue` 返回的是 body_json（不含 `sessionId`——
 * `sessionId` 在记录主键上），所以这里显式回填。
 *
 * `messages` 是图窗口而不是全量：`totalMessageCount` 存在时同时下发
 * `messagesSummary`（与 split 会话的线上帧契约一致），前端据此知道后面还有多少，
 * 需要时再走 `/messages` 增量补齐。
 */
function readonlySessionView(sessionId, state, messages, totalMessageCount, options = {}) {
  const accessMode = normalizeAccessMode(state.accessMode, state.yoloMode ? 'full-access' : undefined)
  const logVersion = Number.isInteger(options.logVersion) ? options.logVersion : 0
  const messagesAfter = Number.isInteger(options.messagesAfter)
    ? options.messagesAfter
    : Math.max(0, (Number.isInteger(totalMessageCount) ? totalMessageCount : messages.length) - messages.length)
  return {
    sessionId,
    scope: state.scope,
    projectId: state.projectId ?? null,
    worktree: state.worktree ?? null,
    source: state.source || null,
    accessMode,
    yoloMode: yoloModeFromAccessMode(accessMode),
    systemPrompt: '',
    model: state.model ?? null,
    modelRef: state.modelRef || null,
    thinkingLevel: state.thinkingLevel ?? 'off',
    title: state.title ?? 'New chat',
    titleSource: state.titleSource ?? null,
    createdAt: state.createdAt ?? null,
    lastModified: state.lastModified ?? null,
    stateVersion: typeof state.stateVersion === 'number' ? state.stateVersion : 0,
    logVersion,
    status: state.taskStatus ?? null,
    startedAt: state.taskStartedAt ?? null,
    finishedAt: state.taskFinishedAt ?? null,
    tools: [],
    messages,
    messagesAfter,
    messagesSummary: typeof totalMessageCount === 'number' ? { count: totalMessageCount, logVersion } : undefined,
    pendingToolCalls: [],
    backgroundCommands: [],
    contextCompaction: state.contextCompaction ?? null,
    contextUsage: null,
    isStreaming: false,
    errorMessage: state.errorMessage ?? null,
    goal: state.goal ?? null,
    readonly: true,
  }
}

/** A freshly attached runtime starts idle with no timestamps. Only project matching persisted terminal metadata. */
function restoredTerminal(active) {
  if (active.status !== 'idle' || active.isStreaming || active.startedAt || active.finishedAt || active.errorMessage) return null
  const session = agentSessions.get(active.sessionId)
  if (session?.persistedStorageRevision == null || session.persistedMessageCount !== active.messages?.length
    || session.persistedTailDigest !== sessionMessagesTailDigest(active.messages)) return null
  const record = readSessionStateRecord(active.sessionId)
  if (record?.revision !== session.persistedStorageRevision) return null
  const userSeq = active.messages.findLastIndex(realUser)
  if (userSeq < 0) return null
  const persistedDigest = record.state.messageStorage === 'split'
    ? createSessionStateRepository().readMessageDigestAt({ ...record, seq: userSeq })
    : sessionMessagesTailDigest(record.state.messages?.slice(userSeq, userSeq + 1))
  if (persistedDigest !== sessionMessagesTailDigest([active.messages[userSeq]])) return { turnUnverified: true }
  const { taskStatus, taskStartedAt, taskFinishedAt } = record.state
  if (taskStatus && !['idle', 'completed', 'error', 'failed', 'cancelled', 'canceled', 'aborted'].includes(taskStatus)) return null
  return { status: taskStatus ?? active.status, startedAt: taskStartedAt ?? null, finishedAt: taskFinishedAt ?? null,
    errorMessage: record.state.errorMessage ?? null }
}

const observedTerminals = new Map()

function realUser(message) {
  return (message?.role === 'user' || message?.role === 'user-with-attachments') && !message.details?.quickforgeBackgroundCommand
}

function sessionErrorType(value) {
  if (!value) return null
  const limited = [value, value.status, value.statusCode, value.code, value.message].some((part) =>
    part === 429 || (typeof part === 'string' && /\b429\b|rate[_ -]?limit|too many requests|请求过于频繁|限流/i.test(part)))
  return limited ? 'rate_limited' : 'generation_error'
}

/** Remember only terminal metadata and boundary digests, never message bodies or raw errors. */
function sendView(res, view) {
  const { sessionId, messages, messagesAfter = 0 } = view
  const start = messages.findLastIndex(realUser)
  if (view.errorMessage) view.errorMessage = sessionErrorType(view.errorMessage)
  if (view.turnUnverified) observedTerminals.delete(sessionId)
  else if (start >= 0) {
    const prior = observedTerminals.get(sessionId)
    const userSeq = start + messagesAfter
    const userDigest = sessionMessagesTailDigest([messages[start]])
    const end = prior?.endSeq - messagesAfter
    const sameBoundary = prior && prior.projectId === view.projectId && prior.createdAt === view.createdAt
      && prior.userSeq === userSeq && prior.userDigest === userDigest && messages[end]
      && prior.endDigest === sessionMessagesTailDigest([messages[end]])
    if (sameBoundary && messages[end + 1]?.role === 'user' && messages[end + 1].details?.quickforgeBackgroundCommand) {
      const { endSeq, status, finishedAt, errorType } = prior
      const position = messages[end].role === 'assistant' ? { assistantSeq: endSeq } : { endSeq }
      view.beforeNotice = { userSeq, ...position, status, finishedAt, errorType }
    } else {
      observedTerminals.delete(sessionId)
      const last = messages.at(-1)
      const cancelled = ['cancelled', 'canceled', 'aborted'].includes(view.status)
      const failed = ['error', 'failed'].includes(view.status) || !!view.errorMessage
      const terminal = failed || cancelled || (last?.role === 'assistant' && ['idle', 'completed'].includes(view.status))
      if (terminal && !view.isStreaming && view.status !== 'running' && !view.pendingToolCalls?.length
        && ['assistant', 'toolResult'].includes(last?.role)) {
        if (failed && !cancelled && !view.errorMessage && sameBoundary && end === messages.length - 1
          && prior.startedAt === view.startedAt && prior.finishedAt === view.finishedAt) {
          view.errorMessage = prior.errorType
        }
        observedTerminals.set(sessionId, {
          projectId: view.projectId, createdAt: view.createdAt, userSeq, userDigest,
          endSeq: messagesAfter + messages.length - 1, endDigest: sessionMessagesTailDigest(messages),
          status: failed && !cancelled ? 'error' : view.status, startedAt: view.startedAt, finishedAt: view.finishedAt,
          errorType: cancelled ? null : view.errorMessage ?? null,
        })
        if (observedTerminals.size > 512) observedTerminals.delete(observedTerminals.keys().next().value)
      }
    }
  }
  sendJson(res, 200, projectStateForClient(view, sessionAttachmentUrlFor(sessionId)))
}

export async function handleSessionViewApi(req, res, url) {
  if (req.method !== 'GET') {
    const error = new Error('Method not allowed')
    error.statusCode = 405
    throw error
  }

  const parts = url.pathname.split('/').filter(Boolean)
  const sessionId = decodeSegment(parts[2])
  const action = parts[3]

  if (!sessionId) {
    const error = new Error('Missing session ID')
    error.statusCode = 400
    throw error
  }

  if (action === 'export' && parts.length === 4) {
    const page = sessionExportPage(sessionId, Number(url.searchParams.get('from')), {
      session: agentSessions.get(sessionId),
      readRecord: readSessionStateRecord,
      readPage: options => createSessionStateRepository().readMessagesPage(options),
    })
    sendJson(res, 200, page)
    return
  }

  if (action === 'messages') {
    const seq = Number(parts[4])
    if (parts[5] !== 'tool-result' || !Number.isInteger(seq) || seq < 0) {
      const error = new Error('Not found')
      error.statusCode = 404
      throw error
    }
    const shell = agentSessions.get(sessionId)
    const authoritative = shell?.agent?.state?.messages
    let message = Array.isArray(authoritative) && seq < authoritative.length
      ? authoritative[seq]
      : readSessionMessageAt(sessionId, seq)?.message
    if (!message || message.role !== 'toolResult' || !Array.isArray(message.content)) {
      const error = new Error('Not a tool result')
      error.statusCode = 404
      throw error
    }
    const text = message.content
      .filter((block) => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
    sendJson(res, 200, { seq, text })
    return
  }

  if (action === 'attachments') {
    if (req.method !== 'GET') {
      const error = new Error('Method not allowed')
      error.statusCode = 405
      throw error
    }
    const attachmentId = decodeSegment(parts[4])
    if (!attachmentId) {
      const error = new Error('Missing attachment ID')
      error.statusCode = 400
      throw error
    }
    const attachment = await findSessionAttachment(sessionId, attachmentId)
    if (!attachment) {
      const error = new Error('Attachment not found')
      error.statusCode = 404
      throw error
    }
    sendMessageAttachment(req, res, attachment)
    return
  }

  if (action !== 'view') {
    const error = new Error('Not found')
    error.statusCode = 404
    throw error
  }

  const sendActiveView = (active) => {
    const totalMessages = Array.isArray(active.messages) ? active.messages.length : 0
    const tailParam = Number(new URLSearchParams(url.search).get('tail'))
    const tailCount = Number.isInteger(tailParam) && tailParam >= 1 ? tailParam : DEFAULT_VIEW_TAIL_MESSAGES
    const windowed = totalMessages > tailCount
    const messagesAfter = windowed ? totalMessages - tailCount : 0
    const logVersion = Number.isInteger(active.logVersion) ? active.logVersion : 0
    const view = {
      ...active,
      ...restoredTerminal(active),
      messages: windowed ? active.messages.slice(messagesAfter) : active.messages,
      messagesAfter,
      logVersion,
      ...(windowed ? { messagesSummary: { count: totalMessages, logVersion } } : {}),
      readonly: true,
    }
    sendView(res, view)
  }
  const active = getSessionState(sessionId)
  if (active) return sendActiveView(active)

  const startedAt = performance.now()
  const tailParam = Number(new URLSearchParams(url.search).get('tail'))
  const tailMessages = Number.isInteger(tailParam) && tailParam >= 1 ? tailParam : DEFAULT_VIEW_TAIL_MESSAGES
  let stored
  try {
    for (let attempt = 0; ; attempt++) {
      const before = readSessionStateRecord(sessionId)
      stored = await readSessionStateTail(sessionId, tailMessages)
      const resumed = getSessionState(sessionId)
      if (resumed) return sendActiveView(resumed)
      const after = readSessionStateRecord(sessionId)
      if (before?.revision === after?.revision && before?.stateDigest === after?.stateDigest
        && before?.createdAt === after?.createdAt && before?.projectId === after?.projectId) break
      if (attempt >= 2) throw new Error('Session changed during read')
    }
  } catch (error) {
    logger.error(`Failed to read session view ${sessionId}:`, error)
    const wrapped = new Error('Failed to read session view')
    wrapped.statusCode = 500
    wrapped.errorCode = 'SESSION_VIEW_FAILED'
    throw wrapped
  }

  if (!stored) {
    const error = new Error('Session not found')
    error.statusCode = 404
    throw error
  }

  const view = readonlySessionView(sessionId, stored.state, stored.messages, stored.total, {
    logVersion: Number.isInteger(stored.state?.logVersion) ? stored.state.logVersion : 0,
  })
  logger.debug(`Read session view ${sessionId} from storage`, {
    sessionId,
    messageCount: view.messages.length,
    totalMessageCount: stored.total,
    durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
  })
  sendView(res, view)
}
