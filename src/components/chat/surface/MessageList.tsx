/* eslint-disable react-refresh/only-export-components -- exports the MessageList component plus the pure toolResult collection helper covered by tests. */
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { AgentMessage, AgentTool, AssistantMessage as AssistantMessageType, ToolResultMessage } from './ChatTypes'
import { AssistantMessage } from './AssistantMessage'
import { UserMessage } from './UserMessage'
import { isRenderableMessage } from './content-parts'
import { createRenderKeyIndex } from './render-key-index'
import { CompactionMessage } from './CompactionMessage'
import { isCompactionMessage } from './compaction-message'
import { BotHeartbeatMessage } from './BotHeartbeatMessage'
import { isBotHeartbeatMessage } from './bot-heartbeat-message'
import { isBackgroundCommandMessage } from '../conversation-message-visibility'
import { ContextCompactionStatusRow } from './ContextCompactionStatusRow'
import { AssistantWaitingBubble } from './AssistantWaitingBubble'
import { t } from '@/lib/i18n'
import type { ServerAgentCompactionNotice } from '@/lib/server-agent'

/**
 * Renders the chat message rows for one session.
 *
 * Build rules:
 * - `artifact` messages are skipped (session persistence only, no UI).
 * - `toolResult` message bodies are not rendered standalone; they are
 *   collected into a `toolCallId → result` map and inlined into the assistant
 *   message that issued the tool call.
 * - `user` / `user-with-attachments` render as `UserMessage`.
 * - `assistant` renders as `AssistantMessage`. Pending tool calls stay
 *   rendered in the list — before, during and after `message_end` — so a
 *   long-running tool row (spinner) keeps its DOM node across the streaming
 *   transition.
 * - the streaming assistant partial (when the caller provides one) renders as
 *   the list's last row, keyed by the same `messageRenderIdentity` the
 *   committed row will use: `message_end` swaps the row from streaming to
 *   committed **in place** (same key ⇒ React reuses the DOM subtree) instead
 *   of migrating the message between two React subtrees — the old unmount/
 *   remount dropped the thinking-block disclosure state, restarted code
 *   highlights and moved every folded process node twice. Pending tool calls
 *   stay hidden on the streaming row (the committed rows own them).
 *   Two structural rules make that hand-off a true fiber reuse:
 *   1. committed rows and the streaming tail row live in ONE keyed `rows`
 *      array — React matches keyed siblings within a single array, while a
 *      streaming row rendered as a sibling JSX slot after `items.map(...)`
 *      lands in its own reconcile scope (an implicit index-keyed child) and
 *      remounts on commit even with a matching key;
 *   2. the row element type never changes across the hand-off — the streaming
 *      gate provider lives *inside* `AssistantMessage` (a wrapper element that
 *      vanishes at `message_end` would remount the whole row just the same).
 *   The key array covers the streaming row too, so `messageRenderKeys`'s
 *   occurrence suffix keeps a same-identity duplicate (not produced by the
 *   agent loop) collision-free and identical between the two states.
 *
 * Rows are keyed by message identity (`content-parts#messageRenderKeys`), not by
 * their visible index: a sliding window must drop the leading row instead of
 * re-keying every row to a different message (which re-rendered every Markdown
 * subtree on each commit).
 */

type MessageListProps = {
  messages: AgentMessage[]
  /**
   * 本地窗口坐标：`messages[0]` 在整个**本地消息数组**里的下标。
   *
   * 动作按钮（回滚/重试/复制）按它把行换算回 `state.messages` 的下标，装饰层
   * 用的是同一套坐标。
   */
  messageIndexOffset?: number
  /**
   * 会话绝对 seq：`messages[0]` 的绝对下标（`messageOffset + messageIndexOffset`）。
   *
   * 只给阅读锚点用：加载更早一页会在**头部插入**消息，本地下标整体位移，而绝对
   * seq 不变——锚点靠它才能认出「同一条消息」。
   */
  messageSeqOffset?: number
  /**
   * 本次窗口里「刚由分页插入的老消息」条数（数组前 N 条）。
   *
   * 上翻一页时新行是挂在视口**上方**的：位置由阅读锚点补偿，观感却仍然是
   * 「凭空多出一截」。这些行挂载时做一次不透明度淡入（`.qf-message-row-fresh`），
   * 把插入变成「浮现」。计数只由窗口起点前移量决定，见 `ChatSurface.publishWindow`。
   */
  freshRowCount?: number
  tools?: AgentTool[]
  pendingToolCalls?: ReadonlySet<string>
  /**
   * Streaming assistant partial, rendered as the list's last row. `undefined`
   * (or a non-assistant body) renders nothing extra: the caller decides when
   * the surface is at the tail and streaming, this component only renders.
   */
  streamingAssistant?: AssistantMessageType
  onCostClick?: () => void
  /** Show the persist-degraded warning as the list's first child. */
  persistDegraded?: boolean
  /**
   * Assistant-waiting bubble position (see `resolveAssistantWaitingRow`):
   * the row index it renders before, or `-1` when hidden.
   */
  assistantWaitingRow?: number
  /**
   * In-flight compaction phase (`state.compactionNotice`). Rendered as the list's
   * trailing child: the summarization runs inside the current turn, so the row
   * belongs after everything produced so far. Absent/null renders nothing.
   */
  compactionNotice?: ServerAgentCompactionNotice | null
}

/** Build the toolCallId → toolResult lookup used for inline rendering. */
export function collectToolResultsById(messages: AgentMessage[]): Map<string, ToolResultMessage> {
  const resultByCallId = new Map<string, ToolResultMessage>()
  for (const message of messages) {
    if (message.role === 'toolResult') {
      resultByCallId.set(message.toolCallId, message)
    }
  }
  return resultByCallId
}

/** Messages the list renders standalone (artifact/toolResult are excluded). */
type RenderableMessage = Extract<AgentMessage, { role: 'user' | 'user-with-attachments' | 'assistant' }>

export function MessageList({ messages, messageIndexOffset = 0, messageSeqOffset, freshRowCount = 0, tools, pendingToolCalls, streamingAssistant, onCostClick, persistDegraded = false, assistantWaitingRow, compactionNotice = null }: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null)
  // 绝对 seq 基：没传时（装饰/测试里的独立用法）退化成「本地下标」。
  const seqBase = messageSeqOffset ?? messageIndexOffset
  useLayoutEffect(() => {
    const elements = listRef.current?.querySelectorAll<HTMLElement>(':scope > .qf-user-message, :scope > .qf-assistant-message')
    let ordinal = 0
    messages.forEach((message, index) => {
      if (isBackgroundCommandMessage(message)) return
      if (message.role !== 'user' && message.role !== 'user-with-attachments' && message.role !== 'assistant') return
      const element = elements?.[ordinal++]
      if (!element) return
      const nextIndex = String(messageIndexOffset + index)
      if (element.dataset.messageIndex !== nextIndex) element.dataset.messageIndex = nextIndex
      const nextSeq = String(seqBase + index)
      if (element.dataset.messageSeq !== nextSeq) element.dataset.messageSeq = nextSeq
      // 分页上翻的新行淡入（见 `freshRowCount`）。写在 data 之外用 class：动画由
      // CSS 一次性播放，重复提交不会重放；行组件的 className 是常量，React 的
      // 后续提交不会把它覆盖掉。
      const fresh = index < freshRowCount
      if (element.classList.contains('qf-message-row-fresh') !== fresh) {
        element.classList.toggle('qf-message-row-fresh', fresh)
      }
    })
  }, [messages, messageIndexOffset, seqBase, freshRowCount])
  // Memoized on `messages` (R1 F1b): a fresh Map per render would defeat the
  // memoized AssistantMessage rows below on every list re-render (streaming
  // events re-render this list via MessageArea's streamingAssistant prop).
  // With R1 F1a the messages identity only changes when content changed.
  const toolResultsById = useMemo(() => collectToolResultsById(messages), [messages])

  // Keep original indices before filtering lookup-only toolResults/artifacts.
  // 记忆化：流式期间 `messages` 身份不变，但列表每帧都会重渲染（streamingAssistant
  // 是新对象）。旧实现每帧重建 items/keys/rows，成本与窗口行数线性相关，而这一帧
  // 真正变化的只有最后一行。
  const items = useMemo(() => messages.map((message, index) => ({ message, index })).filter((item): item is { message: RenderableMessage; index: number } => {
    const { message } = item
    // Skip artifact messages (session persistence only) and standalone
    // toolResult bodies (rendered inline in the paired assistant message).
    return isRenderableMessage(message)
  }), [messages])
  // Identity keys stay aligned with the original array indices (items keep
  // them). The key array covers the streaming tail row too (index
  // `messages.length`): keys are computed over one combined array, so the
  // streaming row and the committed row it becomes at `message_end` always
  // receive the same key, and `messageRenderKeys`'s occurrence suffix keeps a
  // same-identity duplicate (same-timestamp collision, not produced by the
  // agent loop) unique within the pass.
  //
  // 拆分：已提交行的 key 只随 `messages` 变化；流式行的 key 按同一条
  // occurrence 规则单独推导（见 `streamingRowKey`）。两者拼起来与对
  // `[...messages, streamingAssistant]` 整体求 key 逐字一致——这是 `message_end`
  // 原地复用 DOM 的前提，改动必须由测试锁定。
  const renderKeys = useMemo(() => createRenderKeyIndex(messages), [messages])
  const streamingRowKey = streamingAssistant ? renderKeys.appendKey(streamingAssistant) : undefined

  // Committed rows and the streaming tail row share ONE keyed array (see the
  // header comment): this is the exact sibling list React reconciles, so the
  // `message_end` hand-off matches the tail row by key and updates it in
  // place. The streaming row is appended here (not after the sibling assembly)
  // so the divider/bubble index arithmetic sees the full row list.
  // 压缩点是普通消息行；只有更早的压缩行需要「已并入后续摘要」标注。
  const lastCompactionRow = useMemo(() => {
    let last = -1
    items.forEach(({ message }, rowIndex) => {
      if (isCompactionMessage(message)) last = rowIndex
    })
    return last
  }, [items])

  const committedRows = useMemo(() => items.map(({ message, index }, rowIndex) => {
    const key = renderKeys.keys[index]
    if (isCompactionMessage(message)) {
      return <CompactionMessage key={key} message={message} mergedIntoLater={rowIndex < lastCompactionRow} />
    }
    // 心跳走普通 prompt 通道，role 也是 user：不单独分派就会渲染成用户气泡，
    // 而那些字用户从来没打过（见 server/bot-runner.mjs）。
    if (isBotHeartbeatMessage(message)) {
      return <BotHeartbeatMessage key={key} message={message} />
    }
    if (message.role === 'user' || message.role === 'user-with-attachments') {
      return <UserMessage key={key} message={message} />
    }
    return (
      <AssistantMessage
        key={key}
        message={message}
        tools={tools}
        isStreaming={false}
        pendingToolCalls={pendingToolCalls}
        toolResultsById={toolResultsById}
        onCostClick={onCostClick}
      />
    )
  }), [items, renderKeys, lastCompactionRow, tools, pendingToolCalls, toolResultsById, onCostClick])
  // 流式尾行每帧都是新对象，但它只是**追加**的一行：已提交行的元素数组直接复用，
  // 每帧不再重建 O(窗口行数) 个 React 元素。push 会改到 memo 缓存，必须复制。
  const rows = streamingAssistant
    ? [
      ...committedRows,
      // Same identity the committed row will use, so `message_end` commits the
      // row in place instead of remounting it (see the header comment).
      <AssistantMessage
        key={streamingRowKey}
        message={streamingAssistant}
        tools={tools}
        isStreaming
        pendingToolCalls={pendingToolCalls}
        toolResultsById={toolResultsById}
        hidePendingToolCalls
        onCostClick={onCostClick}
      />,
    ]
    : committedRows

  // 分割线不再是拼接出来的节点：压缩消息自己就是一行（见 CompactionMessage），
  // 等待气泡是唯一还需要按行号插入的兄弟节点。
  const waitingRow = assistantWaitingRow !== undefined && assistantWaitingRow >= 0
    ? Math.min(assistantWaitingRow, rows.length)
    : Number.POSITIVE_INFINITY

  const children: ReactNode[] = []
  for (let index = 0; index <= rows.length; index++) {
    if (index === waitingRow) {
      children.push(<AssistantWaitingBubble key={'qf-assistant-waiting'} />)
    }
    if (index < rows.length) children.push(rows[index])
  }

  // Compaction UI is the list's trailing content, after every message row: the
  // summarization happens inside the turn the user is watching, so the row
  // belongs where the run is, not anchored to an earlier boundary. The row
  // returns null when idle, which keeps the child sequence identical to the
  // pre-existing markup in the common case.
  const compactionTrailing = compactionNotice ? (
    <ContextCompactionStatusRow key="quickforge-context-compaction-status" notice={compactionNotice} />
  ) : null

  return (
    <div ref={listRef} className="qf-message-list flex flex-col gap-3" data-window-start={messageIndexOffset}>
      {/*
        Authoritative persist was skipped after CAS conflicts. Rendered here (as
        the list's first child, matching where the `persist-degraded-notice`
        decoration used to prepend it) so React owns the node and clears it
        automatically once a persist succeeds.
      */}
      {persistDegraded ? (
        <div className="quickforge-persist-degraded-notice" role="alert">
          <span className="quickforge-persist-degraded-dot" aria-hidden="true" />
          <span className="quickforge-persist-degraded-text">{t('persistDegradedWarning')}</span>
        </div>
      ) : null}
      {children}
      {compactionTrailing}
    </div>
  )
}
