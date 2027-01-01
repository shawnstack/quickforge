import { Code } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { getToolRenderer } from '@/lib/tool-renderer-registry'
import { useLiveToolResult } from '@/lib/live-tool-results-store'
import { parseMcpToolName, McpToolRenderer } from '@/lib/tool-renderers/mcp-tool-renderer'
import { isRecord, renderStatusIcon, renderToolChevron, ToolDetails } from '@/lib/tool-renderers/shared'
import { fetchToolResultFullText } from './attachment-client'
import { processToolKindOf } from './process-timeline-grouping'
import type { AgentTool, ToolCall, ToolResultMessage } from './ChatTypes'

type ToolMessageBridgeElement = HTMLElement & {
  tool?: { name?: string }
  toolCall?: { id?: string; name?: string; arguments?: Record<string, unknown> }
  result?: unknown
  pending?: boolean
  aborted?: boolean
}

type ToolMessageProps = {
  toolCall: ToolCall
  tool?: AgentTool
  result?: ToolResultMessage
  pending?: boolean
  aborted?: boolean
  isStreaming?: boolean
  processFolded?: boolean
  healedError?: boolean
}

type ToolCardState = 'inprogress' | 'complete' | 'error'

type TruncatedTextBlock = { type: 'text'; text: string; truncated: true; fullTextUrl: string }

function truncatedBlockOf(result: ToolResultMessage | undefined): TruncatedTextBlock | undefined {
  const content = result?.content
  if (!Array.isArray(content)) return undefined
  return content.find((block): block is TruncatedTextBlock =>
    Boolean(block && typeof block === 'object' && (block as { truncated?: unknown }).truncated === true
      && typeof (block as { fullTextUrl?: unknown }).fullTextUrl === 'string'))
}

type LoadFullOutputState = 'idle' | 'loading' | 'failed' | 'exhausted'

const LOAD_FULL_MAX_ATTEMPTS = 3

/**
 * 「加载完整输出」按钮。全文取回后由 `onLoaded` 交还给宿主替换结果——按钮
 * 自己不持有正文，卸载后晚到的响应也不会写进已经不在的卡。
 *
 * 连续失败有上限：按钮写着「重试」，但服务端要是真坏了，让用户无限点下去
 * 是把排查成本转嫁给他。到顶后变成不可点的终态，开头那段仍然留着。
 * 导出仅供行为测试直接驱动（点击才请求 / 失败重试 / 卸载后丢弃迟到响应）。
 */
export function LoadFullOutputButton({ url, onLoaded }: { url: string; onLoaded: (full: string) => void }) {
  const [state, setState] = useState<LoadFullOutputState>('idle')
  const failuresRef = useRef(0)
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const load = async () => {
    setState('loading')
    const full = await fetchToolResultFullText(url)
    if (!aliveRef.current) return
    if (full === null) {
      failuresRef.current += 1
      setState(failuresRef.current >= LOAD_FULL_MAX_ATTEMPTS ? 'exhausted' : 'failed')
      return
    }
    onLoaded(full)
  }

  const label = state === 'loading'
    ? t('toolLoadingFullOutput')
    : state === 'failed'
      ? t('toolLoadFullFailed')
      : state === 'exhausted'
        ? t('toolLoadFullExhausted')
        : t('toolLoadFullOutput')

  return (
    <button
      type="button"
      data-qf-action="load-full-output"
      data-load-full-state={state}
      className="quickforge-tool-load-full mt-2 rounded-md px-2 py-1 text-xs"
      disabled={state === 'loading' || state === 'exhausted'}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void load()
      }}
    >
      {label}
    </button>
  )
}

const TRUNCATED_HEAD_LINES = 6

/**
 * 「输出被截断」的提示：开头几行 + 加载按钮。折叠态也可见——被截断这件事
 * 不该藏在展开面板里。开头只给前几行（服务端留的是 4KB，全显示会撑高卡片），
 * 想看完整就点按钮。
 *
 * 高度只由行数决定：`line-clamp` 既裁行也定高，不再另写一个按行高手算的
 * `max-h`——两个数各写各的，行数一改就会露出半行或裁掉内容。
 */
function TruncatedOutputNotice({ head, children }: { head: string; children: ReactNode }) {
  return (
    <div className="quickforge-tool-truncated mt-2 min-w-0" data-truncated-head-lines={TRUNCATED_HEAD_LINES}>
      <pre
        className="m-0 overflow-hidden whitespace-pre-wrap font-mono text-xs text-muted-foreground"
        style={{ WebkitLineClamp: TRUNCATED_HEAD_LINES, lineClamp: TRUNCATED_HEAD_LINES, display: '-webkit-box', WebkitBoxOrient: 'vertical' }}
      >
        {head}
      </pre>
      {children}
    </div>
  )
}

function prettyValue(value: unknown): { text: string; isJson: boolean } {
  try {
    if (typeof value === 'string') {
      return { text: JSON.stringify(JSON.parse(value), null, 2), isJson: true }
    }
    return { text: JSON.stringify(value, null, 2), isJson: true }
  } catch {
    return { text: typeof value === 'string' ? value : String(value), isJson: false }
  }
}

function resultTextOutput(result: ToolResultMessage): { text: string; isJson: boolean } {
  const joined = result.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') || t('toolCallNoOutput')
  return prettyValue(joined)
}

function ToolStatusIcon({ state }: { state: ToolCardState }) {
  return (
    <Code
      className={cn(
        'quickforge-tool-type-icon inline-block size-3.5 shrink-0',
        state === 'complete' ? 'text-green-600 dark:text-green-500' : 'text-muted-foreground',
      )}
    />
  )
}

function isEmptyToolParams(params: unknown): boolean {
  if (params === null || params === undefined) return true
  if (typeof params === 'string') {
    const trimmed = params.trim()
    return !trimmed || trimmed === '{}' || trimmed === 'null'
  }
  if (typeof params === 'object' && !Array.isArray(params)) {
    return Object.keys(params as Record<string, unknown>).length === 0
  }
  return false
}

const mcpToolRendererCache = new Map<string, McpToolRenderer>()

function getCachedMcpToolRenderer(toolName: string): McpToolRenderer | undefined {
  if (!parseMcpToolName(toolName)) return undefined
  let cached = mcpToolRendererCache.get(toolName)
  if (!cached) {
    cached = new McpToolRenderer(toolName)
    mcpToolRendererCache.set(toolName, cached)
  }
  return cached
}

function DefaultToolCardBody({
  toolName,
  params,
  result,
  isStreaming,
  stateKey,
}: {
  toolName: string
  params: ToolCall['arguments']
  result: ToolResultMessage | undefined
  isStreaming: boolean
  stateKey: string
}) {
  const state: ToolCardState = result ? (result.isError ? 'error' : 'complete') : isStreaming ? 'inprogress' : 'complete'
  const headerText = result ? t('toolCallLabel') : params && isEmptyToolParams(params) && isStreaming ? t('toolCallPreparing') : t('toolCallLabel')

  return (
    <div className="space-y-2">
      <ToolDetails
        className="group/tool quickforge-default-tool"
        initiallyOpen={false}
        stateKey={stateKey}
        aria-busy={state === 'inprogress' ? 'true' : undefined}
        summary={
          <summary className="quickforge-tool-summary flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none">
            <ToolStatusIcon state={state} />
            <span className="quickforge-tool-title min-w-0">
              <span className={state === 'inprogress' ? 'quickforge-tool-label quickforge-tool-running-sweep' : 'quickforge-tool-label'}>
                {headerText}
                {result ? `: ${toolName}` : ''}
              </span>
              {renderToolChevron()}
              {state === 'error' ? renderStatusIcon('error') : null}
            </span>
          </summary>
        }
      >
        {() => {
          const paramsJson = params ? prettyValue(params).text : ''
          return (
            <div className="mt-3 space-y-2">
              {paramsJson ? (
                <div>
                  <div className="mb-1 text-xs font-medium text-muted-foreground">{t('input')}</div>
                  <pre className="overflow-auto rounded-md border border-border bg-muted/30 p-2 text-xs text-foreground">
                    <code>{paramsJson}</code>
                  </pre>
                </div>
              ) : null}
              {result ? (
                <div>
                  <div className="mb-1 text-xs font-medium text-muted-foreground">{t('output')}</div>
                  <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/30 p-2 text-xs text-foreground">
                    <code>{resultTextOutput(result).text}</code>
                  </pre>
                </div>
              ) : null}
            </div>
          )
        }}
      </ToolDetails>
    </div>
  )
}

export const ToolMessage = memo(function ToolMessage({ toolCall, tool, result, pending = false, aborted = false, isStreaming = false, processFolded = false, healedError = false }: ToolMessageProps) {
  const toolName = tool?.name || toolCall.name
  const liveResult = useLiveToolResult(toolCall.id, pending && !aborted)
  const resolvedResult = liveResult ?? result
  const rootRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const bridge = rootRef.current as ToolMessageBridgeElement | null
    if (!bridge) return
    bridge.tool = tool
    bridge.toolCall = toolCall
    bridge.result = resolvedResult
    bridge.pending = pending
    bridge.aborted = aborted
  }, [tool, toolCall, resolvedResult, pending, aborted])

  const effectiveResult: ToolResultMessage | undefined = aborted
    ? {
        role: 'toolResult',
        isError: true,
        content: [],
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        timestamp: 0,
      }
    : resolvedResult

  const backgroundRunning = isRecord(effectiveResult?.details)
    && effectiveResult.details.background === true
    && effectiveResult.details.running === true

  const truncated = truncatedBlockOf(effectiveResult)
  const [loadedFullText, setLoadedFullText] = useState<string | null>(null)
  const displayResult = truncated && effectiveResult && loadedFullText !== null
    ? {
        ...effectiveResult,
        content: effectiveResult.content.map((block) =>
          block === truncated ? { type: 'text' as const, text: loadedFullText } : block),
      } as ToolResultMessage
    : effectiveResult
  const streaming = !aborted && (isStreaming || pending || backgroundRunning)

  const renderer = getToolRenderer(toolName) ?? getCachedMcpToolRenderer(toolName)
  const renderResult = renderer?.render(toolCall.arguments, displayResult, streaming, {
    toolCallId: toolCall.id,
    healedError,
  })

  const truncatedNotice = truncated && loadedFullText === null
    ? (
        <TruncatedOutputNotice head={truncated.text}>
          <LoadFullOutputButton url={truncated.fullTextUrl} onLoaded={setLoadedFullText} />
        </TruncatedOutputNotice>
      )
    : null

  const foldedAttr = processFolded ? 'true' : undefined
  const toolKindAttr = processFolded ? processToolKindOf(toolName) : undefined
  const healedAttr = processFolded && healedError ? 'true' : undefined

  if (!renderResult) {
    return (
      <div
        ref={rootRef}
        className="qf-tool-message p-2.5 rounded-md border border-border bg-card text-card-foreground shadow-xs"
        data-quickforge-process-folded={foldedAttr}
        data-quickforge-tool-kind={toolKindAttr}
        data-quickforge-tool-healed={healedAttr}
      >
        <DefaultToolCardBody toolName={toolName} params={toolCall.arguments} result={displayResult} isStreaming={streaming} stateKey={toolCall.id || ''} />
        {truncatedNotice}
      </div>
    )
  }

  if (renderResult.isCustom) {
    return (
      <div
        ref={rootRef}
        className="qf-tool-message"
        data-quickforge-process-folded={foldedAttr}
        data-quickforge-tool-kind={toolKindAttr}
        data-quickforge-tool-healed={healedAttr}
      >
        {renderResult.content}
        {truncatedNotice}
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className="qf-tool-message p-2.5 rounded-md border border-border bg-card text-card-foreground shadow-xs"
      data-quickforge-process-folded={foldedAttr}
      data-quickforge-tool-kind={toolKindAttr}
      data-quickforge-tool-healed={healedAttr}
    >
      {renderResult.content}
      {truncatedNotice}
    </div>
  )
})
