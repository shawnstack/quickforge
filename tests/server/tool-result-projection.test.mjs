import { describe, expect, it } from 'vitest'
import {
  MAX_INLINE_TOOL_RESULT_CHARS,
  TOOL_RESULT_INLINE_HEAD_CHARS,
  isTruncatedToolResultBlock,
  projectEventForClient,
  projectMessagesForClient,
  projectStateForClient,
  sessionAttachmentUrlFor,
} from '../../server/client-attachments.mjs'

const urlFor = sessionAttachmentUrlFor('sess-1')
const big = (size) => 'x'.repeat(size)
const toolResult = (text, extra = {}) => ({ role: 'toolResult', toolCallId: 'c1', toolName: 't', content: [{ type: 'text', text }], timestamp: 0, ...extra })

describe('tool result projection / thresholds', () => {
  it('leaves a tool result at or below the threshold untouched (same reference)', () => {
    const message = toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS))
    expect(projectMessagesForClient([message], urlFor, { sessionId: 'sess-1' })[0]).toBe(message)
  })

  it('truncates a tool result above the threshold and points the full-text URL at its absolute seq', () => {
    const message = toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))
    const [projected] = projectMessagesForClient([message], urlFor, { sessionId: 'sess-1', baseSeq: 0 })
    const block = projected.content[0]
    expect(projected).not.toBe(message)
    expect(isTruncatedToolResultBlock(block)).toBe(true)
    expect(block.truncated).toBe(true)
    expect(block.originalLength).toBe(MAX_INLINE_TOOL_RESULT_CHARS + 1)
    expect(block.text.startsWith(big(TOOL_RESULT_INLINE_HEAD_CHARS))).toBe(true)
    expect(block.fullTextUrl).toBe('/api/sessions/sess-1/messages/0/tool-result')
    // 原消息对象没被改（出站投影不能污染内存里的权威数组）。
    expect(message.content[0].text).toHaveLength(MAX_INLINE_TOOL_RESULT_CHARS + 1)
  })

  it('offsets the URL by baseSeq so a windowed page points at the right row', () => {
    // 窗口 [1000, 1002)：第二条在窗口里是下标 1，绝对 seq 是 1001。
    const messages = [{ role: 'user', content: 'q', timestamp: 0 }, toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))]
    const projected = projectMessagesForClient(messages, urlFor, { sessionId: 'sess-1', baseSeq: 1000 })
    expect(projected[1].content[0].fullTextUrl).toBe('/api/sessions/sess-1/messages/1001/tool-result')
  })

  it('derives baseSeq from the snapshot shape (messagesAfter) when the caller does not pass one', () => {
    const state = {
      messagesAfter: 500,
      messages: [toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))],
    }
    const projected = projectStateForClient(state, urlFor)
    expect(projected.messages[0].content[0].fullTextUrl).toBe('/api/sessions/sess-1/messages/500/tool-result')
  })

  it('does not truncate without a session id (share pages cannot fetch by session)', () => {
    const message = toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))
    const anonymousUrlFor = () => '/api/shared/x/attachments/y'
    expect(projectMessagesForClient([message], anonymousUrlFor)[0]).toBe(message)
  })

  it('never touches non-tool messages or non-text blocks', () => {
    const messages = [
      { role: 'assistant', content: [{ type: 'text', text: big(MAX_INLINE_TOOL_RESULT_CHARS + 1) }], timestamp: 0 },
      { role: 'toolResult', content: [{ type: 'image', data: big(MAX_INLINE_TOOL_RESULT_CHARS + 1) }], timestamp: 1 },
    ]
    const projected = projectMessagesForClient(messages, urlFor)
    expect(projected[0]).toBe(messages[0])
    expect(projected[1]).toBe(messages[1])
  })

  it('keeps details untouched (renderers need the structured metadata)', () => {
    const message = toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1), { details: { status: 'ok', resultPreview: 'p' } })
    const [projected] = projectMessagesForClient([message], urlFor)
    expect(projected.details).toEqual({ status: 'ok', resultPreview: 'p' })
  })
})

describe('tool result projection / SSE events', () => {
  it('projects a tail-window event using its messagesAfter as the base', () => {
    const event = {
      type: 'messages_replaced',
      messagesAfter: 40,
      messages: [toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))],
    }
    const projected = projectEventForClient(event, urlFor)
    expect(projected.messages[0].content[0].fullTextUrl).toBe('/api/sessions/sess-1/messages/40/tool-result')
  })

  it('does NOT truncate the single `message` of a finalizing frame (its seq is not the window start)', () => {
    // `messagesAfter` 描述的是 `messages[]` 尾窗首条，不是 `event.message` 自己；
    // 拿它给单条消息算 seq 会指向别的行，所以单条帧一律不裁。
    const event = {
      type: 'message_end',
      messagesAfter: 7,
      message: toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1)),
      messages: [toolResult(big(MAX_INLINE_TOOL_RESULT_CHARS + 1))],
    }
    const projected = projectEventForClient(event, urlFor)
    expect(isTruncatedToolResultBlock(projected.message.content[0])).toBe(false)
    expect(projected.message).toBe(event.message)
    // 而尾窗里的那条按 messagesAfter 正常裁。
    expect(projected.messages[0].content[0].fullTextUrl).toBe('/api/sessions/sess-1/messages/7/tool-result')
  })

  it('returns the same event object when nothing changed', () => {
    const event = { type: 'message_end', message: { role: 'assistant', content: 'hi', timestamp: 0 } }
    expect(projectEventForClient(event, urlFor)).toBe(event)
  })
})
