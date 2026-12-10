/* eslint-disable react-refresh/only-export-components -- exports React node factories and shared helpers consumed by the tool renderer modules. */
import { createElement, Fragment } from 'react'
import { t } from '@/lib/i18n'
import { type QuickForgeToolTiming } from '@/lib/tool-execution-events'
import { ToolMarqueeController, type ToolMarqueeEnv, type ToolMarqueeView } from '@/lib/tool-marquee'
import { parseDiffFileInfo, parseDiffRows, diffLineNumber, type DiffRow } from '@/lib/diff-view'
import {
  elapsedMsFromTiming,
  formatDuration,
  runtimeIdsFromDetails,
  type ToolDiffDetails,
  type ToolStatusKey,
} from './shared/helpers'

export {
  detailsWithoutDiffText,
  elapsedMsFromTiming,
  formatDuration,
  isRecord,
  resultText,
  runtimeIdsFromDetails,
  stringifyValue,
  toolDisplayDetailed,
  toolOutputText,
  toolStatus,
  type ToolDiffDetails,
  type ToolResultLike,
  type ToolStatusKey,
} from './shared/helpers'
export {
  renderPresentedFilesSummary,
  renderToolFileSummary,
} from './shared/file-summary'
export {
  rememberToolDetailsOpen,
  ToolDetails,
  ToolDetailsBound,
  ToolDetailsProvider,
  toolDetailsOpenMemory,
  ToolPanel,
} from './shared/tool-details'
export {
  dispatchViewCommandLog,
  renderCodeBlock,
  renderConsoleBlock,
  VIEW_COMMAND_LOG_EVENT,
  type CommandLogRequest,
} from './shared/code-console-blocks'

export function getDiffDetails(details: unknown): ToolDiffDetails | undefined {
  if (!details || typeof details !== 'object') return undefined
  const diff = (details as { diff?: unknown }).diff
  if (!diff || typeof diff !== 'object') return undefined
  const candidate = diff as ToolDiffDetails
  const hasText = typeof candidate.text === 'string'
  const hasCounts = typeof candidate.addedLines === 'number' || typeof candidate.removedLines === 'number'
  return hasText || hasCounts ? candidate : undefined
}

const customElementBase = typeof HTMLElement === 'undefined'
  ? (class {} as unknown as typeof HTMLElement)
  : HTMLElement

class QuickForgeElapsedTime extends customElementBase {
  private timer: ReturnType<typeof setInterval> | undefined

  static get observedAttributes() {
    return ['duration-ms', 'running', 'started-at']
  }

  connectedCallback() {
    this.render()
    this.syncTimer()
  }

  disconnectedCallback() {
    this.stopTimer()
  }

  attributeChangedCallback() {
    this.render()
    this.syncTimer()
  }

  private readNumberAttribute(name: string) {
    const value = this.getAttribute(name)
    if (value === null || value.trim() === '') return undefined
    const numberValue = Number(value)
    return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : undefined
  }

  private syncTimer() {
    if (this.getAttribute('running') === 'true' && this.readNumberAttribute('duration-ms') === undefined) {
      if (!this.timer) this.timer = setInterval(() => this.render(), 500)
    } else {
      this.stopTimer()
    }
  }

  private stopTimer() {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = undefined
  }

  private render() {
    const durationMs = this.readNumberAttribute('duration-ms')
    const startedAt = this.readNumberAttribute('started-at')
    const ms = durationMs !== undefined
      ? durationMs
      : startedAt !== undefined && startedAt > 0
        ? Date.now() - startedAt
        : 0
    this.textContent = formatDuration(ms)
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('quickforge-elapsed-time')) {
  customElements.define('quickforge-elapsed-time', QuickForgeElapsedTime)
}

const marqueeEnv: ToolMarqueeEnv = {
  prefersReducedMotion: () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  animate: (target, keyframes, options) => (target as unknown as Animatable).animate(keyframes as Keyframe[], options as KeyframeAnimationOptions),
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (token) => clearTimeout(token as ReturnType<typeof setTimeout>),
}

class QuickForgeToolMarquee extends customElementBase {
  private controller: ToolMarqueeController | undefined
  private resizeObserver: ResizeObserver | undefined
  private ready = false
  private rollOnChange = true

  static get observedAttributes() {
    return ['text', 'running', 'roll']
  }

  /** 挂载并绑定双视图跑马灯控制器，非当前视图设置 aria-hidden 避免辅助技术重复播报。 */
  connectedCallback() {
    const views = this.marqueeViews()
    views[0].el.style.visibility = ''
    ;(views[1].el as HTMLElement).setAttribute('aria-hidden', 'true')
    this.controller = new ToolMarqueeController({
      views,
      getClientWidth: () => this.clientWidth,
    }, marqueeEnv)
    this.ready = true
    this.rollOnChange = true
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRestart())
      this.resizeObserver.observe(this)
    }
    this.sync()
  }

  disconnectedCallback() {
    this.ready = false
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = undefined
    }
    this.controller?.dispose()
    this.controller = undefined
  }

  attributeChangedCallback(name: string) {
    if (!this.ready) return
    if (name === 'roll') {
      this.rollOnChange = this.getAttribute('roll') !== 'false'
      return
    }
    this.sync()
  }

  private marqueeViews(): [ToolMarqueeView, ToolMarqueeView] {
    const existing = Array.from(this.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains('quickforge-marquee-view'),
    )
    if (existing.length === 2) {
      const views = existing.map((el) => {
        const staticSpan = el.querySelector<HTMLElement>('.quickforge-marquee-static')
        const movingSpan = el.querySelector<HTMLElement>('.quickforge-marquee-moving')
        return staticSpan && movingSpan ? { el, staticSpan, movingSpan } : undefined
      })
      if (views[0] && views[1]) return [views[0], views[1]]
    }

    this.replaceChildren()
    const views = [0, 1].map(() => {
      const el = document.createElement('span')
      el.className = 'quickforge-marquee-view'
      const staticSpan = document.createElement('span')
      staticSpan.className = 'quickforge-marquee-static'
      const movingSpan = document.createElement('span')
      movingSpan.className = 'quickforge-marquee-moving'
      movingSpan.setAttribute('aria-hidden', 'true')
      el.appendChild(staticSpan)
      el.appendChild(movingSpan)
      this.appendChild(el)
      return { el, staticSpan, movingSpan }
    })
    return [views[0], views[1]]
  }

  private sync(restart = false) {
    const roll = this.rollOnChange
    this.rollOnChange = true
    this.controller?.sync(
      this.getAttribute('text') || '',
      this.getAttribute('running') === 'true',
      restart,
      roll,
    )
  }

  private scheduleRestart() {
    requestAnimationFrame(() => {
      if (this.ready) this.sync(true)
    })
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('quickforge-tool-marquee')) {
  customElements.define('quickforge-tool-marquee', QuickForgeToolMarquee)
}

/** React 版耗时徽标：封装 quickforge-elapsed-time 自定义元素。 */
export function renderTiming(timing: QuickForgeToolTiming | undefined, status: ToolStatusKey) {
  const elapsedMs = elapsedMsFromTiming(timing)
  if (elapsedMs === undefined) return null
  return createElement('quickforge-elapsed-time', {
    class: 'quickforge-tool-meta-hover text-xs text-muted-foreground',
    'started-at': String(timing?.startedAt ?? ''),
    'duration-ms': typeof timing?.durationMs === 'number' ? String(timing.durationMs) : '',
    running: String(status === 'running'),
  })
}

/** React 版 subagent 跑马灯：封装 quickforge-tool-marquee 自定义元素。 */
export function renderToolMarquee(text: string, ariaLabel: string, className: string) {
  return createElement('quickforge-tool-marquee', {
    class: className,
    text,
    running: 'true',
    'aria-label': ariaLabel,
  })
}

function toolIconClass() {
  return 'text-muted-foreground'
}

export function renderToolIcon(toolName: string) {
  const className = `quickforge-tool-type-icon shrink-0 ${toolIconClass()}`

  if (toolName === 'manage_global_memory') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 18V5" /><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4" /><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5" /><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77" /><path d="M18 18a4 4 0 0 0 2-7.464" /><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517" /><path d="M6 18a4 4 0 0 1-2-7.464" /><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77" /></svg>
  if (toolName === 'edit_file') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4Z" /></svg>
  if (toolName === 'write_file') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /><path d="M12 18v-6" /><path d="M9 15h6" /></svg>
  if (toolName === 'read_file') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /><path d="M16 13H8" /><path d="M16 17H8" /><path d="M10 9H8" /></svg>
  if (toolName === 'grep_files') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
  if (toolName === 'present_files') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /><path d="M10 13.5 8 16l2 2.5" /><path d="m14 13.5 2 2.5-2 2.5" /></svg>
  if (toolName === 'read_skill_resource') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3Z" /></svg>
  if (toolName === 'run_command') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5" /><line x1="12" x2="20" y1="19" y2="19" /></svg>
  if (toolName === 'run_subagent') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2" /><path d="M20 14h2" /><path d="M15 13v2" /><path d="M9 13v2" /></svg>
  if (toolName === 'run_workflow') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="8" height="8" x="3" y="3" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" /><rect width="8" height="8" x="13" y="13" rx="2" /></svg>
  if (toolName === 'ask_user') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" x2="12.01" y1="17" y2="17" /></svg>
  if (toolName === 'todo_write') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
  if (toolName === 'list_memory_notes' || toolName === 'read_memory_note' || toolName === 'write_memory_note' || toolName === 'move_memory_note') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18h6" /><path d="M10 22h4" /><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" /></svg>
  if (toolName === 'activate_skill') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9.9 2.1 8.5 8.5 2.1 9.9l6.4 1.4 1.4 6.4 1.4-6.4 6.4-1.4-6.4-1.4Z" /><path d="M19 15v4" /><path d="M21 17h-4" /></svg>
  return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9Z" /></svg>
}

/** 折叠摘要行右侧的旋转箭头。 */
export function renderToolChevron() {
  return <svg className="quickforge-tool-chevron shrink-0 group-open/tool:rotate-90" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
}

function statusIconClass(status: ToolStatusKey) {
  if (status === 'error') return 'text-destructive'
  if (status === 'running') return 'text-primary animate-spin'
  return 'text-muted-foreground'
}

export function renderStatusIcon(status: ToolStatusKey) {
  if (status === 'done') return null
  const className = `quickforge-tool-status-icon shrink-0 ${statusIconClass(status)}`
  const label = t(status)

  if (status === 'running') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={label}><path d="M21 12a9 9 0 1 1-6.2-8.6" /></svg>
  if (status === 'error') return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={label}><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6" /><path d="m9 9 6 6" /></svg>
  return <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={label}><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" /></svg>
}

export function renderStatus(status: ToolStatusKey, timing: QuickForgeToolTiming | undefined) {
  const icon = renderStatusIcon(status)
  const timingElement = renderTiming(timing, status)
  if (icon === null && timingElement === null) return null
  const metaClass = status === 'done' ? 'quickforge-tool-meta-hover' : 'quickforge-tool-meta-important'
  return (
    <span className={`${metaClass} shrink-0 inline-flex items-center gap-1.5`} title={t(status)}>
      {icon}{timingElement}
    </span>
  )
}

export function renderInlineDiffStats(diff: ToolDiffDetails | undefined) {
  if (!diff) return null

  const addedLines = Number(diff.addedLines ?? 0)
  const removedLines = Number(diff.removedLines ?? 0)
  return (
    <span className="quickforge-diff-stats shrink-0">
      <span className="quickforge-diff-stats-add">+{addedLines}</span>
      <span className="quickforge-diff-stats-del">−{removedLines}</span>
    </span>
  )
}

export function renderDiffRow(row: DiffRow) {
  if (row.kind === 'gap') {
    return (
      <div
        className={`quickforge-diff-gap${row.first ? ' quickforge-diff-gap-first' : ''}`}
        aria-label={t('diffOmittedLines', { count: row.count })}
      >⋯</div>
    )
  }
  return (
    <div className={`quickforge-diff-row quickforge-diff-row-${row.kind}`}>
      <span className="quickforge-diff-ln">{diffLineNumber(row) ?? ''}</span>
      <span className="quickforge-diff-code">{row.text || ' '}</span>
    </div>
  )
}

export function renderDiff(diff: ToolDiffDetails, isNewFile = false) {
  const hasText = typeof diff.text === 'string'
  const diffText = hasText ? diff.text as string : ''
  const fileInfo = hasText ? parseDiffFileInfo(diffText) : null
  const format = diff.format === 'raw' ? 'raw' : 'unified'
  const newFile = isNewFile || fileInfo?.isNewFile === true || format === 'raw'

  return (
    <div className="quickforge-diff-view">
      {(diff.truncated || newFile) ? (
        <div className="quickforge-diff-state">
          {newFile ? <span>{t('diffNewFile')}</span> : null}
          {diff.truncated ? <span>{t('diffTruncated')}</span> : null}
        </div>
      ) : null}
      {hasText
        ? diffText !== ''
          ? <div className="quickforge-diff-block">{parseDiffRows(diffText, format, Boolean(diff.truncated)).map((row, index) => <Fragment key={index}>{renderDiffRow(row)}</Fragment>)}</div>
          : <div className="quickforge-diff-empty">{t('diffNoChanges')}</div>
        : null}
    </div>
  )
}

async function terminateCommand(sessionId: string, toolCallId: string, button: HTMLButtonElement) {
  const originalLabel = button.getAttribute('aria-label') || t('terminateCommand')
  button.disabled = true
  button.setAttribute('aria-label', t('commandTerminateRequested'))
  button.setAttribute('title', t('commandTerminateRequested'))
  try {
    const response = await fetch(`/api/agents/${encodeURIComponent(sessionId)}/abort-tool`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ toolCallId }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch {
    button.disabled = false
    button.setAttribute('aria-label', originalLabel)
    button.setAttribute('title', t('terminateCommandTitle'))
  }
}

export function renderTerminateCommandButton(toolName: string, status: ToolStatusKey, details: unknown) {
  if (toolName !== 'run_command' || status !== 'running') return null
  const { sessionId, toolCallId } = runtimeIdsFromDetails(details)
  if (!sessionId || !toolCallId) return null
  return (
    <button
      type="button"
      className="shrink-0 inline-flex size-5 items-center justify-center text-foreground transition-opacity hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-40"
      title={t('terminateCommandTitle')}
      aria-label={t('terminateCommandTitle')}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void terminateCommand(sessionId, toolCallId, event.currentTarget as HTMLButtonElement)
      }}
    ><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2.4" /></svg></button>
  )
}
