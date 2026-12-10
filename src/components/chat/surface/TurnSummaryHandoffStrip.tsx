import { t } from '@/lib/i18n'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'

export type TurnSummaryHandoffStripProps = {
  snapshot?: TurnSummaryHandoffSnapshot | null
  onConfirm?: () => void
  onSnooze?: () => void
}

/** 轻量轮次交接确认条：挂在输入框上方，不抢焦点、不阻断输入。 */
export function TurnSummaryHandoffStrip({
  snapshot,
  onConfirm,
  onSnooze,
}: TurnSummaryHandoffStripProps) {
  if (!snapshot || !snapshot.visible || !snapshot.mode) return null

  const isForce = snapshot.mode === 'force'
  const message = t(
    isForce ? 'turnSummaryPromptForce' : 'turnSummaryPromptSuggested',
    { count: String(snapshot.turnCount) },
  )
  const laterHint = t('turnSummaryLaterHint', { step: String(snapshot.snoozeStep) })

  return (
    <div
      className="quickforge-turn-summary-strip"
      role="status"
      data-turn-summary-mode={snapshot.mode}
      data-turn-summary-count={String(snapshot.turnCount)}
    >
      <div className="quickforge-turn-summary-strip-row">
        <span className="quickforge-turn-summary-dot" aria-hidden="true" />
        <span className="quickforge-turn-summary-text">{message}</span>
        <span className="quickforge-turn-summary-spacer" />
        <button
          className="quickforge-turn-summary-action quickforge-turn-summary-action-secondary"
          type="button"
          disabled={snapshot.busy}
          title={laterHint}
          onClick={() => onSnooze?.()}
        >
          {t('turnSummaryLater')}
        </button>
        <button
          className="quickforge-turn-summary-action quickforge-turn-summary-action-primary"
          type="button"
          disabled={snapshot.busy}
          onClick={() => onConfirm?.()}
        >
          {t('turnSummaryConfirm')}
        </button>
      </div>
    </div>
  )
}
