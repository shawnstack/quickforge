/* eslint-disable react-refresh/only-export-components -- exports React node factories and shared helpers consumed by the tool renderer modules. */
import { createContext, createElement, Fragment, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type SyntheticEvent } from 'react'
import { Check, Copy } from 'lucide-react'
import { t } from '@/lib/i18n'
import { HIGHLIGHT_TOKEN_CLASSES, highlightCode } from '@/lib/code-highlight'
import { copyTextToClipboard } from '@/lib/message-utils'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import { type QuickForgeToolTiming } from '@/lib/tool-execution-events'
import { artifactFileName, artifactPreviewMode, isPresentationPath, type ArtifactKind } from '@/components/workspace/artifact-preview-utils'
import { FileIcon } from '@/components/workspace/file-icon'
import { formatManageGlobalMemoryOutput } from '@/lib/global-memory-tool-output'
import { ToolMarqueeController, type ToolMarqueeEnv, type ToolMarqueeView } from '@/lib/tool-marquee'
import { parseDiffFileInfo, parseDiffRows, diffLineNumber, type DiffRow } from '@/lib/diff-view'
import { useUIStore } from '@/stores/ui-store'

/**
 * T4（self-hosted-chat-ui）：QuickForge 工具渲染器的 React 公共构件。
 *
 * 原 src/lib/local-tools.ts 中的 html`` 模板渲染器逐个迁到 React
 * （src/lib/tool-renderers/ 下按工具分文件）；本模块承载所有渲染器共用的
 * 纯函数、DOM 自定义元素与 React 节点工厂。视觉契约保持不变：
 * - class 链与 DOM 结构逐字复刻原模板（CSS 与 DOM 装饰层依赖这些类名）；
 * - 内联 SVG 图标原样保留（stroke-width 等属性改为 JSX 驼峰写法）；
 * - 代码与日志直接输出 React DOM，不依赖自定义元素（class 链见 qf-code-block / qf-console-block）。
 */

export type ToolResultLike = {
  toolCallId?: string
  isError?: boolean
  content?: Array<{ type: string; text?: string }>
  details?: unknown
}

export type ToolStatusKey = 'running' | 'done' | 'error' | 'called'

export type ToolDiffDetails = {
  format?: string
  path?: string
  addedLines?: number
  removedLines?: number
  oldLineCount?: number
  newLineCount?: number
  truncated?: boolean
  text?: string
}

export function toolStatus(result: ToolResultLike | undefined, isStreaming?: boolean): ToolStatusKey {
  const details = isRecord(result?.details) ? result.details : undefined
  if (result?.isError || details?.aborted === true || details?.timedOut === true) return 'error'
  if (details?.background === true && details?.running === true) return 'running'
  if (isStreaming) return 'running'
  return result ? 'done' : 'called'
}

export function stringifyValue(value: unknown) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') {
    try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value }
  }
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

export function resultText(result: ToolResultLike | undefined) {
  return result?.content
    ?.filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n') ?? ''
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function commandStatusFromDetails(details: Record<string, unknown>, isStreaming?: boolean) {
  if (details.running === true || isStreaming) return t('toolCommandStatusRunning')
  const flags = [
    details.timedOut ? t('toolCommandStatusTimedOut') : null,
    details.aborted ? t('toolCommandStatusAborted') : null,
  ].filter(Boolean)
  const suffix = flags.length ? ` (${flags.join(', ')})` : ''
  const code = details.code ?? t('toolCommandExitCodeUnknown')
  const signal = typeof details.signal === 'string' && details.signal ? t('toolCommandSignalSuffix', { signal: details.signal }) : ''
  return `${t('toolCommandExitCode', { code: String(code) })}${signal}${suffix}`
}

function runCommandOutputFromDetails(params: Record<string, unknown> | undefined, details: unknown, isStreaming?: boolean) {
  const detailRecord = isRecord(details) ? details : undefined
  const command = typeof detailRecord?.command === 'string'
    ? detailRecord.command
    : typeof params?.command === 'string'
      ? params.command
      : ''
  if (!command || !detailRecord) return ''

  const stdout = typeof detailRecord?.stdout_preview === 'string'
    ? detailRecord.stdout_preview
    : typeof detailRecord?.stdout === 'string'
      ? detailRecord.stdout
      : ''
  const stderr = typeof detailRecord?.stderr_preview === 'string'
    ? detailRecord.stderr_preview
    : typeof detailRecord?.stderr === 'string'
      ? detailRecord.stderr
      : ''
  const hasOutput = Boolean(stdout || stderr)
  const hasStatus = detailRecord.running === true
    || detailRecord.code !== undefined
    || detailRecord.signal !== undefined
    || detailRecord.timedOut === true
    || detailRecord.aborted === true
  if (!hasOutput && !hasStatus && !isStreaming) return ''

  return [
    t('toolCommandLabel', { command }),
    commandStatusFromDetails(detailRecord, isStreaming),
    '',
    t('toolCommandStdoutLabel'),
    stdout || t('toolCommandEmptyOutput'),
    '',
    t('toolCommandStderrLabel'),
    stderr || t('toolCommandEmptyOutput'),
  ].join('\n')
}

export function toolOutputText(toolName: string, params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean) {
  const output = resultText(result)
  if (toolName === 'manage_global_memory') {
    return formatManageGlobalMemoryOutput(result, isStreaming, t) || output
  }
  if (output) return output
  if (toolName === 'run_command') return runCommandOutputFromDetails(params, result?.details, isStreaming)
  return ''
}

export function getDiffDetails(details: unknown): ToolDiffDetails | undefined {
  if (!details || typeof details !== 'object') return undefined
  const diff = (details as { diff?: unknown }).diff
  if (!diff || typeof diff !== 'object') return undefined
  const candidate = diff as ToolDiffDetails
  const hasText = typeof candidate.text === 'string'
  const hasCounts = typeof candidate.addedLines === 'number' || typeof candidate.removedLines === 'number'
  return hasText || hasCounts ? candidate : undefined
}

export function detailsWithoutDiffText(details: unknown) {
  if (!details || typeof details !== 'object') return details
  const record = details as Record<string, unknown>
  const diff = record.diff
  if (!diff || typeof diff !== 'object') return details
  const { text: _text, ...diffSummary } = diff as Record<string, unknown>
  void _text
  return {
    ...record,
    diff: diffSummary,
  }
}

export function runtimeIdsFromDetails(details: unknown) {
  if (!details || typeof details !== 'object') return {}
  const record = details as Record<string, unknown>
  return {
    sessionId: typeof record.sessionId === 'string' ? record.sessionId : undefined,
    toolCallId: typeof record.toolCallId === 'string' ? record.toolCallId : undefined,
  }
}

export function formatDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`

  const seconds = ms / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`

  const minutes = Math.floor(seconds / 60)
  const restSeconds = Math.floor(seconds % 60).toString().padStart(2, '0')
  return `${minutes}m ${restSeconds}s`
}

export function elapsedMsFromTiming(timing: QuickForgeToolTiming | undefined) {
  if (!timing) return undefined
  if (typeof timing.durationMs === 'number') return timing.durationMs
  if (typeof timing.startedAt === 'number') return Date.now() - timing.startedAt
  return undefined
}

// ---------------------------------------------------------------------------
// attribute 驱动的自定义元素（React 通过 attribute 传参，与原用法等价）
// ---------------------------------------------------------------------------

// node 测试环境无 DOM：以空基类兜底，模块可安全导入（define 仍有 typeof 守卫）。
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

/**
 * subagent 摘要卡的「当前工具」跑马灯（attribute 驱动模式，保证高频重渲染下
 * 元素实例与动画生命周期稳定）。动画时序由 ToolMarqueeController 承担（纯逻辑
 * 可单测）：仅溢出且非 reduced-motion 时滚动，同值刷新不打断；text 切换时双视图
 * 纵向滚动（旧文上滚出、新文自下滚入），容器定高一行（见 .quickforge-subagent-marquee）。
 *
 * `roll` attribute（可选，默认整行滚入）是调用方对「本次变异」的意图声明：
 * `roll="false"` 表示 text 变化只是同一行内增长，就地更新文本、不整行滚入——
 * 思考行尾行提示在同行增长时用它避免同一句上下两份同显（见 process-folding 的
 * `syncProcessThinkingHint`；行切换仍写 `roll="true"` 走滚入）。写序约定：调用方
 * 先写 `roll` 再写 `text`，标记由随后的 text 同步一次性消费。
 */
class QuickForgeToolMarquee extends customElementBase {
  private controller: ToolMarqueeController | undefined
  private resizeObserver: ResizeObserver | undefined
  private ready = false
  /** 本次 text 同步是否整行滚入（roll attribute 的消费位，默认滚入）。 */
  private rollOnChange = true

  static get observedAttributes() {
    return ['text', 'running', 'roll']
  }

  connectedCallback() {
    const views = this.marqueeViews()
    // 新控制器始终从第一组视图接管；重连前可能停在第二组，先归一化可见位。
    views[0].el.style.visibility = ''
    // 非当前视图整体对辅助技术隐藏（瞬态滚入内容不重复播报）。
    ;(views[1].el as HTMLElement).setAttribute('aria-hidden', 'true')
    this.controller = new ToolMarqueeController({
      views,
      getClientWidth: () => this.clientWidth,
    }, marqueeEnv)
    this.ready = true
    // 断开期间残留的意图标记不复用（重连后第一帧按默认整行滚入重新判断）。
    this.rollOnChange = true
    if (typeof ResizeObserver === 'function') {
      // 对话列宽变化时在下一帧重新测量并重建动画。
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
    // 消费本次意图标记（标记每次同步只用一次，避免残留到下一次行切换）。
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

/** React 版耗时徽标：仍是 quickforge-elapsed-time 自定义元素（attribute 传参）。 */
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

/** React 版 subagent 跑马灯：仍是 quickforge-tool-marquee 自定义元素（attribute 传参）。 */
export function renderToolMarquee(text: string, ariaLabel: string, className: string) {
  return createElement('quickforge-tool-marquee', {
    class: className,
    text,
    running: 'true',
    'aria-label': ariaLabel,
  })
}

// ---------------------------------------------------------------------------
// 图标 / 状态（原内联 SVG 逐字转为 JSX，仅属性名驼峰化）
// ---------------------------------------------------------------------------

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

/** 折叠摘要行右侧的旋转箭头（group-open/tool:rotate-90 与原模板一致）。 */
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

// ---------------------------------------------------------------------------
// diff 渲染（契约不变：两列网格、display:contents 行、单智能行号列）
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 操作按钮：终止命令 / 预览产物（window CustomEvent 桥接保持不变）
// ---------------------------------------------------------------------------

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

// 工具卡片预览桥接：点击预览按钮 → 经 ui-store 请求信号 →
// App.tsx 订阅 → 复用现有预览逻辑（与 React ChatSurface 树外组件共享同一入口，
// 原 window CustomEvent 桥已由 useUIStore.requestArtifactPreview 替代）。
type PreviewableArtifact = {
  path: string
  kind?: ArtifactKind
}

function previewableArtifact(path: string, kind?: string): PreviewableArtifact | undefined {
  const normalizedKind = kind === 'html' || kind === 'image' || kind === 'markdown' || kind === 'code' || kind === 'unknown'
    ? kind
    : undefined
  return isPresentationPath(path) || artifactPreviewMode(path, normalizedKind) ? { path, kind: normalizedKind } : undefined
}

/** read_file 摘要点击预览的绝对路径护栏（兼容 / 与 \ 分隔符、盘符与 ~ 前缀）。 */
function isNonWorkspaceClickablePath(path: string) {
  return path.startsWith('~') || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(path)
}

// 从工具参数中解析出可展示的单文件（write_file / edit_file / read_file）。
// present_files 是逐文件入口，由 renderPresentedFilesSummary 各自判定可预览性。
// read_file 的 path 可能是工作区外的绝对路径（如 ~/.claude/CLAUDE.md、盘符路径）：
// 预览链路（App.tsx openArtifactPreview → 工作区文件 API）只认工作区内路径——
// 工作区外绝对路径会被服务端 403 拒绝，`~` 前缀也不会被展开；渲染层拿不到
// 工作区根目录、无法区分「工作区内绝对路径」，故绝对路径一律视为不可预览。
function resolvePreviewableArtifact(toolName: string, params: Record<string, unknown> | undefined): PreviewableArtifact | undefined {
  const path = params && 'path' in params && typeof params.path === 'string' ? params.path : ''
  if (toolName === 'write_file' || toolName === 'edit_file') {
    return path ? previewableArtifact(path) : undefined
  }
  if (toolName === 'read_file') {
    if (!path || isNonWorkspaceClickablePath(path)) return undefined
    return previewableArtifact(path)
  }
  return undefined
}

/** 预览点击桥接：预览按钮与摘要行文件图标共用同一入口——先
 * preventDefault + stopPropagation 阻断 summary 的 details 折叠开关，
 * 再经 ui-store 请求信号转发给 App.tsx 的 openArtifactPreview。 */
function previewArtifactClickHandler(artifact: PreviewableArtifact) {
  return (event: { preventDefault(): void; stopPropagation(): void }) => {
    event.preventDefault()
    event.stopPropagation()
    useUIStore.getState().requestArtifactPreview(artifact.path, artifact.kind)
  }
}

type PresentedFileEntry = {
  path: string
  kind?: string
}

/** present_files 的 files 参数归一化：兼容字符串与 { path, kind } 两种写法。 */
function presentedFileEntries(params: Record<string, unknown> | undefined): PresentedFileEntry[] {
  const files = params && Array.isArray(params.files) ? params.files : []
  return files
    .map((item): PresentedFileEntry | undefined => {
      if (typeof item === 'string') return item ? { path: item } : undefined
      if (!isRecord(item) || typeof item.path !== 'string' || !item.path) return undefined
      return { path: item.path, kind: typeof item.kind === 'string' ? item.kind : undefined }
    })
    .filter((entry): entry is PresentedFileEntry => Boolean(entry))
}

// present_files 摘要区的文件元素：与 write_file / edit_file / read_file 同一套
// 「文件类型图标 + 仅文件名」元素，逐文件各成一个可点入口（hover 时文件名出下划线），
// 取代原先动作区右上角的眼睛（预览）按钮——那个按钮只能预览其中一个默认文件，
// 而展示出来的每个文件都值得直接点击跳转；文件名下划线也比眼睛图标更直白。
// 与 renderToolFileSummary 相同的 HTML 约束：元素恒为静态 span（无 role / tabindex，
// 不进 tab 序列），仅在可预览时挂 click，经 previewArtifactClickHandler 阻断
// summary 折叠后发起 ui-store 预览请求；不可预览（含工作区外绝对路径）时纯静态。
export function renderPresentedFilesSummary(params: Record<string, unknown> | undefined) {
  const entries = presentedFileEntries(params)
  if (!entries.length) return null
  return (
    <>
      {entries.map((entry, index) => {
        const artifact = isNonWorkspaceClickablePath(entry.path)
          ? undefined
          : previewableArtifact(entry.path, entry.kind)
        const content = (
          <>
            <FileIcon path={entry.path} className="size-3.5 shrink-0" />
            <span className={`quickforge-command-summary${artifact ? ' underline-offset-4 hover:underline' : ''}`}>{artifactFileName(entry.path)}</span>
          </>
        )
        const className = 'quickforge-tool-file-summary inline-flex min-w-0 max-w-full items-center gap-1'
        return (
          <Fragment key={`${index}:${entry.path}`}>
            {index > 0 ? ', ' : null}
            {artifact
              ? (
                  <span
                    className={`${className} cursor-pointer`}
                    title={entry.path}
                    onClick={previewArtifactClickHandler(artifact)}
                  >{content}</span>
                )
              : <span className={className} title={entry.path}>{content}</span>}
          </Fragment>
        )
      })}
    </>
  )
}

// write_file / edit_file / read_file 摘要区的文件元素：与工作区文件管理同源的 Material
// 文件类型图标 + 仅文件名（basename，兼容 / 与 \ 分隔符）作为一个整体渲染，
// 可见文本不含目录与完整路径；hover title 保留完整路径（信息不丢失）。
// HTML 规范禁止 <summary> 内嵌交互元素（button / a 等，Chrome DevTools 会报 a11y
// 警告），但普通元素挂 click 不在禁止之列：路径可预览（resolvePreviewableArtifact
// 有值）时文件元素仍是静态 span（无 role / tabindex、不进 tab 序列），仅挂 click——
// 复用 previewArtifactClickHandler（阻断 summary 折叠后发起 ui-store 预览请求），
// 点击文件名即预览（本工具唯一的预览入口，右侧不再渲染眼睛按钮去重）；hover 反馈
// 克制为仅 basename 文本下划线（underline-offset-4，对齐 MarkdownReader 链接模式），
// 颜色与透明度保持不变；不可预览时纯静态、不可点击。
export function renderToolFileSummary(toolName: 'write_file' | 'edit_file' | 'read_file', params: Record<string, unknown> | undefined) {
  const path = params && typeof params.path === 'string' && params.path ? params.path : ''
  if (!path) return null
  const artifact = resolvePreviewableArtifact(toolName, params)
  const content = (
    <>
      <FileIcon path={path} className="size-3.5 shrink-0" />
      <span className={`quickforge-command-summary${artifact ? ' underline-offset-4 hover:underline' : ''}`}>{artifactFileName(path)}</span>
    </>
  )
  const className = 'quickforge-tool-file-summary inline-flex min-w-0 max-w-full items-center gap-1'
  if (!artifact) {
    return <span className={className} title={path}>{content}</span>
  }
  return (
    <span
      className={`${className} cursor-pointer`}
      title={path}
      onClick={previewArtifactClickHandler(artifact)}
    >{content}</span>
  )
}

// ---------------------------------------------------------------------------
// 折叠状态随 React 实例保存，主聊天 / side chat / Inspector 不共享交互状态；
// 用户手动开合按 toolCall id 记入模块级记忆（上限 100 条，最旧先淘汰），
// remount（流式消息迁入历史列表、分页窗口重建）后初始值优先取记忆——
// 对齐旧 local-tools.ts 的 rememberToolDetailsOpen 语义。
// ---------------------------------------------------------------------------

/** toolCall id → 手动开合记忆；导出仅供测试直接驱动与清理。 */
export const toolDetailsOpenMemory = new Map<string, boolean>()
const MAX_TOOL_DETAILS_OPEN_MEMORY_ENTRIES = 100

// ToolMessage 每次 render 后把 toolCall 桥接数据同步到 .qf-tool-message 根节点；
// ToolDetails 从最近的宿主节点读取 toolCall id 作为记忆 key（旧版
// runtimeIdsFromDetails 的 DOM 等价物）。子组件 effect 先于宿主 effect 执行，
// 挂载当次 commit 可能还读不到 key，因此恢复记忆的 effect 不带依赖、在
// key 可用前每次 render 重试。
type ToolDetailsHostElement = HTMLElement & { toolCall?: { id?: string } }

function toolDetailsStateKey(element: HTMLDetailsElement | null, explicitStateKey?: string): string {
  // 嵌套在工具卡内的页面级 details（如 run_workflow 的步骤行）与外层卡共用
  // `.qf-tool-message` 宿主；显式 key 用来隔离两层的开合记忆。
  if (explicitStateKey !== undefined) return explicitStateKey
  const host = element?.closest('.qf-tool-message') as ToolDetailsHostElement | null
  return host?.toolCall?.id || ''
}

/** 记录一次手动开合；重复 touch 刷新 LRU 位置，超限时淘汰最旧条目。 */
export function rememberToolDetailsOpen(key: string, open: boolean) {
  if (!key) return
  if (!toolDetailsOpenMemory.has(key) && toolDetailsOpenMemory.size >= MAX_TOOL_DETAILS_OPEN_MEMORY_ENTRIES) {
    const oldestKey = toolDetailsOpenMemory.keys().next().value
    if (oldestKey) toolDetailsOpenMemory.delete(oldestKey)
  }
  toolDetailsOpenMemory.delete(key)
  toolDetailsOpenMemory.set(key, open)
}

type ToolDetailsProps = Omit<ComponentProps<'details'>, 'open' | 'onToggle'> & {
  initiallyOpen: boolean
  /** 显式开合记忆 key；缺省回退最近 `.qf-tool-message` 的 toolCall id，空字符串表示不记忆。 */
  stateKey?: string
  /**
   * 摘要行：始终渲染。折叠头不能跟着正文一起消失，否则卡片整张是空的、
   * 也没法点开。原先摘要作为普通子节点传入，改成本属性后 `<details>` 里
   * 永远只有「summary + （展开时的）children」。
   */
  summary: ReactNode
  /**
   * 详情正文：只在展开时才生成。折叠着的工具卡不再为几千行日志预先建好
   * 页面节点——这是「摘要常驻、详情按需」的落点。所有渲染器共用这一个
   * 开关，不各自实现条件渲染（否则开合记忆和装饰层契约要逐个对齐）。
   */
  children?: ReactNode
}

/**
 * 开合状态的共享通道。本地工具卡的面板是 `<details>` 的**兄弟**节点
 * （标题行要按内容收缩、终止按钮紧跟摘要，面板不能被 details 包住），
 * 所以状态得提到两者共同的父级：`ToolDetailsProvider` 持有，`<details>`
 * 和 `ToolPanel` 从同一处读。
 */
const ToolOpenContext = createContext<ReturnType<typeof useToolOpenState> | null>(null)

/**
 * 开合状态的唯一实现：初值同步查记忆，之后由 effect 兜底重试。
 *
 * 同步查记忆是必要的：正文改成「打开才生成」后，如果等 effect 再恢复记忆，
 * 「上次打开」的卡会先以收起态画一帧、下一帧才长出正文。记忆 key 由
 * stateKey 显式给定时这里就能命中；只能从 DOM 读 key 的情况仍走 effect
 * 重试（会有一帧收起，与改动前一致）。
 *
 * `enabled=false` 时是一份空状态：`ToolDetails` 渲染在 Provider 内时状态由
 * 外壳持有，本地这份不能再去读 DOM 记忆——两个 ref 指向同一个节点，会
 * 各读各的、互相覆盖。
 */
function useToolOpenState(initiallyOpen: boolean, stateKey: string | undefined, enabled = true) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null)
  // 记忆已经用上（用户手动切换过，或下面的重试 effect 命中过）：之后不再查。
  // 只在事件回调和 effect 里写，渲染期不碰。
  const memoryAppliedRef = useRef(false)

  // 初值同步查记忆。只读模块级 Map、不写任何 ref：渲染期不能产生副作用
  // （StrictMode 下渲染会跑两遍），所以「这次是用哪个 key 命中的」记成常量，
  // 由下面的 effect 据此判断还要不要重试。
  const syncMemoryHit = enabled && stateKey !== undefined && toolDetailsOpenMemory.has(stateKey)
  const [open, setOpen] = useState(() => {
    if (!enabled) return initiallyOpen
    const remembered = stateKey === undefined ? undefined : toolDetailsOpenMemory.get(stateKey)
    return remembered === undefined ? initiallyOpen : remembered
  })

  // remount 后优先取记忆（无记忆时保持 initiallyOpen）；用户已手动 toggle
  // 则不再覆盖本次会话内的最新操作。effect 保持无依赖：子组件 effect 先于
  // 宿主桥接 effect 执行，key 可能到下一次 commit 才可读，需重试到成功。
  // 首帧已靠 stateKey 同步命中的不用再查。
  // eslint-disable-next-line react-hooks/exhaustive-deps -- memoryAppliedRef guards the retry loop; setOpen fires at most once.
  useEffect(() => {
    if (!enabled || memoryAppliedRef.current || syncMemoryHit) return
    const remembered = toolDetailsOpenMemory.get(toolDetailsStateKey(detailsRef.current, stateKey))
    if (remembered === undefined) return
    memoryAppliedRef.current = true
    setOpen(remembered)
  })

  return { detailsRef, memoryAppliedRef, open, setOpen }
}

/** 本地工具卡的外壳：持有开合状态，供 `<details>` 与兄弟面板共用。 */
export function ToolDetailsProvider({ initiallyOpen, stateKey, children }: {
  initiallyOpen: boolean
  stateKey?: string
  children: ReactNode
}) {
  const state = useToolOpenState(initiallyOpen, stateKey)
  return <ToolOpenContext.Provider value={state}>{children}</ToolOpenContext.Provider>
}

/** 兄弟面板：收起时不生成。必须渲染在 ToolDetailsProvider 内。 */
export function ToolPanel({ children }: { children: ReactNode }) {
  const state = useContext(ToolOpenContext)
  if (!state) throw new Error('ToolPanel must be rendered inside a ToolDetailsProvider')
  return state.open ? <>{children}</> : null
}

/**
 * 开合 + 记忆 + 切换回调：`<details>` 元素需要的全部状态。
 * `state` 给定时用外壳的（Provider 内），否则本地持有。
 */
function useToolDetailsState(initiallyOpen: boolean, stateKey: string | undefined, state?: ReturnType<typeof useToolOpenState>) {
  const local = useToolOpenState(initiallyOpen, stateKey, state === undefined)
  const { detailsRef, memoryAppliedRef, open, setOpen } = state ?? local
  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    // 只记录用户手动开合（React 重设 open 属性触发的 toggle 写回同值，无副作用）。
    rememberToolDetailsOpen(toolDetailsStateKey(event.currentTarget, stateKey), event.currentTarget.open)
    memoryAppliedRef.current = true
    setOpen(event.currentTarget.open)
  }
  return { detailsRef, onToggle, open }
}

/**
 * 独立使用的折叠卡：自己持有开合状态，直接返回 `<details>`。
 * 不读 context——它不渲染在 Provider 里，多查一次只会让脱离渲染器的
 * 调用方（测试直接调函数）拿到 null。
 */
export function ToolDetails({ initiallyOpen, stateKey, summary, children, ...props }: ToolDetailsProps) {
  const { detailsRef, onToggle, open } = useToolDetailsState(initiallyOpen, stateKey)
  return (
    <details {...props} ref={detailsRef} open={open} onToggle={onToggle}>
      {summary}
      {open ? children : null}
    </details>
  )
}

/**
 * 渲染在 ToolDetailsProvider 内的折叠头：状态来自外壳，兄弟面板 ToolPanel
 * 读的是同一份，所以「打开才生成」对两者同时成立。
 */
export function ToolDetailsBound({ initiallyOpen, stateKey, summary, children, ...props }: ToolDetailsProps) {
  const state = useContext(ToolOpenContext)
  if (!state) throw new Error('ToolDetailsBound must be rendered inside a ToolDetailsProvider')
  const { detailsRef, onToggle, open } = useToolDetailsState(initiallyOpen, stateKey, state)
  return (
    <details {...props} ref={detailsRef} open={open} onToggle={onToggle}>
      {summary}
      {open ? children : null}
    </details>
  )
}

// ---------------------------------------------------------------------------
// 代码与日志：纯 React DOM，保留复制、滚动与原有轻量边框；代码用聊天侧
// CodeBlock.tsx 同一套轻量高亮（qf-hl-* token class）。复制按钮按旧 pi
// `<code-block>` 模板复刻（`<copy-button title="${L('Copy code')}" .showText=${!0}>`）：
// title/aria-label 恒为 `Copy code`（不随 copied 切换）、复制后追加可见
// `Copied!` 文本、2000ms 复位，与聊天侧 CodeBlock 标题栏按钮同一形态
// （工具卡旧版即无“在终端运行”按钮与 SVG/Mermaid 预览菜单，这里同样不渲染）。
// ---------------------------------------------------------------------------

/** 与聊天 CodeBlock 一致的复制反馈时长（copied 状态保持 2000ms，同旧版 mini-lit copy-button）。 */
const TOOL_CODE_COPY_FEEDBACK_MS = 2000

function ToolCodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), TOOL_CODE_COPY_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copied])

  // 与 CodeBlock 一致：plain 段渲染为裸文本节点，pre>code 文本保持逐字，
  // 复制按钮绑定的始终是原始 code 而非高亮 span。
  const highlightSegments = useMemo(() => highlightCode(code, language), [code, language])
  // 旧 `<copy-button>` 的 title 只在构造时取一次、`render()` 原样再用，code-block
  // 模板传的是 `L('Copy code')`；反馈只靠「图标换对勾 + 追加可见 `Copied!`」承载。
  const copyLabel = t('copyCode')

  return (
    <div className="qf-code-block block rounded-lg border border-border overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1">
        <span className="text-xs text-muted-foreground font-mono">{language}</span>
        <button
          type="button"
          data-qf-action="copy-code"
          className={`pointer-events-auto inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground${copied ? ' h-7 gap-1 px-1.5 text-xs text-emerald-600 hover:text-emerald-600' : ' size-7'}`}
          title={copyLabel}
          aria-label={copyLabel}
          onClick={() => { void copyTextToClipboard(code).then(() => setCopied(true)).catch(() => {}) }}
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? <span>{t('copiedBang')}</span> : null}
        </button>
      </div>
      <div className="overflow-auto max-h-96">
        <pre className="!bg-transparent !border-0 !rounded-none m-0 px-4 pb-4 text-xs text-foreground font-mono"><code className={`language-${language}`}>{highlightSegments.map((segment, index) => (
          segment.token === 'plain'
            ? segment.text
            : <span key={index} className={HIGHLIGHT_TOKEN_CLASSES[segment.token]}>{segment.text}</span>
        ))}</code></pre>
      </div>
    </div>
  )
}

export function renderCodeBlock(code: string, language = 'text') {
  return <ToolCodeBlock code={code} language={language} />
}

/**
 * 旧 pi-web-ui `<console-block>` 的复制反馈时长 1500ms（`console-block.copy()`
 * 的 `setTimeout(...,1500)`），与代码块 copy-button 的 2000ms 不是同一条路径。
 */
const CONSOLE_COPY_FEEDBACK_MS = 1500

/**
 * 命令输出的复制入口 —— 旧 `<console-block>` 标题栏按钮的 React 复刻：title /
 * aria-label 恒为 `Copy output`（旧实现只换图标 + 显示可见文本，不切换 title），
 * 复制成功后显示 `Copied!` 并在 1500ms 后复位。
 */
function ConsoleCopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)
  const label = t('copyOutput')

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), CONSOLE_COPY_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      data-qf-action="copy-console-output"
      className={`pointer-events-auto inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground${copied ? ' h-7 gap-1 px-1.5 text-xs text-emerald-600 hover:text-emerald-600' : ' size-7'}`}
      title={label}
      aria-label={label}
      onClick={() => { void copyTextToClipboard(content).then(() => setCopied(true)).catch(() => {}) }}
    >
      {copied ? <Check size={16} /> : <Copy size={16} />}
      {copied ? <span>{t('copiedBang')}</span> : null}
    </button>
  )
}

/**
 * 旧 `<console-block>.updated()`（pi-web-ui 产物下标 ≈3145900）：
 * `let e=this.querySelector('.console-scroll'); e&&(e.scrollTop=e.scrollHeight)`
 * —— **每次更新无条件置底，不区分用户手动上滑**（旧缺陷：用户上滑读历史时
 * 新输出会把人拽回底部）。按「与移除前一致优先」原样保留并登记，不做
 * 手动上滑检测（那是新增行为，不是旧语义）。
 *
 * React 等价物：无依赖数组的 `useEffect` 在每次 commit 后执行，对应 lit
 * `updated()` 的「每次渲染后」时机；滚动容器沿用本实现既有的
 * `<pre class="max-h-96 overflow-auto …">`（旧 `.console-scroll` 是零 CSS 规则
 * 的 JS 钩子类名，见 fix-w11 分片 §2.2）。
 */
function syncConsoleScrollFades(element: HTMLElement) {
  const dataset = element.dataset
  // Read geometry once, before any scrollTop write, so the fade update never
  // runs between a layout-invalidating write and a forced synchronous read.
  const scrollWidth = element.scrollWidth
  const clientWidth = element.clientWidth
  const scrollLeft = element.scrollLeft
  const overflow = scrollWidth - clientWidth > 1
  const overflowStart = overflow && scrollLeft > 1 ? 'true' : 'false'
  const overflowEnd = overflow && scrollLeft + clientWidth < scrollWidth - 1 ? 'true' : 'false'
  if (dataset.overflowStart !== overflowStart) dataset.overflowStart = overflowStart
  if (dataset.overflowEnd !== overflowEnd) dataset.overflowEnd = overflowEnd
}

function ConsoleScrollArea({ content }: { content: string }) {
  const scrollRef = useRef<HTMLPreElement | null>(null)

  // 故意不给依赖数组：每次渲染后都置底 = 旧 `updated()` 的触发次数语义。
  // 溢出提示只改 data 属性，不用 mask 裁切文字，H5 上仍能滑到完整内容。
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    // 先量后写：垂直置底不影响水平溢出状态，fade 判定可以安全提前。
    const scrollHeight = element.scrollHeight
    syncConsoleScrollFades(element)
    element.scrollTop = scrollHeight
  })

  return (
    <pre
      ref={scrollRef}
      className="qf-console-scroll max-h-96 w-full max-w-full min-w-0 overflow-auto p-3"
      data-overflow-start="false"
      data-overflow-end="false"
      onScroll={(event) => syncConsoleScrollFades(event.currentTarget)}
    >{content}</pre>
  )
}

// 查看命令日志的窗口事件：工具卡与后台命令浮层都通过它把「打开日志」交给
// App.tsx（那里才有 requestWorkspaceInspector），避免渲染器直接依赖面板状态。
export const VIEW_COMMAND_LOG_EVENT = 'quickforge:view-command-log'

export type CommandLogRequest = {
  sessionId?: string
  outputFile?: string
  command?: string
}

export function dispatchViewCommandLog(request: CommandLogRequest) {
  if (!request.sessionId || !request.outputFile) return
  window.dispatchEvent(new CustomEvent(VIEW_COMMAND_LOG_EVENT, {
    detail: {
      sessionId: request.sessionId,
      path: request.outputFile,
      label: request.command,
    },
  }))
}

/**
 * console 块标题栏的「查看完整日志」入口。
 *
 * 只在 details 同时带 sessionId 与 outputFile 时才出现（即真的产生了命令日志）；
 * 其余场景返回 null，标题栏保持原有的「标签 + 复制」结构。
 */
function ViewCommandLogButton({ log }: { log: CommandLogRequest }) {
  const label = t('viewCommandLog')
  return (
    <button
      type="button"
      data-qf-action="view-command-log"
      className="pointer-events-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dispatchViewCommandLog(log)
      }}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8" />
        <path d="M8 17h5" />
      </svg>
    </button>
  )
}

export function renderConsoleBlock(content: string, variant: 'default' | 'error', log?: CommandLogRequest) {
  const logRequest = log && log.sessionId && log.outputFile ? log : undefined
  return (
    <div className={`qf-console-block w-full max-w-full min-w-0 overflow-hidden rounded-md border font-mono text-xs ${variant === 'error' ? 'border-destructive/50 bg-destructive/10 text-destructive' : 'border-border bg-muted/30 text-foreground'}`}>
      {/* 旧 `<console-block>` 的标题栏（`L('console')` 标签左、复制按钮右），
          结构与本文件 ToolCodeBlock 的标题栏同构。 */}
      <div className="flex items-center justify-between gap-2 px-3 py-1">
        <span className="text-muted-foreground">{t('consoleBlockLabel')}</span>
        <span className="flex items-center gap-1">
          {logRequest ? <ViewCommandLogButton log={logRequest} /> : null}
          <ConsoleCopyButton content={content} />
        </span>
      </div>
      <ConsoleScrollArea content={content} />
    </div>
  )
}

/** 渲染器共用的详细模式判断（输入/输出/原始 JSON 仅 detailed 模式展示）。 */
export function toolDisplayDetailed() {
  return getCachedToolDisplaySettings().toolDisplayMode === 'detailed'
}
