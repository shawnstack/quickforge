import { useEffect, useState, type ReactNode } from 'react'

import { getToolApprovalDisplayName } from '@/components/chat/panel-decoration/approval-card'
import { t } from '@/lib/i18n'
import {
  formatTraceClock,
  formatTraceDuration,
  formatTraceTokens,
  type TraceRow,
  type TraceStep,
  type TraceTool,
} from '@/lib/conversation-trace'

type InspectorTab = 'summary' | 'args' | 'result' | 'timing' | 'output' | 'usage' | 'raw'

const TABS: Record<TraceRow['kind'], InspectorTab[]> = {
  user: ['summary', 'raw'],
  step: ['summary', 'output', 'usage', 'raw'],
  tool: ['summary', 'args', 'result', 'timing'],
}

function tabLabel(tab: InspectorTab): string {
  switch (tab) {
    case 'summary': return t('trace.tabSummary')
    case 'args': return t('trace.tabArgs')
    case 'result': return t('trace.tabResult')
    case 'timing': return t('trace.tabTiming')
    case 'output': return t('trace.tabOutput')
    case 'usage': return t('trace.tabUsage')
    default: return t('trace.tabRaw')
  }
}

function statusLabel(status: TraceTool['status']): string {
  if (status === 'running') return t('trace.statusRunning')
  if (status === 'error') return t('trace.statusError')
  if (status === 'interrupted') return t('trace.statusInterrupted')
  return t('trace.statusDone')
}

export function TraceInspector({
  row,
  onClose,
  onOpenChat,
}: {
  row: TraceRow
  onClose: () => void
  onOpenChat?: () => void
}) {
  const [tab, setTab] = useState<InspectorTab>('summary')
  const tabs = TABS[row.kind]
  const activeTab = tabs.includes(tab) ? tab : 'summary'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <aside className="quickforge-trace-inspector" aria-label={t('trace.title')}>
      <div className="quickforge-trace-inspector-head">
        <span className="quickforge-trace-badge" data-kind={row.kind}>
          {row.kind === 'user' ? t('trace.badgeUser') : row.kind === 'step' ? t('trace.badgeAssistant') : t('trace.badgeTool')}
        </span>
        <span className="quickforge-trace-inspector-title">
          {row.kind === 'tool'
            ? getToolApprovalDisplayName(row.tool.name)
            : row.kind === 'step'
              ? row.step.model || t('trace.badgeAssistant')
              : t('trace.badgeUser')}
        </span>
        <span className="quickforge-trace-toolbar-spacer" />
        <button className="quickforge-trace-icon-button" type="button" aria-label={t('trace.closeInspector')} onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="quickforge-trace-inspector-tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={activeTab === item}
            onClick={() => setTab(item)}
          >
            {tabLabel(item)}
          </button>
        ))}
      </div>

      <div className="quickforge-trace-inspector-body">
        {row.kind === 'tool' ? (
          <ToolInspectorBody tool={row.tool} tab={activeTab} onOpenChat={onOpenChat} />
        ) : row.kind === 'step' ? (
          <StepInspectorBody step={row.step} tab={activeTab} />
        ) : (
          <UserInspectorBody row={row} tab={activeTab} />
        )}
      </div>
    </aside>
  )
}

function MetaRow({ label, children, tone }: { label: string; children: ReactNode; tone?: 'ok' | 'bad' }) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-tone={tone}>{children}</dd>
    </>
  )
}

function ToolInspectorBody({
  tool,
  tab,
  onOpenChat,
}: {
  tool: TraceTool
  tab: InspectorTab
  onOpenChat?: () => void
}) {
  if (tab === 'args') {
    return (
      <section className="quickforge-trace-inspector-section">
        <h4>{t('trace.argsLabel')}</h4>
        <pre>{JSON.stringify(tool.args, null, 2)}</pre>
      </section>
    )
  }

  if (tab === 'result') {
    return (
      <section className="quickforge-trace-inspector-section">
        <h4>{tool.isError ? t('trace.errorOutputLabel') : t('trace.outputLabel')}</h4>
        <pre data-tone={tool.isError ? 'bad' : undefined}>{tool.resultText || t('trace.noOutput')}</pre>
      </section>
    )
  }

  if (tab === 'timing') {
    return (
      <>
        <dl className="quickforge-trace-inspector-meta">
          <MetaRow label="startedAt">
            {tool.startedAt === undefined ? '—' : `${tool.startedAt} · ${formatTraceClock(tool.startedAt)}`}
          </MetaRow>
          <MetaRow label="finishedAt">
            {tool.finishedAt === undefined ? '—' : `${tool.finishedAt} · ${formatTraceClock(tool.finishedAt)}`}
          </MetaRow>
          <MetaRow label="durationMs">{tool.durationMs === undefined ? '—' : String(tool.durationMs)}</MetaRow>
          <MetaRow label={t('trace.fieldSource')}><code>details.quickforgeTiming</code></MetaRow>
          <MetaRow label={t('trace.fieldPersisted')}>{t('trace.fieldPersistedValue')}</MetaRow>
        </dl>
        <section className="quickforge-trace-inspector-section">
          <h4>{t('trace.rawDetails')}</h4>
          <pre>
            {JSON.stringify(
              {
                quickforgeTiming: {
                  startedAt: tool.startedAt,
                  finishedAt: tool.finishedAt,
                  durationMs: tool.durationMs,
                },
              },
              null,
              2,
            )}
          </pre>
        </section>
      </>
    )
  }

  return (
    <>
      <dl className="quickforge-trace-inspector-meta">
        <MetaRow label={t('trace.fieldStatus')} tone={tool.status === 'error' ? 'bad' : tool.status === 'done' ? 'ok' : undefined}>
          {statusLabel(tool.status)}
        </MetaRow>
        <MetaRow label={t('trace.fieldDuration')}>
          {tool.status === 'running' ? t('trace.inFlight') : formatTraceDuration(tool.durationMs)}
        </MetaRow>
        <MetaRow label={t('trace.fieldStart')}>{formatTraceClock(tool.at)}</MetaRow>
        <MetaRow label={t('trace.fieldEnd')}>
          {tool.finishedAt === undefined ? t('trace.inFlight') : formatTraceClock(tool.finishedAt)}
        </MetaRow>
        {tool.parallelGroupId ? <MetaRow label={t('trace.fieldParallelGroup')}><code>{tool.parallelGroupId}</code></MetaRow> : null}
        <MetaRow label={t('trace.fieldCallId')}><code>{tool.id}</code></MetaRow>
      </dl>
      <section className="quickforge-trace-inspector-section">
        <h4>{t('trace.argsSummaryLabel')}</h4>
        <pre>{tool.argsSummary || t('trace.noArgs')}</pre>
      </section>
      {onOpenChat ? (
        <div className="quickforge-trace-inspector-actions">
          <button type="button" onClick={onOpenChat}>{t('trace.actionGotoChat')}</button>
        </div>
      ) : null}
    </>
  )
}

function StepInspectorBody({ step, tab }: { step: TraceStep; tab: InspectorTab }) {
  if (tab === 'output') {
    return (
      <>
        <section className="quickforge-trace-inspector-section">
          <h4>{t('trace.outputLabel')}</h4>
          <pre>{step.text || t('trace.noOutput')}</pre>
        </section>
        {step.thinking ? (
          <section className="quickforge-trace-inspector-section">
            <h4>{t('trace.thinkingLabel')}</h4>
            <pre>{step.thinking}</pre>
          </section>
        ) : null}
      </>
    )
  }

  if (tab === 'usage') {
    return (
      <dl className="quickforge-trace-inspector-meta">
        <MetaRow label="input">{formatTraceTokens(step.inputTokens)}</MetaRow>
        <MetaRow label="output">{formatTraceTokens(step.outputTokens)}</MetaRow>
        <MetaRow label="cache read">{formatTraceTokens(step.cacheReadTokens)}</MetaRow>
        <MetaRow label="cache write">{formatTraceTokens(step.cacheWriteTokens)}</MetaRow>
        <MetaRow label="cost">{step.costTotal > 0 ? `$${step.costTotal.toFixed(4)}` : '—'}</MetaRow>
      </dl>
    )
  }

  if (tab === 'raw') {
    return (
      <section className="quickforge-trace-inspector-section">
        <h4>{t('trace.rawMessage')}</h4>
        <pre>
          {JSON.stringify(
            {
              role: 'assistant',
              model: step.model,
              timestamp: step.at,
              stopReason: step.stopReason,
              errorMessage: step.errorMessage,
              usage: { input: step.inputTokens, output: step.outputTokens },
            },
            null,
            2,
          )}
        </pre>
      </section>
    )
  }

  return (
    <>
      <dl className="quickforge-trace-inspector-meta">
        <MetaRow label={t('trace.fieldModel')}>{step.model || '—'}</MetaRow>
        <MetaRow label={t('trace.fieldDuration')}>{formatTraceDuration(step.durationMs)}</MetaRow>
        <MetaRow label={t('trace.fieldStart')}>{formatTraceClock(step.at)}</MetaRow>
        <MetaRow label={t('trace.fieldEnd')}>
          {step.endAt === undefined ? t('trace.inFlight') : formatTraceClock(step.endAt)}
        </MetaRow>
        <MetaRow label={t('trace.fieldTools')}>{String(step.tools.length)}</MetaRow>
        {step.stopReason ? <MetaRow label="stopReason"><code>{step.stopReason}</code></MetaRow> : null}
        {step.errorMessage ? <MetaRow label="error" tone="bad">{step.errorMessage}</MetaRow> : null}
      </dl>
    </>
  )
}

function UserInspectorBody({ row, tab }: { row: Extract<TraceRow, { kind: 'user' }>; tab: InspectorTab }) {
  if (tab === 'raw') {
    return (
      <section className="quickforge-trace-inspector-section">
        <h4>{t('trace.rawMessage')}</h4>
        <pre>{JSON.stringify({ role: 'user', timestamp: row.at, content: row.text }, null, 2)}</pre>
      </section>
    )
  }
  return (
    <>
      <dl className="quickforge-trace-inspector-meta">
        <MetaRow label={t('trace.fieldStart')}>{formatTraceClock(row.at)}</MetaRow>
        <MetaRow label={t('trace.fieldTurn')}>{t('trace.turnLabel', { index: row.turnIndex })}</MetaRow>
      </dl>
      <section className="quickforge-trace-inspector-section">
        <h4>{t('trace.inputLabel')}</h4>
        <pre>{row.text}</pre>
      </section>
    </>
  )
}
