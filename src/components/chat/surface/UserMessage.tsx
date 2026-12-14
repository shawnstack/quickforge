import { memo } from 'react'
import type { Attachment, UserMessage as UserMessageType, UserMessageWithAttachments } from './ChatTypes'
import { pathFromRange, validPastedPathRanges } from '@/lib/pasted-path-ranges'
import { selectedCapabilitiesFromDetails, selectedCapabilityKey, type SelectedCapability } from '@/lib/selected-capabilities'
import { inlineCardSubmissionFromDetails } from '@/lib/inline-card-submission'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { FileContextReference, MessageWithUsage } from '../chat-utils'
import { capabilityIcons, type CapabilityIconKind } from '../capability-icons'
import { isGoalInternalUserMessage } from '../panel-decoration/goal-internal-message'
import { GoalIterationDivider } from './GoalIterationDivider'
import { MarkdownBlock } from './Markdown'
import { AttachmentTile } from './AttachmentTile'
import { MessageActionBar } from './MessageActionBar'
import { useMessageActions } from './message-actions-context'

type UserMessageProps = {
  message: UserMessageWithAttachments | UserMessageType
  actionMessageIndex?: number
  isLastUserRow?: boolean
  actionsStreaming?: boolean
}

function capabilityIconKind(capability: SelectedCapability): CapabilityIconKind {
  if (capability.type !== 'plugin') return 'plugin'
  switch (capability.pluginName) {
    case 'documents': return 'document'
    case 'spreadsheets': return 'spreadsheet'
    case 'presentations': return 'presentation'
    default: return 'plugin'
  }
}

function contextReferencesFromDetails(details: unknown): FileContextReference[] {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return []
  const value = (details as Record<string, unknown>).contextReferences
  if (!Array.isArray(value)) return []
  return value.filter((reference): reference is FileContextReference => Boolean(
    reference
    && typeof reference === 'object'
    && !Array.isArray(reference)
    && (reference as Record<string, unknown>).type === 'file'
    && typeof (reference as Record<string, unknown>).projectId === 'string'
    && typeof (reference as Record<string, unknown>).path === 'string',
  )).slice(0, 8)
}

/** 渲染用户消息气泡、上下文能力/文件芯片、粘贴路径标签与附件。 */
export const UserMessage = memo(function UserMessage({
  message,
  actionMessageIndex,
  isLastUserRow = false,
  actionsStreaming = false,
}: UserMessageProps) {
  const actionsConfig = useMessageActions()
  const internalGoalMessage = isGoalInternalUserMessage(message)
  const renderReactActions = Boolean(actionsConfig && !internalGoalMessage && actionMessageIndex !== undefined)
  const content =
    typeof message.content === 'string'
      ? message.content
      : message.content.find((chunk) => chunk.type === 'text')?.text || ''

  const details = (message as { details?: { pastedFilePaths?: unknown } }).details
  const capabilities = selectedCapabilitiesFromDetails(details)
  const contextReferences = contextReferencesFromDetails(details)
  const cardSubmission = inlineCardSubmissionFromDetails(details)
  const hasContextChips = capabilities.length > 0 || contextReferences.length > 0
  const contextChipsLabel = capabilities.length > 0 && contextReferences.length > 0
    ? t('selectedPluginsAndFiles')
    : capabilities.length > 0
      ? t('selectedCapabilities')
      : t('fileReferences')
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
    <div
      className={cn(
        'qf-user-message flex justify-start mx-4',
        internalGoalMessage && 'quickforge-goal-internal-user-message',
        renderReactActions && 'group relative quickforge-user-message',
      )}
      data-qf-react-actions={renderReactActions ? 'true' : undefined}
      data-qf-react-goal-divider={actionsConfig ? 'true' : undefined}
    >
      <div className="user-message-container qf-user-message-bubble rounded-xl px-4 py-2">
        {hasContextChips ? (
          <div
            className="quickforge-message-context-references"
            aria-label={contextChipsLabel}
            data-qf-react-context-chips="true"
          >
            {capabilities.map((capability) => {
              const key = selectedCapabilityKey(capability)
              const description = (capability as { description?: string }).description
              return (
                <span
                  key={key}
                  className="quickforge-context-chip quickforge-capability-chip"
                  data-quickforge-capability-key={key}
                  title={description ?? capability.label}
                >
                  <span
                    className="quickforge-context-chip-icon"
                    dangerouslySetInnerHTML={{ __html: capabilityIcons[capabilityIconKind(capability)] }}
                  />
                  <span className="quickforge-context-chip-label">{capability.label}</span>
                </span>
              )
            })}
            {contextReferences.map((reference) => {
              const key = `${reference.projectId}:${reference.path}`
              const label = reference.path.split('/').filter(Boolean).at(-1) ?? reference.path
              return (
                <span
                  key={key}
                  className="quickforge-context-chip quickforge-file-reference-chip"
                  data-quickforge-file-reference={key}
                  title={reference.path}
                >
                  <span
                    className="quickforge-context-chip-icon"
                    dangerouslySetInnerHTML={{ __html: capabilityIcons.document }}
                  />
                  <span className="quickforge-context-chip-label">{label}</span>
                </span>
              )
            })}
          </div>
        ) : null}
        {cardSubmission ? (
          <div className="qf-card-receipt" data-qf-card-receipt="true">
            <div className="qf-card-receipt-header">
              <span className="qf-card-receipt-icon" aria-hidden="true">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                </svg>
              </span>
              {cardSubmission.cardTitle ? (
                <>
                  <span className="qf-card-receipt-title">{cardSubmission.cardTitle}</span>
                  <span className="qf-card-receipt-sep" aria-hidden="true">·</span>
                </>
              ) : null}
              <span className="qf-card-receipt-action">
                {cardSubmission.kind === 'choice'
                  ? t('inlineCardSubmissionChoiceSummary', { value: cardSubmission.actionLabel })
                  : t('inlineCardSubmissionActionSummary', {
                      value: cardSubmission.itemTitle
                        ? `${cardSubmission.itemTitle} → ${cardSubmission.actionLabel}`
                        : cardSubmission.actionLabel,
                    })}
              </span>
            </div>
            {cardSubmission.fields.length > 0 ? (
              <div className="qf-card-receipt-fields">
                {cardSubmission.fields.map((field) => (
                  <span key={field.name} className="qf-card-receipt-field">
                    <span className="qf-card-receipt-field-label">{field.label}</span>
                    <span className="qf-card-receipt-field-value">{field.value}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {cardSubmission.note ? (
              <div className="qf-card-receipt-note">
                <MarkdownBlock content={cardSubmission.note} />
              </div>
            ) : null}
          </div>
        ) : (
          body.trim() && <MarkdownBlock content={body} />
        )}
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
      {renderReactActions && actionsConfig ? (
        <MessageActionBar
          role="user"
          message={message as unknown as MessageWithUsage}
          messageIndex={actionMessageIndex!}
          isStreaming={actionsStreaming}
          isLastUserRow={isLastUserRow}
          config={actionsConfig}
        />
      ) : null}
      <GoalIterationDivider details={details} />
    </div>
  )
})
