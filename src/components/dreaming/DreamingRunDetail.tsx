import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowLeft } from 'lucide-react'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  fetchDreamingRun,
  formatDreamingDuration,
  formatDreamingTimestamp,
  restoreDreamingRun,
  type DreamingRunDetail as DreamingRunDetailPayload,
} from './dreaming-data'
import { DREAMING_CARD, DREAMING_HAIRLINE } from './dreaming-helpers'
import { ActionList, SectionToggle, StatStrip, StatusBadge } from './DreamingPrimitives'

/** Detail view for a single dreaming run, including diff inspection and snapshot restore. */
export function DreamingRunDetail({ runId, onBack }: { runId: string; onBack: () => void }) {
  const [detail, setDetail] = useState<DreamingRunDetailPayload | null>(null)
  const [error, setError] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [restoreMessage, setRestoreMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    fetchDreamingRun(runId)
      .then((next) => { if (!cancelled) setDetail(next) })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : t('requestFailed')) })
    return () => { cancelled = true }
  }, [runId])

  const restore = async () => {
    setRestoring(true)
    setRestoreMessage('')
    setError('')
    try {
      const result = await restoreDreamingRun(runId)
      setRestoreMessage(t('dreamingRunRestored', {
        working: result.restored.workingMemoryFiles,
        experiences: result.restored.experienceFiles,
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setRestoring(false)
    }
  }

  if (error) return <div className="quickforge-dreaming-error">{error}</div>
  if (!detail) return <div className="text-sm text-muted-foreground">{t('loading')}</div>

  const run = detail.run
  const operations = run.operations ?? {}
  const sessions = operations.sessions ?? []
  const housekeeping = operations.housekeeping ?? null
  const actions = operations.actions ?? []
  const canRestore = Boolean(operations.snapshot)

  return (
    <div className="quickforge-settings-stack">
      <div>
        <Button variant="ghost" size="sm" type="button" onClick={onBack}>
          <ArrowLeft size={14} strokeWidth={2} />
          {t('dreamingRunBack')}
        </Button>
      </div>
      <section className={DREAMING_CARD} aria-label={t('dreamingRunDetail')}>
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-sm font-semibold">{t('dreamingRunDetail')}</h3>
            <p className="text-xs text-muted-foreground">
              {formatDreamingTimestamp(run.startedAt)} · {t('dreamingInputChars')} {run.inputChars}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={run.status} />
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">
              {t(run.trigger === 'manual' ? 'dreamingTriggerManual' : 'dreamingTriggerSchedule')}
            </span>
            {run.modelLabel ? <span className="quickforge-settings-badge quickforge-settings-badge-muted">{run.modelLabel}</span> : null}
            {run.contentLanguage ? (
              <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('dreamingRunLanguage')}: {run.contentLanguage}</span>
            ) : null}
          </div>
        </div>

        <StatStrip
          stats={[
            { label: t('dreamingRunSessions'), value: String(run.sessionCount) },
            { label: t('dreamingRunAdded'), value: `+${run.createdCount}`, tone: 'added' },
            { label: t('dreamingRunRemoved'), value: `-${run.retiredCount}`, tone: 'removed' },
            { label: t('dreamingRunRenamed'), value: String(run.updatedCount) },
            { label: t('dreamingRunDuration'), value: formatDreamingDuration(run.durationMs) },
          ]}
        />

        <div className={`flex flex-col gap-5 border-t p-5 ${DREAMING_HAIRLINE}`}>
          {run.error ? (
            <div className="quickforge-dreaming-alert" role="alert">
              <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
              <span className="quickforge-dreaming-alert-text">{run.error}</span>
            </div>
          ) : null}

          {run.summary ? (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">{t('dreamingRunSummary')}</span>
              <p className="text-sm leading-relaxed">{run.summary}</p>
            </div>
          ) : null}

          <div className="flex flex-col gap-3">
            <span className="text-xs font-medium text-muted-foreground">{t('dreamingRunOperations')}</span>
            <ActionList actions={actions} />
          </div>

          {sessions.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t('dreamingRunPerSession')}</span>
              <ul className="flex flex-col gap-2">
                {sessions.map((session) => (
                  <li className="quickforge-dreaming-diff-item" data-tone={session.ok ? 'added' : 'removed'} key={session.sessionId}>
                    <span className="quickforge-dreaming-diff-mark" aria-hidden="true">{session.ok ? '+' : '✕'}</span>
                    <div className="quickforge-dreaming-diff-body">
                      <span className="quickforge-dreaming-diff-text">
                        {session.sessionId} · {t('dreamingSessionToolCalls', { count: session.toolCalls })}
                      </span>
                      <span className="quickforge-dreaming-diff-note">
                        {session.ok ? (session.reply || t('dreamingSessionNoReply')) : session.error}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {housekeeping ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t('dreamingRunHousekeeping')}</span>
              <ul className="flex flex-col gap-2">
                <li className="quickforge-dreaming-diff-item" data-tone={housekeeping.ok ? 'added' : 'removed'}>
                  <span className="quickforge-dreaming-diff-mark" aria-hidden="true">{housekeeping.ok ? '+' : '✕'}</span>
                  <div className="quickforge-dreaming-diff-body">
                    <span className="quickforge-dreaming-diff-text">
                      {t('dreamingRunHousekeeping')} · {t('dreamingSessionToolCalls', { count: housekeeping.toolCalls })}
                    </span>
                    <span className="quickforge-dreaming-diff-note">
                      {housekeeping.ok ? (housekeeping.reply || t('dreamingSessionNoReply')) : housekeeping.error}
                    </span>
                  </div>
                </li>
              </ul>
            </div>
          ) : null}

          {operations.stopped ? (
            <p className="text-xs text-muted-foreground">{operations.stopped}</p>
          ) : null}

          {run.rawResponse ? (
            <SectionToggle title={t('dreamingRunRawResponse')} description={t('dreamingRunRawResponseDescription')}>
              <pre className="quickforge-dreaming-code">{run.rawResponse}</pre>
            </SectionToggle>
          ) : null}
        </div>

        <div className={`flex flex-wrap items-center gap-2 border-t px-5 py-4 ${DREAMING_HAIRLINE}`}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={!canRestore || restoring}
            onClick={() => void restore()}
          >
            {restoring ? t('loading') : t('dreamingRunRestore')}
          </Button>
          {!canRestore ? <span className="text-xs text-muted-foreground">{t('dreamingRunRestoreUnavailable')}</span> : null}
          {restoreMessage ? <span className="text-xs text-muted-foreground">{restoreMessage}</span> : null}
        </div>
      </section>
    </div>
  )
}
