import { memo } from 'react'
import type { Attachment, UserMessage as UserMessageType, UserMessageWithAttachments } from './ChatTypes'
import { pathFromRange, validPastedPathRanges } from '@/lib/pasted-path-ranges'
import { MarkdownBlock } from './Markdown'
import { AttachmentTile } from './AttachmentTile'

/**
 * React replacement for the legacy `<user-message>` custom element.
 * Right-aligned user bubble (see `.qf-user-message > .user-message-container`
 * in `src/styles/chat/messages.css`) with markdown content and attachment thumbnails.
 */

type UserMessageProps = {
  message: UserMessageWithAttachments | UserMessageType
}

// Memoized: finished user rows only change when their message object is
// replaced (the agent never mutates published messages in place), so reusing
// the snapshot's message identity (R1 F1a) lets every other row bail out
// while one message streams.
export const UserMessage = memo(function UserMessage({ message }: UserMessageProps) {
  const content =
    typeof message.content === 'string'
      ? message.content
      : message.content.find((chunk) => chunk.type === 'text')?.text || ''

  const details = (message as { details?: { pastedFilePaths?: unknown } }).details
  const ranges = validPastedPathRanges(content, details?.pastedFilePaths)
  let cursor = 0
  const body = ranges.map(({ start, end }) => {
    const before = content.slice(cursor, start)
    cursor = end
    return before + ' '
  }).join('') + content.slice(cursor)

  const attachments: Attachment[] =
    message.role === 'user-with-attachments' && message.attachments && message.attachments.length > 0
      ? message.attachments
      : []

  return (
    <div className="qf-user-message flex justify-start mx-4">
      {/* `qf-user-message-bubble` has no CSS rule and no production querySelector:
          it is a test/style hook class (tests/frontend/message-actions.test.ts
          queries it) — keep it when refactoring the bubble markup. */}
      <div className="user-message-container qf-user-message-bubble rounded-xl px-4 py-2">
        {body.trim() && <MarkdownBlock content={body} />}
        {ranges.length > 0 && <div className="flex flex-wrap gap-1">
          {ranges.map(range => {
            const path = pathFromRange(content, range)
            return <span key={range.start} title={path} className="quickforge-context-chip">
              <span className="quickforge-context-chip-label">{path.split(/[\\/]/).at(-1)}</span>
            </span>
          })}
        </div>}
        {attachments.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <AttachmentTile key={attachment.id} attachment={attachment} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
})
