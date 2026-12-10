import { getToolApprovalDisplayName } from '@/components/chat/panel-decoration/approval-card'
import { t } from '@/lib/i18n'
import {
  formatTraceClock,
  formatTraceDuration,
  formatTraceTokens,
  type TraceRow,
} from '@/lib/conversation-trace'
import { renderToolIcon } from '@/lib/tool-renderers/shared'
import { cn } from '@/lib/utils'

type TraceRowButtonProps = {
  row: TraceRow
  selected: boolean
  dimmed: boolean
  inline?: boolean
  now: number
  onSelect: () => void
}

export function TraceRowButton({
  row,
  selected,
  dimmed,
  inline,
  now,
  onSelect,
}: TraceRowButtonProps) {
  if (row.kind === 'user') {
    return (
      <button
        className={cn('quickforge-trace-row', inline && 'is-inline')}
        type="button"
        data-trace-row={row.id}
        data-kind="user"
        data-selected={selected || undefined}
        data-dimmed={dimmed || undefined}
        onClick={onSelect}
      >
        <span className="quickforge-trace-row-rule" aria-hidden="true" />
        <span className="quickforge-trace-badge" data-kind="user">{t('trace.badgeUser')}</span>
        <span className="quickforge-trace-row-text">{row.text}</span>
        <span className="quickforge-trace-row-meta">{formatTraceClock(row.at)}</span>
      </button>
    )
  }

  if (row.kind === 'step') {
    return (
      <button
        className={cn('quickforge-trace-row', inline && 'is-inline')}
        type="button"
        data-trace-row={row.id}
        data-kind="step"
        data-selected={selected || undefined}
        data-dimmed={dimmed || undefined}
        onClick={onSelect}
      >
        <span className="quickforge-trace-row-rule" aria-hidden="true" />
        <span className="quickforge-trace-badge" data-kind="step">{t('trace.badgeAssistant')}</span>
        {row.step.model ? <span className="quickforge-trace-row-name">{row.step.model}</span> : null}
        <span className="quickforge-trace-row-text">{row.step.text || row.step.thinking}</span>
        <span className="quickforge-trace-row-meta">
          {formatTraceTokens(row.step.inputTokens)}→{formatTraceTokens(row.step.outputTokens)}
        </span>
        <span className="quickforge-trace-row-duration">{formatTraceDuration(row.step.durationMs)}</span>
      </button>
    )
  }

  const tool = row.tool
  return (
    <button
      className={cn('quickforge-trace-row', 'is-tool', inline && 'is-inline')}
      type="button"
      data-trace-row={row.id}
      data-kind="tool"
      data-status={tool.status}
      data-selected={selected || undefined}
      data-dimmed={dimmed || undefined}
      onClick={onSelect}
    >
      <span className="quickforge-trace-row-rule" aria-hidden="true" />
      <span className="quickforge-trace-badge" data-kind="tool">{t('trace.badgeTool')}</span>
      {renderToolIcon(tool.name)}
      <span className="quickforge-trace-row-name">{getToolApprovalDisplayName(tool.name)}</span>
      {tool.parallelGroupId ? <span className="quickforge-trace-parallel">{t('trace.parallelBadge')}</span> : null}
      <span className="quickforge-trace-row-args">{tool.argsSummary}</span>
      <span className="quickforge-trace-row-duration">
        {tool.status === 'running'
          ? `+${formatTraceDuration(Math.max(0, now - tool.at))}`
          : formatTraceDuration(tool.durationMs)}
      </span>
    </button>
  )
}
