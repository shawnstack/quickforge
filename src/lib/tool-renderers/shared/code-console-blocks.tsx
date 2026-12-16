/* eslint-disable react-refresh/only-export-components -- exports React node factories and command-log event helpers. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { t } from '@/lib/i18n'
import { HIGHLIGHT_TOKEN_CLASSES, highlightCode } from '@/lib/code-highlight'
import { copyTextToClipboard } from '@/lib/message-utils'

const TOOL_CODE_COPY_FEEDBACK_MS = 2000

function ToolCodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), TOOL_CODE_COPY_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const highlightSegments = useMemo(() => highlightCode(code, language), [code, language])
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

const CONSOLE_COPY_FEEDBACK_MS = 1500

/** 命令输出标题栏复制按钮：复制成功后展示 Copied! 并在 1500ms 后复位，保持 title/aria-label 恒定。 */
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

/** 同步控制台横向溢出渐隐标记，仅在值变化时写 dataset 以避免无效 DOM 写入。 */
function syncConsoleScrollFades(element: HTMLElement) {
  const dataset = element.dataset
  const scrollWidth = element.scrollWidth
  const clientWidth = element.clientWidth
  const scrollLeft = element.scrollLeft
  const overflow = scrollWidth - clientWidth > 1
  const overflowStart = overflow && scrollLeft > 1 ? 'true' : 'false'
  const overflowEnd = overflow && scrollLeft + clientWidth < scrollWidth - 1 ? 'true' : 'false'
  if (dataset.overflowStart !== overflowStart) dataset.overflowStart = overflowStart
  if (dataset.overflowEnd !== overflowEnd) dataset.overflowEnd = overflowEnd
}

const CONSOLE_STICK_TO_BOTTOM_THRESHOLD_PX = 24

/** 判断滚动容器是否仍处于底部附近，用于在流式输出期间尊重用户手动上滚回看。 */
function isConsoleNearBottom(element: HTMLElement) {
  if (element.clientHeight <= 0) return true
  return element.scrollHeight - element.scrollTop - element.clientHeight <= CONSOLE_STICK_TO_BOTTOM_THRESHOLD_PX
}

/** 控制台输出滚动区：仅在用户仍贴底且内容更新时跟随置底，手动上滚回看时不再强拽回底部。 */
function ConsoleScrollArea({ content }: { content: string }) {
  const scrollRef = useRef<HTMLPreElement | null>(null)
  const stickToBottomRef = useRef(true)

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const scrollHeight = element.scrollHeight
    syncConsoleScrollFades(element)
    if (stickToBottomRef.current) {
      element.scrollTop = scrollHeight
    }
  }, [content])

  return (
    <pre
      ref={scrollRef}
      className="qf-console-scroll max-h-96 w-full max-w-full min-w-0 overflow-auto p-3"
      data-overflow-start="false"
      data-overflow-end="false"
      onScroll={(event) => {
        const element = event.currentTarget
        syncConsoleScrollFades(element)
        stickToBottomRef.current = isConsoleNearBottom(element)
      }}
    >{content}</pre>
  )
}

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

/** console 块标题栏的「查看完整日志」入口，仅在 details 同时带 sessionId 与 outputFile 时渲染。 */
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

/** 渲染命令输出控制台块，包含标签、可选查看日志按钮、复制按钮与智能贴底滚动区。 */
export function renderConsoleBlock(content: string, variant: 'default' | 'error', log?: CommandLogRequest) {
  const logRequest = log && log.sessionId && log.outputFile ? log : undefined
  const isError = variant === 'error'
  return (
    <div
      data-variant={variant}
      className={`qf-console-block w-full max-w-full min-w-0 overflow-hidden rounded-lg border font-mono text-xs bg-muted/30 text-foreground ${isError ? 'border-destructive/50' : 'border-border'}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1">
        <span className="inline-flex items-center gap-1.5">
          {isError ? <span className="inline-block size-1.5 shrink-0 rounded-full bg-destructive opacity-80" aria-hidden="true" /> : null}
          <span className={isError ? 'text-destructive' : 'text-muted-foreground'}>{t('consoleBlockLabel')}</span>
        </span>
        <span className="flex items-center gap-1">
          {logRequest ? <ViewCommandLogButton log={logRequest} /> : null}
          <ConsoleCopyButton content={content} />
        </span>
      </div>
      <ConsoleScrollArea content={content} />
    </div>
  )
}
