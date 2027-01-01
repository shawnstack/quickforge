import { useEffect, useMemo, useRef, useState } from 'react'
import { Braces, Check, ChevronsDownUp, ChevronsUpDown, Copy, FileOutput, HelpCircle, X } from 'lucide-react'
import { t } from '@/lib/i18n'
import { formatDuration, renderCodeBlock } from '@/lib/tool-renderers/shared'
import {
  workflowCountParts,
  workflowProgressCounts,
  workflowStatusLabelKey,
  workflowTimeline,
  type WorkflowRunView,
  type WorkflowTimeline,
} from '@/lib/workflow-run-detail'
import type { WorkflowRunPayload } from '@/lib/workflow-run-payload'
import {
  PhaseSection,
  WorkflowErrorBanner,
  type WorkflowEntryIndex,
} from './WorkflowRunDetailSections'

type WorkflowRunDetailContentProps = {
  payload?: WorkflowRunPayload
}

function statusTone(status: WorkflowRunView['status']) {
  if (status === 'done') return 'done'
  if (status === 'error' || status === 'aborted') return 'error'
  return 'running'
}

/** 运行配额浮层：把配额上限与使用量收拢到页脚 `?` 按钮，点击 / Escape / 外部点击关闭。 */
function WorkflowBudgetPopover({ run }: { run: WorkflowRunView }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const hasBudget = run.maxAgents > 0 || run.maxTools > 0 || run.concurrency > 0 || run.maxRuntimeMs > 0
  if (!hasBudget) return null

  return (
    <div className="quickforge-workflow-detail-budget" ref={rootRef}>
      <button
        type="button"
        className="quickforge-workflow-detail-budget-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('workflowDetailBudgetTitle')}
        onClick={() => setOpen((current) => !current)}
      >
        <HelpCircle className="size-3" strokeWidth={1.8} aria-hidden="true" />
        <span>{t('workflowDetailBudgetButton')}</span>
      </button>
      {open ? (
        <div
          className="quickforge-workflow-detail-budget-pop"
          role="dialog"
          aria-label={t('workflowDetailBudgetTitle')}
        >
          <div className="quickforge-workflow-detail-budget-title">{t('workflowDetailBudgetTitle')}</div>
          {run.maxAgents > 0 ? (
            <div className="quickforge-workflow-detail-budget-row">
              <span>{t('workflowDetailBudgetAgents')}</span>
              <strong>{run.agentCount} / {run.maxAgents}</strong>
            </div>
          ) : null}
          {run.maxTools > 0 ? (
            <div className="quickforge-workflow-detail-budget-row">
              <span>{t('workflowDetailBudgetTools')}</span>
              <strong>{run.toolCount} / {run.maxTools}</strong>
            </div>
          ) : null}
          {run.concurrency > 0 ? (
            <div className="quickforge-workflow-detail-budget-row">
              <span>{t('workflowDetailBudgetConcurrency')}</span>
              <strong>{run.concurrency}</strong>
            </div>
          ) : null}
          {run.maxRuntimeMs > 0 ? (
            <div className="quickforge-workflow-detail-budget-row">
              <span>{t('workflowDetailBudgetTimeout')}</span>
              <strong>{formatDuration(run.maxRuntimeMs)}</strong>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function WorkflowRunDetailSheet({
  id,
  title,
  content,
  language,
  copied,
  onCopy,
  onClose,
}: {
  id: string
  title: string
  content: string
  language: 'javascript' | 'text'
  copied: boolean
  onCopy: () => void
  onClose: () => void
}) {
  return (
    <div id={id} className="quickforge-workflow-detail-sheet" role="region" aria-label={title}>
      <div className="quickforge-workflow-detail-sheet-head">
        <span className="quickforge-workflow-detail-sheet-title">{title}</span>
        <div className="quickforge-workflow-detail-sheet-actions">
          <button
            type="button"
            className="quickforge-workflow-detail-sheet-icon-btn"
            aria-label={t(copied ? 'workflowDetailCopied' : 'workflowDetailCopy')}
            title={t(copied ? 'workflowDetailCopied' : 'workflowDetailCopy')}
            onClick={onCopy}
          >
            {copied
              ? <Check className="size-3" strokeWidth={2} aria-hidden="true" />
              : <Copy className="size-3" strokeWidth={1.8} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="quickforge-workflow-detail-sheet-icon-btn"
            aria-label={t('workflowDetailCloseSheet')}
            title={t('workflowDetailCloseSheet')}
            onClick={onClose}
          >
            <X className="size-3" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="quickforge-workflow-detail-sheet-body">
        {renderCodeBlock(content, language)}
      </div>
    </div>
  )
}

function WorkflowRunDetailBody({
  payload,
  timeline,
}: {
  payload: WorkflowRunPayload
  timeline: WorkflowTimeline
}) {
  // 底部抽屉默认收起，释放首屏空间优先呈现阶段与步骤流。
  const [sheet, setSheet] = useState<'script' | 'result' | undefined>(undefined)
  const [collapsedPhases, setCollapsedPhases] = useState<Record<string, boolean>>({})
  const [copied, setCopied] = useState(false)
  const [locateNonce, setLocateNonce] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const flashTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    if (flashTimerRef.current !== undefined) window.clearTimeout(flashTimerRef.current)
  }, [])

  // 在 React 提交展开阶段后的 effect 中再定位失败步骤，避免 setTimeout(0) 早于渲染 commit 查不到节点。
  useEffect(() => {
    if (locateNonce === 0) return
    const step = scrollRef.current?.querySelector<HTMLElement>('.quickforge-workflow-detail-step[data-tone="error"]')
    if (!step) return
    const details = step.querySelector('details')
    if (details && !details.open) (details.querySelector('summary') as HTMLElement | null)?.click()
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    step.scrollIntoView?.({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
    step.classList.remove('is-flash')
    void step.offsetWidth
    step.classList.add('is-flash')
    if (flashTimerRef.current !== undefined) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = undefined
      step.classList.remove('is-flash')
    }, 1700)
  }, [locateNonce])

  const run = payload.view
  const tone = statusTone(run.status)
  const entryIndex: WorkflowEntryIndex = useMemo(
    () => new Map(timeline.entries.map((entry) => [entry.id, entry])),
    [timeline],
  )
  const logOrigin = run.runStartedAt ?? run.logs[0]?.at ?? 0
  const failedCount = run.failedAgentCount + run.failedToolCount
  const progress = workflowProgressCounts(run)
  const phaseKeys = run.phases.map((phase, index) => `${phase.title}:${index}`)
  const anyPhaseExpanded = phaseKeys.some((key) => !collapsedPhases[key])

  const activeSheet: 'script' | 'result' | undefined = (
    (sheet === 'script' && payload.script) || (sheet === 'result' && run.resultPreview)
  ) ? sheet : undefined

  const toggleSheet = (next: 'script' | 'result') => {
    setCopied(false)
    setSheet((current) => (current === next ? undefined : next))
  }

  const toggleAllPhases = () => {
    const collapseAll = anyPhaseExpanded
    const next: Record<string, boolean> = {}
    for (const key of phaseKeys) next[key] = collapseAll
    setCollapsedPhases(next)
  }

  const copyActiveSheet = () => {
    const text = activeSheet === 'script' ? payload.script : activeSheet === 'result' ? run.resultPreview : ''
    if (!text) return
    navigator.clipboard?.writeText(text).catch(() => {})
    setCopied(true)
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = undefined
      setCopied(false)
    }, 1500)
  }

  const jumpToFailure = () => {
    const failedPhaseIndex = run.phases.findIndex((phase) => (
      phase.agents.some((agent) => agent.status === 'error' || agent.status === 'aborted')
      || phase.tools.some((tool) => tool.status === 'error' || tool.status === 'aborted')
    ))
    if (failedPhaseIndex >= 0) {
      const key = phaseKeys[failedPhaseIndex]
      setCollapsedPhases((current) => (current[key] ? { ...current, [key]: false } : current))
    }
    setLocateNonce((current) => current + 1)
  }

  const hasBudget = run.maxAgents > 0 || run.maxTools > 0 || run.concurrency > 0 || run.maxRuntimeMs > 0
  const showFooter = Boolean(payload.script || run.resultPreview || hasBudget)
  const scaleText = workflowCountParts(run, t)
    .concat(t('workflowDetailPhaseTotal', { count: run.phases.length }))
    .join(' · ')

  return (
    <div className="quickforge-workflow-detail" data-status={run.status}>
      <div className="quickforge-workflow-detail-overview">
        <div className="quickforge-workflow-detail-overview-top">
          <span className="quickforge-workflow-detail-pill" data-tone={tone}>
            <i aria-hidden="true" />
            {t(workflowStatusLabelKey(run.status))}
          </span>
          {progress.total > 0 ? (
            <span className="quickforge-workflow-detail-progress">
              <span className="quickforge-workflow-detail-progress-bar" data-tone={tone} aria-hidden="true">
                <span style={{ width: `${progress.percent}%` }} />
              </span>
              <span>{progress.done}/{progress.total}</span>
            </span>
          ) : null}
          <span className="quickforge-workflow-detail-overview-right">
            {run.durationMs > 0 ? (
              <span className="quickforge-workflow-detail-duration">{formatDuration(run.durationMs)}</span>
            ) : null}
            {run.phases.length > 0 ? (
              <button
                type="button"
                className="quickforge-workflow-detail-fold-btn"
                aria-label={t(anyPhaseExpanded ? 'workflowDetailCollapseAll' : 'workflowDetailExpandAll')}
                title={t(anyPhaseExpanded ? 'workflowDetailCollapseAll' : 'workflowDetailExpandAll')}
                onClick={toggleAllPhases}
              >
                {anyPhaseExpanded
                  ? <ChevronsDownUp className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                  : <ChevronsUpDown className="size-3.5" strokeWidth={1.8} aria-hidden="true" />}
              </button>
            ) : null}
          </span>
        </div>

        <div className="quickforge-workflow-detail-overview-row is-meta">
          <span className="quickforge-workflow-detail-scale">{scaleText}</span>
          {timeline.peakConcurrency > 1 ? (
            <span className="quickforge-workflow-detail-metric">
              {t('workflowDetailPeakConcurrency', { count: timeline.peakConcurrency })}
            </span>
          ) : null}
          {timeline.savedMs > 0 ? (
            <span className="quickforge-workflow-detail-metric is-saved">
              {t('workflowDetailSaved', { duration: formatDuration(timeline.savedMs) })}
            </span>
          ) : null}
          {failedCount > 0 ? (
            <button
              type="button"
              className="quickforge-workflow-detail-failure"
              title={t('workflowDetailLocateFailure')}
              onClick={jumpToFailure}
            >
              {t(failedCount === 1 ? 'workflowDetailFailedStepsOne' : 'workflowDetailFailedStepsMany', { count: failedCount })}
              <span>· {t('workflowDetailLocate')}</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="quickforge-workflow-detail-scroll" ref={scrollRef}>
        {run.error ? (
          <WorkflowErrorBanner
            error={run.error}
            hasFailedSteps={failedCount > 0}
            onLocate={jumpToFailure}
          />
        ) : null}
        {run.phases.length === 0 ? (
          <p className="quickforge-workflow-detail-empty">{t('workflowDetailNoPhases')}</p>
        ) : (
          <div className="quickforge-workflow-detail-phases">
            {run.phases.map((phase, index) => {
              const key = phaseKeys[index]
              return (
                <PhaseSection
                  key={key}
                  phase={phase}
                  ordinal={index + 1}
                  collapsed={Boolean(collapsedPhases[key])}
                  onToggleCollapse={() => setCollapsedPhases((current) => ({ ...current, [key]: !current[key] }))}
                  logOrigin={logOrigin}
                  workflowRunId={run.runId}
                  entryIndex={entryIndex}
                  timeline={timeline}
                />
              )
            })}
          </div>
        )}
      </div>

      {activeSheet === 'script' ? (
        <WorkflowRunDetailSheet
          id="quickforge-workflow-detail-script-sheet"
          title={t('workflowScript')}
          content={payload.script}
          language="javascript"
          copied={copied}
          onCopy={copyActiveSheet}
          onClose={() => setSheet(undefined)}
        />
      ) : null}

      {activeSheet === 'result' ? (
        <WorkflowRunDetailSheet
          id="quickforge-workflow-detail-result-sheet"
          title={t('workflowResult')}
          content={run.resultPreview}
          language="text"
          copied={copied}
          onCopy={copyActiveSheet}
          onClose={() => setSheet(undefined)}
        />
      ) : null}

      {showFooter ? (
        <div className="quickforge-workflow-detail-foot">
          {payload.script || run.resultPreview ? (
            <div className="quickforge-workflow-detail-foot-seg">
              {run.resultPreview ? (
                <button
                  type="button"
                  className="quickforge-workflow-detail-foot-btn"
                  aria-expanded={activeSheet === 'result'}
                  aria-controls="quickforge-workflow-detail-result-sheet"
                  onClick={() => toggleSheet('result')}
                >
                  <FileOutput size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('workflowResult')}</span>
                  <i className="quickforge-workflow-detail-ready-dot" aria-hidden="true" />
                </button>
              ) : null}
              {payload.script ? (
                <button
                  type="button"
                  className="quickforge-workflow-detail-foot-btn"
                  aria-expanded={activeSheet === 'script'}
                  aria-controls="quickforge-workflow-detail-script-sheet"
                  onClick={() => toggleSheet('script')}
                >
                  <Braces size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('workflowScript')}</span>
                </button>
              ) : null}
            </div>
          ) : null}
          <WorkflowBudgetPopover run={run} />
        </div>
      ) : null}
    </div>
  )
}

export function WorkflowRunDetailContent({ payload }: WorkflowRunDetailContentProps) {
  const timeline = useMemo(() => (payload ? workflowTimeline(payload.view) : undefined), [payload])

  if (!payload || !timeline) {
    return <div className="quickforge-workflow-detail-empty">{t('workflowDetailNoPhases')}</div>
  }

  return <WorkflowRunDetailBody key={payload.runId} payload={payload} timeline={timeline} />
}

export type { WorkflowRunPayload }
