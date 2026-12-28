import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy } from 'lucide-react'
import { t } from '@/lib/i18n'
import { copyTextToClipboard } from '@/lib/message-utils'
import { dispatchViewCommandLog, type CommandLogRequest } from './code-console-blocks'

export const COMMAND_POPOVER_SHOW_DELAY_MS = 400
export const COMMAND_POPOVER_HIDE_DELAY_MS = 120
const COMMAND_POPOVER_COPY_FEEDBACK_MS = 1500
const COMMAND_POPOVER_VIEWPORT_PADDING_PX = 12
const COMMAND_POPOVER_GAP_PX = 6
const COMMAND_POPOVER_HOVER_MEDIA = '(hover: hover) and (pointer: fine)'

export type CommandPopoverMeta = {
  cwd?: string
  exitCode?: number
  durationMs?: number
  log?: CommandLogRequest
}

export type CommandSummaryProps = {
  /** 行内摘要节点（原来的 rawSummary）。 */
  children: ReactNode
  /** 悬停浮层正文：完整命令或参数原文；为空则不渲染浮层，退回原生 title。 */
  body?: string
  /** 浮层标题，默认是工具名。 */
  title?: string
  variant?: 'default' | 'error'
  meta?: CommandPopoverMeta
}

function formatPopoverDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  const seconds = ms / 1000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.floor(seconds % 60).toString().padStart(2, '0')
  return `${minutes}m ${rest}s`
}

const hoverMediaListeners = new Set<() => void>()
let hoverMediaSubscribed = false

/** 订阅 hover 能力：粗指针/触屏下不启用自定义浮层（hover 语义不成立），退回原生 title。 */
function subscribeHoverCapable(onChange: () => void) {
  hoverMediaListeners.add(onChange)
  if (!hoverMediaSubscribed && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    hoverMediaSubscribed = true
    window.matchMedia(COMMAND_POPOVER_HOVER_MEDIA).addEventListener('change', () => {
      for (const listener of hoverMediaListeners) listener()
    })
  }
  return () => {
    hoverMediaListeners.delete(onChange)
  }
}

function getHoverCapableSnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia(COMMAND_POPOVER_HOVER_MEDIA).matches
}

function getHoverCapableServerSnapshot() {
  return true
}

/** 复制按钮：成功后 1500ms 内显示「已复制！」，title/aria-label 恒定。 */
function PopoverCopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false)
  const label = t('copyCommand')

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COMMAND_POPOVER_COPY_FEEDBACK_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      data-qf-action="copy-command"
      data-copied={copied ? 'true' : undefined}
      className="quickforge-command-popover-action"
      title={label}
      aria-label={label}
      onClick={() => { void copyTextToClipboard(content).then(() => setCopied(true)).catch(() => {}) }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? <span>{t('copiedBang')}</span> : null}
    </button>
  )
}

/**
 * 工具行摘要 + 悬停浮层。浮层挂在 body 上（portal + fixed），悬停 400ms 后在行下方弹出，
 * 鼠标可以移进浮层滚动、选中、复制；离开行与浮层 120ms 后收起，Esc 立即收起。
 */
export function CommandSummary({ children, body, title, variant = 'default', meta }: CommandSummaryProps) {
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const showTimerRef = useRef<number | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<'bottom' | 'top'>('bottom')
  const [position, setPosition] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 })
  const hoverCapable = useSyncExternalStore(subscribeHoverCapable, getHoverCapableSnapshot, getHoverCapableServerSnapshot)
  const popoverId = useId()

  const clearShowTimer = useCallback(() => {
    if (showTimerRef.current === null) return
    window.clearTimeout(showTimerRef.current)
    showTimerRef.current = null
  }, [])
  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current === null) return
    window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = null
  }, [])

  const hide = useCallback(() => {
    clearShowTimer()
    clearHideTimer()
    setOpen(false)
  }, [clearHideTimer, clearShowTimer])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide()
    }
    const handleScroll = (event: Event) => {
      if (popoverRef.current?.contains(event.target as Node)) return
      hide()
    }
    const handleResize = () => hide()
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  }, [hide, open])

  useEffect(() => () => {
    clearShowTimer()
    clearHideTimer()
  }, [clearHideTimer, clearShowTimer])

  const scheduleShow = useCallback(() => {
    clearHideTimer()
    if (showTimerRef.current !== null) return
    showTimerRef.current = window.setTimeout(() => {
      showTimerRef.current = null
      setOpen(true)
    }, COMMAND_POPOVER_SHOW_DELAY_MS)
  }, [clearHideTimer])

  const scheduleHide = useCallback(() => {
    clearShowTimer()
    if (hideTimerRef.current !== null) return
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      setOpen(false)
    }, COMMAND_POPOVER_HIDE_DELAY_MS)
  }, [clearShowTimer])

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !popoverRef.current) return
    const anchor = anchorRef.current.getBoundingClientRect()
    const popover = popoverRef.current.getBoundingClientRect()
    const width = popover.width || 0
    const height = popover.height || 0
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    let left = anchor.left
    left = Math.min(Math.max(COMMAND_POPOVER_VIEWPORT_PADDING_PX, left), Math.max(COMMAND_POPOVER_VIEWPORT_PADDING_PX, viewportWidth - width - COMMAND_POPOVER_VIEWPORT_PADDING_PX))
    let nextPlacement: 'bottom' | 'top' = 'bottom'
    let top = anchor.bottom + COMMAND_POPOVER_GAP_PX
    if (top + height > viewportHeight - COMMAND_POPOVER_VIEWPORT_PADDING_PX) {
      nextPlacement = 'top'
      top = anchor.top - height - COMMAND_POPOVER_GAP_PX
    }
    top = Math.max(COMMAND_POPOVER_VIEWPORT_PADDING_PX, top)
    setPlacement(nextPlacement)
    setPosition({ left, top })
  }, [open, body, meta])

  useEffect(() => {
    const summary = anchorRef.current?.closest('summary') ?? anchorRef.current
    if (!summary) return
    const handleFocus = () => scheduleShow()
    const handleBlur = () => scheduleHide()
    summary.addEventListener('focus', handleFocus)
    summary.addEventListener('blur', handleBlur)
    return () => {
      summary.removeEventListener('focus', handleFocus)
      summary.removeEventListener('blur', handleBlur)
    }
  }, [scheduleHide, scheduleShow])

  const showPopover = open && Boolean(body) && hoverCapable
  const fallbackTitle = !hoverCapable && body ? body : undefined
  const durationLabel = meta?.durationMs !== undefined ? formatPopoverDuration(meta.durationMs) : ''
  const logRequest = meta?.log && meta.log.sessionId && meta.log.outputFile ? meta.log : undefined
  const showMeta = Boolean(meta && (meta.cwd || meta.exitCode !== undefined || durationLabel || logRequest))

  return (
    <>
      <span
        ref={anchorRef}
        className="quickforge-command-summary"
        title={fallbackTitle}
        aria-describedby={showPopover ? popoverId : undefined}
        onPointerEnter={scheduleShow}
        onPointerLeave={scheduleHide}
      >
        {children}
      </span>
      {showPopover ? createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          role="tooltip"
          data-placement={placement}
          data-variant={variant}
          className="quickforge-command-popover"
          style={{ left: position.left, top: position.top }}
          onPointerEnter={clearHideTimer}
          onPointerLeave={scheduleHide}
        >
          <div className="quickforge-command-popover-head">
            <span className="quickforge-command-popover-title">{title}</span>
            <span className="quickforge-command-popover-actions">
              <PopoverCopyButton content={body!} />
            </span>
          </div>
          <pre className="quickforge-command-popover-body">{body}</pre>
          {showMeta ? (
            <div className="quickforge-command-popover-meta">
              {meta!.cwd ? <span className="quickforge-command-popover-cwd">{meta!.cwd}</span> : null}
              {meta!.exitCode !== undefined ? <span>{t('commandPopoverExitCode', { code: String(meta!.exitCode) })}</span> : null}
              {durationLabel ? <span>{durationLabel}</span> : null}
              {logRequest ? (
                <button
                  type="button"
                  className="quickforge-command-popover-link"
                  onClick={() => {
                    dispatchViewCommandLog(logRequest)
                    hide()
                  }}
                >
                  {t('viewCommandLog')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </>
  )
}
