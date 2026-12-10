import { t } from '@/lib/i18n'
import type { ServerAgentCompactionNotice } from '@/lib/server-agent'

export type ContextCompactionStatusRowProps = {
  notice?: ServerAgentCompactionNotice | null
}

export function ContextCompactionStatusRow({ notice }: ContextCompactionStatusRowProps) {
  if (!notice || notice.phase !== 'summarizing') return null

  const percent = Math.round(Number(notice.usage?.percent) || 0)
  const isSummary = notice.source === 'summary'
  const label = t(isSummary ? 'summaryHandoffLabel' : 'compactionSummarizingLabel')
  const detail = t(isSummary ? 'summaryHandoffDetail' : 'compactionSummarizingDetail')
  const detailWithPercent = isSummary ? null : t('compactionSummarizingDetailWithPercent', { percent })

  return (
    <div
      className="quickforge-context-compaction-status"
      role="status"
      aria-live="polite"
      aria-label={percent > 0 && detailWithPercent ? `${label} ${detailWithPercent}` : `${label} ${detail}`}
      data-compaction-phase={notice.phase}
      data-compaction-percent={String(percent)}
    >
      <span className="quickforge-context-compaction-status-dot" aria-hidden="true" />
      {/* Streaming shimmer on the label, same recipe as the running tool title
          (DESIGN_LANGUAGE "工具运行态流光"): the gradient lives on the text
          itself so it never paints a sliding band over the row, and
          reduced-motion falls back to plain muted text. */}
      <span
        className="quickforge-context-compaction-status-label"
        data-quickforge-compaction-streaming="true"
      >
        {label}
      </span>
      <span className="quickforge-context-compaction-status-detail">{detail}</span>
    </div>
  )
}
