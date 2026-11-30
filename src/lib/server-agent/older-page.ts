import { logger } from '@/lib/logger'
import type { ServerAgentCore } from './core'
import { fetchSessionMessagesRange } from './messages-channel'

/**
 * 一页更早历史的条数。
 *
 * 与只读视图的尾部窗口（`DEFAULT_VIEW_TAIL_MESSAGES = 200`）同量级：首屏给
 * 200 条，之后每翻到一次数据头部再取 200 条。比渲染窗口（`WINDOW_PAGE_TURNS`
 * 3 轮）大，所以绝大多数上翻都只挪渲染窗口、不发请求。
 */
export const OLDER_PAGE_MESSAGES = 200

export type LoadOlderPageResult = {
  /** 这一页真的合进了本地窗口。 */
  applied: boolean
  /** 头部之外是否还有更早的历史（`false` 之后不再发请求）。 */
  hasMore: boolean
}

export type LoadOlderPageOptions = {
  /**
   * 页已到手、真正插入头部**之前**同步调用一次。
   *
   * 调用方（surface）在这里捕获阅读锚点：请求是一次网络往返，期间用户可能继续
   * 滚动，用发起请求时的锚点会把视口恢复到用户早就离开的位置。
   */
  beforeApply?: () => (() => void) | void
}

/**
 * 加载更早的一页历史（按需分页，取代早期的「首帧后后台补齐全量」）。
 *
 * 产品决策：打开会话只带尾部窗口，读者翻到顶部才取一页——不翻就不取。全量补齐
 * （`ensureFullHistory`）在大会话上是 10MB 级请求，并且把数据层撑成全量，
 * 渲染窗口再小也白搭。
 *
 * 三条数据保证（都有测试钉着）：
 * - **晚到的旧页不得盖新状态**：请求发出后头部坐标若被回滚/重载改写，这一页
 *   对接不上，整段作废；
 * - **重复触发不重复请求**：在飞期间再调返回同一个 Promise；
 * - **取页失败不等于「没有更早的了」**：失败时头部入口保持开放，可重试。
 */
export function loadOlderMessages(core: ServerAgentCore, options: LoadOlderPageOptions = {}): Promise<LoadOlderPageResult> {
  if (core.disposed) return Promise.resolve({ applied: false, hasMore: false })
  // 服务端已经说过「没有更早的了」：不再问（头部不在 0 也一样）。
  if (core.olderExhausted) return Promise.resolve({ applied: false, hasMore: false })
  // 在飞：同一个 Promise 返回给所有调用方（去重靠对象身份，不靠时间窗）。
  if (core.olderPagePromise) return core.olderPagePromise

  const baseSeq = core.messageBaseSeq
  if (baseSeq <= 0) {
    core.olderExhausted = true
    return Promise.resolve({ applied: false, hasMore: false })
  }

  const from = Math.max(0, baseSeq - OLDER_PAGE_MESSAGES)
  const request = (async (): Promise<LoadOlderPageResult> => {
    let page
    try {
      page = await fetchSessionMessagesRange(core.baseUrl, core.sessionId, from, baseSeq - from)
    } catch (error) {
      logger.debug('Load older page failed:', error)
      return { applied: false, hasMore: true }
    }
    if (core.disposed) return { applied: false, hasMore: false }
    // 失败（网络 / 非 2xx）：入口保持开放，交给下一次翻页重试。
    if (!page) return { applied: false, hasMore: true }
    // 请求在飞期间头部被改写（回滚、重载、另一个窗口）：这页的坐标已经失效。
    if (core.messageBaseSeq !== baseSeq) {
      return { applied: false, hasMore: core.messageBaseSeq > 0 && !core.olderExhausted }
    }

    const older = page.messages.slice(0, baseSeq - from)
    if (older.length === 0) {
      // 服务端在这里没有更早的消息了：把入口关死，别再问。
      core.olderExhausted = true
      return { applied: false, hasMore: false }
    }

    const cancelAnchor = options.beforeApply?.()
    // 头部插入 = 窗口起点前移。走 `applyLog` 保证数组与 baseSeq 成对更新；
    // 已有的尾部消息按原顺序保留在后面（谁都没被吞）。
    core.applyLog({
      kind: 'snapshot',
      baseSeq: baseSeq - older.length,
      messages: [...older, ...core.state.messages],
    })
    core.stateVersion++
    core.notifyMessageMetadataChanged()
    releaseAnchorLater(cancelAnchor)
    const nextBase = core.messageBaseSeq
    return { applied: true, hasMore: nextBase > 0 && !core.olderExhausted }
  })()

  core.olderPagePromise = request
  const clear = () => {
    if (core.olderPagePromise === request) core.olderPagePromise = null
  }
  void request.then(clear, clear)
  return request
}

/**
 * 释放没被任何提交消费的阅读锚点。
 *
 * 插入的那次提交会消费它；若组件在提交前卸载（切会话、关面板），锚点会一直挂在
 * surface 上，等某个不相干的提交来应用，把视图跳走。放在下一帧释放，给提交留出
 * 机会。非 DOM 环境（测试 / ACP）没有 `requestAnimationFrame`。
 */
function releaseAnchorLater(cancel: (() => void) | void) {
  if (typeof cancel !== 'function') return
  const defer = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame.bind(window)
    : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0)
  defer(() => cancel())
}
