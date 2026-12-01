import type { AgentMessage, AssistantMessage as AssistantMessageType, ToolCall, ToolResultMessage } from './ChatTypes'

/**
 * Pure render projections for the self-hosted chat surface.
 *
 * These two functions are the single source of truth for *which DOM nodes the
 * React message list owns*, and they are shared by the rendering components and
 * by callers that need to reason about the rendered structure without touching
 * the DOM (e.g. the subagent trace's release gate).
 *
 * - `messageRenderKeys` keys message rows by message identity (`role` +
 *   timestamp) instead of by visible index. Index keys re-keyed *every* row
 *   whenever the rendered window slid by one entry (server-side
 *   `messages.slice(-N)` trace windows, paginated history), so React updated
 *   each row with a different message: the whole list re-rendered its Markdown
 *   subtrees instead of just dropping the leading row.
 * - `assistantContentParts` applies the AssistantMessage build rules (empty
 *   text/thinking chunks are dropped, pending tool calls can be hidden while a
 *   separate streaming container owns them) and gives each rendered part a
 *   stable key: text/thinking parts use their **source index in
 *   `message.content`**, tool calls use the tool-call id (the only identity that
 *   survives appended chunks and reordering), and a tool call without an id
 *   falls back to a source-index key that cannot collide with an id-shaped key.
 *   The previous `text-<ordinal>` keys shifted whenever an earlier chunk
 *   appeared or disappeared, unmounting every later
 *   MarkdownBlock/ThinkingBlock/CodeBlock (re-running mount-time work: code
 *   highlight, mermaid rendering, SVG data-URL decode).
 */

/** Message roles the message list renders standalone (artifact/toolResult are excluded). */
export type RenderableMessage = Extract<AgentMessage, { role: 'user' | 'user-with-attachments' | 'assistant' }>

/**
 * True when a message gets its own row in the message list.
 *
 * 后台命令回调（`details.quickforgeBackgroundCommand`，role 同样是 `user`）也独占
 * 一行 —— `MessageList` 把它分派给 `BackgroundCommandNotice`。这里不再排除它：
 * 已渲染行序列同时被行序号（`data-message-index`）、等待气泡的位置与折叠组释放门
 * 读取，必须与 `MessageList` 真正渲染的行逐行对齐。装饰层（编辑/回滚等动作）另有
 * 自己的枚举行集合并继续跳过这一条。
 */
export function isRenderableMessage(message: AgentMessage): message is RenderableMessage {
  return message.role === 'user' || message.role === 'user-with-attachments' || message.role === 'assistant'
}

/**
 * Stable React keys for a message array, aligned with the array indices.
 *
 * The identity is `role:timestamp` (plus `toolCallId` for tool results, which
 * are only used as inline results). Messages without a usable timestamp key by
 * a content fingerprint instead of their array position — see
 * `messageRenderIdentity`. A repeated identity is disambiguated with an
 * occurrence suffix so keys stay unique in one render pass.
 */
export function messageRenderKeys(messages: readonly AgentMessage[]): string[] {
  const occurrences = new Map<string, number>()
  return messages.map((message) => {
    const identity = messageRenderIdentity(message)
    const occurrence = occurrences.get(identity)
    if (occurrence === undefined) {
      occurrences.set(identity, 1)
      return identity
    }
    occurrences.set(identity, occurrence + 1)
    return `${identity}#${occurrence}`
  })
}

/**
 * Stable per-row identity behind `messageRenderKeys` (`role:timestamp`, plus
 * `toolCallId` for tool results). Exported so callers that reason about rows
 * instead of keys (the subagent trace structure signature) reuse the exact
 * same identity.
 *
 * Messages without a usable timestamp key by content fingerprint
 * (`messageContentFingerprint`), never by array position: the server trace is
 * a `latestMessages.slice(-N)` sliding window and session merges replace the
 * array wholesale, so an index identity re-keyed *every* row whenever the
 * front of the array shifted — remounting rows (restarting CSS animations
 * like the pending-tool spinner) for a change that did not touch them.
 */
export function messageRenderIdentity(message: AgentMessage): string {
  if (message.role === 'toolResult') return `toolResult:${message.toolCallId}`
  if (message.role === 'artifact') return `artifact:${message.filename}:${message.timestamp}`
  const timestamp = (message as { timestamp?: unknown }).timestamp
  const identity = typeof timestamp === 'number' || typeof timestamp === 'string'
    ? String(timestamp)
    : `fp:${messageContentFingerprint(message)}`
  return `${message.role}:${identity}`
}

/** Bounded prefix of a message's identity-stable content the fingerprint reads. */
const FINGERPRINT_PREFIX_CHARS = 64

/**
 * Deterministic fingerprint for messages without a timestamp (streaming
 * partials the server trace appends, raw untyped trace payloads).
 *
 * It reads a bounded *prefix* of the first meaningful content chunk (plus
 * attachment ids for `user-with-attachments`), never the whole body: a
 * streaming partial grows its trailing text and appends chunks on every tick,
 * so a full-content hash would re-key the row on each tick — the very
 * remount-on-untouched-row problem the fingerprint exists to remove. The
 * prefix only churns while the first chunk is still shorter than the bound
 * (the opening ticks of a fresh row, before any tool call exists); tool-call
 * ids are stable the moment they appear, and distinct-but-identical-prefix
 * collisions stay unique within one render pass via the occurrence suffix in
 * `messageRenderKeys`.
 */
function messageContentFingerprint(message: AgentMessage): string {
  const source = message as { content?: unknown; attachments?: unknown }
  const parts: string[] = []
  const content = source.content
  if (typeof content === 'string') {
    parts.push(content.slice(0, FINGERPRINT_PREFIX_CHARS))
  } else if (Array.isArray(content)) {
    // Defensive: the fingerprint also runs over raw (untyped) trace payloads.
    for (const chunk of content) {
      if (!chunk || typeof chunk !== 'object') continue
      const kind = (chunk as { type?: unknown }).type
      if (kind === 'text') {
        const text = (chunk as { text?: unknown }).text
        if (typeof text === 'string' && text !== '') {
          parts.push(`text:${text.slice(0, FINGERPRINT_PREFIX_CHARS)}`)
          break
        }
        continue
      }
      if (kind === 'thinking') {
        const thinking = (chunk as { thinking?: unknown }).thinking
        if (typeof thinking === 'string' && thinking !== '') {
          parts.push(`thinking:${thinking.slice(0, FINGERPRINT_PREFIX_CHARS)}`)
          break
        }
        continue
      }
      const id = (chunk as { id?: unknown }).id
      if (typeof id === 'string' && id !== '') {
        parts.push(`tool:${id}`)
        break
      }
    }
  }
  if (Array.isArray(source.attachments)) {
    for (const attachment of source.attachments) {
      const id = (attachment as { id?: unknown } | null)?.id
      if (typeof id === 'string' && id !== '') parts.push(`att:${id}`)
    }
  }
  return fnv1a(parts.join('\u0000'))
}

/** FNV-1a over `text`, base-36 encoded: short, dependency-free, deterministic. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/**
 * One rendered assistant content chunk. Text/thinking chunks key by their
 * source index; tool calls key by their tool-call id (fallback: a
 * `tool#<index>` form that cannot collide with an id-shaped key).
 */
export type AssistantContentPart =
  | { kind: 'text'; key: string; index: number; text: string }
  | { kind: 'thinking'; key: string; index: number; thinking: string }
  | { kind: 'toolCall'; key: string; index: number; call: ToolCall }

export type AssistantContentPartOptions = {
  /** Skip pending tool calls without results (the message list owns them). */
  hidePendingToolCalls?: boolean
  pendingToolCalls?: ReadonlySet<string>
  toolResultsById?: Map<string, ToolResultMessage>
}

/**
 * Project an assistant message into the parts that render, in source order.
 *
 * Mirrors the legacy `<assistant-message>` chunk filter: whitespace-only text
 * and thinking chunks render nothing, and pending tool calls can be suppressed
 * while the streaming container owns them.
 */
export function assistantContentParts(
  message: AssistantMessageType,
  options: AssistantContentPartOptions = {},
): AssistantContentPart[] {
  const { hidePendingToolCalls = false, pendingToolCalls, toolResultsById } = options
  const parts: AssistantContentPart[] = []
  message.content.forEach((chunk, index) => {
    // Defensive: the projection is also run over raw (untyped) trace payloads.
    if (!chunk || typeof chunk !== 'object') return
    if (chunk.type === 'text') {
      const text = typeof chunk.text === 'string' ? chunk.text : ''
      if (text.trim() === '') return
      parts.push({ kind: 'text', key: `text:${index}`, index, text })
      return
    }
    if (chunk.type === 'thinking') {
      const thinking = typeof chunk.thinking === 'string' ? chunk.thinking : ''
      if (thinking.trim() === '') return
      parts.push({ kind: 'thinking', key: `thinking:${index}`, index, thinking })
      return
    }
    if (chunk.type !== 'toolCall') return
    const pending = pendingToolCalls?.has(chunk.id) ?? false
    if (hidePendingToolCalls && pending && !toolResultsById?.get(chunk.id)) return
    // Tool calls keep their tool-call id: it is the only identity that survives
    // both appended chunks and reordered content. A raw (untyped) trace payload
    // can omit the id, which would collapse every such part onto the same
    // `tool:undefined` key; fall back to the source index, unique within the
    // message the same way `text:N`/`thinking:N` are. The `tool#` separator
    // keeps that fallback from colliding with an id-shaped key (e.g. `tool:1`
    // for a tool call whose id is literally `1`).
    const key = typeof chunk.id === 'string' && chunk.id !== '' ? `tool:${chunk.id}` : `tool#${index}`
    parts.push({ kind: 'toolCall', key, index, call: chunk })
  })
  return parts
}
