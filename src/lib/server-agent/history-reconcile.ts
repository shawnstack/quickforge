import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { logger } from '@/lib/logger'
import type { GoalIterationMarkerSnapshot } from '../server-agent-types'
import { fetchSessionMessagesPage, type SessionMessagesPage } from './messages-channel'
import type { ServerAgentCore } from './core'

const MESSAGE_RECONCILE_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000]
const HISTORY_HYDRATE_RETRY_DELAYS_MS = [0, 1_000, 3_000, 8_000, 20_000]

async function fetchMessagesFromServer(core: ServerAgentCore, after: number): Promise<SessionMessagesPage | null> {
  return fetchSessionMessagesPage(core.baseUrl, core.sessionId, after)
}

/**
 * 全量重拉会话消息（回滚/清理场景）。失败（异常或非 2xx 页）显式返回
 * null 与“服务端确实为空”（[]）区分：前者交给调用方重试，后者是合法
 * 终态。restore/create 走的模块级 fetchAllSessionMessages 保持静默
 * 降级语义，不受影响。
 */
async function fetchAllMessagesFromServer(core: ServerAgentCore) {
  const all: AgentMessage[] = []
  let logVersion: number | undefined
  for (let guard = 0; guard < 128; guard += 1) {
    let page: SessionMessagesPage | null
    try {
      page = await fetchMessagesFromServer(core, all.length)
    } catch {
      return null
    }
    if (!page || core.disposed || (logVersion !== undefined && page.logVersion !== logVersion)) return null
    logVersion = page.logVersion
    all.push(...page.messages)
    if (!page.hasMore) return page.count === all.length ? { messages: all, logVersion } : null
    if (page.messages.length === 0) return null
  }
  return null
}

/**
 * 把尾部窗口补齐为全量消息。
 *
 * 只读视图（`loadView`）只带回尾部窗口以便首屏快速上屏，但界面必须能滚到
 * 更早的历史。增量对账按「服务端索引」工作，它只会往后拉新消息、不会补前缀，
 * 所以这里显式做一次全量替换，并把窗口偏移归零。
 *
 * `beforeReplace` 在**真正替换的前一刻**同步调用：调用方用它捕获滚动锚点。
 * 不能在发起请求时就捕获——补齐要走一次网络往返，用户可能在这期间滚动，
 * 用过期锚点会把视口恢复到他早已离开的位置。
 *
 * 新补齐或替换操作会推进 historyRevision，旧响应不得覆盖新窗口。普通 SSE
 * 更新则保留本地重叠段与新增尾部，仍可利用这次响应补齐前缀。
 */
export async function hydrateFullHistory(core: ServerAgentCore, beforeReplace?: () => (() => void) | void): Promise<boolean> {
  if (core.disposed) return false
  if (core.messageBaseSeq <= 0) return true
  const revision = ++core.historyRevision
  const original = core.state.messages
  const startVersion = core.messageLogVersion
  const startEnd = core.localMessageEndSeq()
  const result = await fetchAllMessagesFromServer(core)
  if (core.disposed) return false
  if (core.messageBaseSeq <= 0) return true
  if (!result || revision !== core.historyRevision) return false
  const { messages: all, logVersion } = result
  if (logVersion !== undefined && logVersion < startVersion) return false
  if (all.length < startEnd || core.localMessageEndSeq() < startEnd) return false
  if (original !== core.state.messages || startVersion !== core.messageLogVersion) {
    if (logVersion === undefined || logVersion <= core.messageLogVersion) all.length = core.messageBaseSeq
    for (const [index, message] of core.state.messages.entries()) {
      all[core.messageBaseSeq + index] = message
    }
  }
  const cancelAnchor = beforeReplace?.()
  core.applyLog({ kind: 'snapshot', baseSeq: 0, messages: all })
  if (logVersion !== undefined && logVersion > core.messageLogVersion) core.messageLogVersion = logVersion
  core.stateVersion++
  core.notifyMessageMetadataChanged()
  if (typeof cancelAnchor === 'function') {
    const defer = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0)
    defer(() => cancelAnchor())
  }
  return true
}

/**
 * 收敛循环：反复尝试补齐，直到 `baseSeq === 0` 或退避表耗尽。
 *
 * 供首帧、页面重新可见和网络恢复触发；触顶可直接单次 hydrateFullHistory。
 */
export async function ensureFullHistory(core: ServerAgentCore, beforeReplace?: () => (() => void) | void): Promise<boolean> {
  for (const delay of HISTORY_HYDRATE_RETRY_DELAYS_MS) {
    if (core.disposed) return false
    if (core.messageBaseSeq <= 0) return true
    if (delay > 0) {
      await sleepBeforeHistoryHydrate(core, delay)
      if (core.disposed) return false
      if (core.messageBaseSeq <= 0) return true
    }
    if (await hydrateFullHistory(core, beforeReplace)) return true
  }
  return core.messageBaseSeq <= 0
}

/** 可中断的等待：dispose 时立即放行，避免定时器把实例吊在内存里。 */
function sleepBeforeHistoryHydrate(core: ServerAgentCore, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      core.historyHydrateWaiter = null
      resolve()
    }, ms)
    core.historyHydrateWaiter = { timer, resolve }
  })
}

/**
 * 拉尾恢复失败的退避重试：`attempt` 从 0 起，第 attempt 次失败后延迟
 * `MESSAGE_RECONCILE_RETRY_DELAYS_MS[attempt]` 再整体重跑 reconcile。
 * 重跑会重新快照 stateVersion（期间有更新的 SSE 事件补齐消息即自然放弃）、
 * 重新读本地 messages（count 已追平则空转返回），成功路径无需感知本方法。
 */
function scheduleMessageReconcileRetry(
  core: ServerAgentCore,
  summary: { count?: number },
  markers?: GoalIterationMarkerSnapshot[],
  forceMessages = false,
  attempt = 0,
  preserveContextUsage = false,
) {
  if (core.disposed) return
  if (attempt >= MESSAGE_RECONCILE_RETRY_DELAYS_MS.length) {
    logger.warn('Message tail reconcile retries exhausted', {
      sessionId: core.sessionId,
      summaryCount: summary.count,
      localCount: core.state.messages.length,
    })
    return
  }
  const delay = MESSAGE_RECONCILE_RETRY_DELAYS_MS[attempt]
  if (core.messageReconcileRetryTimer !== null) return
  core.messageReconcileRetryTimer = setTimeout(() => {
    core.messageReconcileRetryTimer = null
    if (core.disposed) return
    void reconcileMessagesFromSummary(core, summary, markers, forceMessages, attempt + 1, preserveContextUsage)
  }, delay)
}

/**
 * Reconcile local messages against a `messagesSummary` (count) received in a
 * state frame for a split session. Snapshot-based staleness guard: any state
 * write that happens while the fetch is in flight (a concurrent SSE event
 * that already advanced this.stateVersion) discards the result — the newer
 * event is authoritative.
 *
 * 消息实际合入（stateVersion 前进）即在 finish() 广播
 * message_metadata_updated：state 帧驱动的拉尾在 reconcile 之前已同步发出
 * agent_end（当时消息尚未补齐），没有任何后续转发事件兜底，不广播会让
 * 已合入的最终回答停留在内存里不渲染（“最终答案刷新才显示”）。
 * 拉尾跨页（服务端单页 500 条上限）时以整体重跑续拉下一页，每页重置
 * 重试预算；全量重拉（回滚/清理场景）的失败同样进退避重试。
 */
export async function reconcileMessagesFromSummary(core: ServerAgentCore, summary: { count?: number }, markers?: GoalIterationMarkerSnapshot[], forceMessages = false, retryAttempt = 0, preserveContextUsage = false): Promise<void> {
  const versionBefore = core.stateVersion
  const localCount = core.state.messages.length
  const windowOffset = core.messageBaseSeq
  const localEnd = windowOffset + localCount
  const isCurrent = () => versionBefore === core.stateVersion
    && (!markers || markers === core.latestGoalIterationMarkers)
  const finish = () => {
    const versionAfterMessages = core.stateVersion
    core.replayGoalIterationMarkers()
    if (versionAfterMessages !== versionBefore && core.stateVersion === versionAfterMessages) {
      core.notifyMessageMetadataChanged()
    }
  }
  if (!forceMessages && markers && summary.count === localEnd) {
    finish()
    return
  }

  const refetch = async () => {
    const all = await fetchAllMessagesFromServer(core)
    if (!isCurrent()) return
    if (!all || (all.logVersion !== undefined && all.logVersion < core.messageLogVersion)) {
      scheduleMessageReconcileRetry(core, summary, markers, forceMessages, retryAttempt, preserveContextUsage)
      return
    }
    core.applyLog({ kind: 'replace', baseSeq: 0, ...all })
    if (!preserveContextUsage) core.state.contextUsage = null
    core.stateVersion++
    finish()
  }
  if (typeof summary.count === 'number' && summary.count < localEnd) return refetch()

  const summaryCount = typeof summary.count === 'number' ? summary.count : undefined
  const after = forceMessages && summaryCount === localEnd
    ? Math.max(windowOffset, localEnd - 1)
    : localEnd
  let page: SessionMessagesPage | null
  try {
    page = await fetchMessagesFromServer(core, after)
  } catch (error) {
    logger.warn('Message tail reconcile fetch failed', {
      sessionId: core.sessionId,
      attempt: retryAttempt,
      error: error instanceof Error ? error.message : String(error),
    })
    scheduleMessageReconcileRetry(core, summary, markers, forceMessages, retryAttempt, preserveContextUsage)
    return
  }
  if (!isCurrent()) return
  if (!page) {
    scheduleMessageReconcileRetry(core, summary, markers, forceMessages, retryAttempt, preserveContextUsage)
    return
  }
  if (core.messageReconcileRetryTimer !== null) {
    clearTimeout(core.messageReconcileRetryTimer)
    core.messageReconcileRetryTimer = null
  }
  if (page.logVersion !== undefined && page.logVersion < core.messageLogVersion) return
  if (page.count < after) return refetch()
  if (page.messages.length > 0) {
    const applied = core.applyLog({ kind: 'append', after, messages: page.messages, logVersion: page.logVersion })
    if (applied.outcome === 'applied') {
      if (!preserveContextUsage) core.state.contextUsage = null
      core.stateVersion++
    }
  }
  if (page.hasMore && page.messages.length > 0) {
    return reconcileMessagesFromSummary(core, summary, markers, forceMessages, 0, preserveContextUsage)
  }
  finish()
}
