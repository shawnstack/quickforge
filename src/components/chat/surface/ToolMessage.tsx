import { Code, Loader2 } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { getToolRenderer } from '@/lib/tool-renderer-registry'
import { parseMcpToolName, McpToolRenderer } from '@/lib/tool-renderers/mcp-tool-renderer'
import { isRecord, renderToolChevron, ToolDetails } from '@/lib/tool-renderers/shared'
import { fetchToolResultFullText } from './attachment-client'
import type { AgentTool, ToolCall, ToolResultMessage } from './ChatTypes'
/**
 * Tool call card row.
 *
 * Resolves renderers through the local tool renderer registry
 * (`@/lib/tool-renderer-registry`). Missing renderers use the default React
 * tool card; registered renderers return React content directly.
 *
 * The root node carries `tool` / `toolCall` / `result` / `pending` / `aborted` as
 * element properties: the DOM-level panel-decoration layer (process folding
 * summaries) reads them off the element. Dropping them silently breaks folding.
 */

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
  /** True when the message was aborted and this call has no result. */
  aborted?: boolean
  isStreaming?: boolean
}

type ToolCardState = 'inprogress' | 'complete' | 'error'

// ---------------------------------------------------------------------------
// 截断的工具结果：服务端只把开头一段放进消息（见 server/client-attachments.mjs
// 的出站投影），其余留在库里。卡片先显示开头，点一下才取全文——不点就不请求。
// ---------------------------------------------------------------------------

/** 与服务端出站占位同形；`truncated: true` 且带取全文的地址才算。 */
type TruncatedTextBlock = { type: 'text'; text: string; truncated: true; fullTextUrl: string }

function truncatedBlockOf(result: ToolResultMessage | undefined): TruncatedTextBlock | undefined {
  const content = result?.content
  if (!Array.isArray(content)) return undefined
  return content.find((block): block is TruncatedTextBlock =>
    Boolean(block && typeof block === 'object' && (block as { truncated?: unknown }).truncated === true
      && typeof (block as { fullTextUrl?: unknown }).fullTextUrl === 'string'))
}

type LoadFullOutputState = 'idle' | 'loading' | 'failed' | 'exhausted'

/** 连续失败这么多次后停手：按钮变终态、不再可点。 */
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

/** 截断结果默认露出的开头行数：够认出这是什么输出，又不把卡片撑高。 */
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
  if (state === 'inprogress') return <Loader2 className="inline-block size-4 animate-spin text-foreground" />
  return (
    <Code
      className={cn(
        'inline-block size-4',
        state === 'error' ? 'text-destructive' : 'text-green-600 dark:text-green-500',
      )}
    />
  )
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
  /** 开合记忆 key（toolCall id）：显式给出，首次渲染就能同步读到记忆，不闪。 */
  stateKey: string
}) {
  const state: ToolCardState = result ? (result.isError ? 'error' : 'complete') : isStreaming ? 'inprogress' : 'complete'
  const paramsJson = params ? prettyValue(params).text : ''
  const headerText = result ? t('toolCallLabel') : params && (!paramsJson || paramsJson === '{}' || paramsJson === 'null') && isStreaming ? t('toolCallPreparing') : t('toolCallLabel')

  return (
    <div className="space-y-2">
      {/* 一行工具名摘要即折叠头；params/output 细节固定默认收起（不读设置，
          手动开合记忆 toolDetailsOpenMemory 优先），与各工具卡的 ToolDetails 形态一致。
          摘要走 summary 属性（始终渲染），正文作为子节点（收起时不生成）。 */}
      <ToolDetails
        className="group/tool quickforge-default-tool"
        initiallyOpen={false}
        stateKey={stateKey}
        summary={
          <summary className="quickforge-tool-summary flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none">
            <ToolStatusIcon state={state} />
            <span className="truncate">
              {headerText}
              {result ? `: ${toolName}` : ''}
            </span>
            {renderToolChevron()}
          </summary>
        }
      >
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
      </ToolDetails>
    </div>
  )
}

// Memoized (R1 F1b, matching AssistantMessage/UserMessage): a tool card only
// changes when its `toolCall`/`tool`/`result` identities change (the agent
// never mutates published messages in place), so while one message streams
// every unrelated tool row — including long-running spinners — bails out at
// this memo instead of re-rendering (which resets nothing visually, but adds
// render work per streaming frame and amplifies any DOM-adjacent churn).
export const ToolMessage = memo(function ToolMessage({ toolCall, tool, result, pending = false, aborted = false, isStreaming = false }: ToolMessageProps) {
  const toolName = tool?.name || toolCall.name
  const rootRef = useRef<HTMLDivElement | null>(null)
  // Mirror the legacy element's data properties on the root node after every
  // render so process-folding reads fresh values off the element.
  //
  // `useLayoutEffect` (not `useEffect`): the mirror must be in place before an
  // ancestor's `componentDidUpdate` re-folds the trace synchronously (see
  // AssistantMessage / SubagentTrace), otherwise folding would fingerprint the
  // previous commit's tool call ids and force a full rebuild.
  useLayoutEffect(() => {
    const bridge = rootRef.current as ToolMessageBridgeElement | null
    if (!bridge) return
    bridge.tool = tool
    bridge.toolCall = toolCall
    bridge.result = result
    bridge.pending = pending
    bridge.aborted = aborted
  })

  // Mirrors the legacy tool-message element: an aborted call renders as an error result.
  // The synthetic timestamp is display-only (never read by renderers) and
  // kept at 0 to keep the render pure.
  const effectiveResult: ToolResultMessage | undefined = aborted
    ? {
        role: 'toolResult',
        isError: true,
        content: [],
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        timestamp: 0,
      }
    : result

  const backgroundRunning = isRecord(effectiveResult?.details)
    && effectiveResult.details.background === true
    && effectiveResult.details.running === true

  // 截断的工具结果：折叠态就直接露出开头几行和「加载完整输出」按钮——
  // 「被截断了」这件事本身要让用户看见，不该藏在展开面板里。全文取回后
  // 记在 state 里替换结果，这张卡只要还挂着，折叠再展开都是全文。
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

  // MCP cards normally get their renderer registered from `state.tools`, but a
  // read-only session carries no tool definitions and a toolset can arrive
  // after the panel's initialize effect. Falling back to an on-the-spot MCP
  // renderer (built from the `mcp__srv__tool` name) keeps the full card instead
  // of the generic "Tool Call" fallback. Deliberately imports the renderer
  // module directly rather than through `local-tools`: that module registers
  // every built-in renderer on import, which would change which cards resolve.
  const renderer = getToolRenderer(toolName)
    ?? (parseMcpToolName(toolName) ? new McpToolRenderer(toolName) : undefined)
  const renderResult = renderer?.render(toolCall.arguments, displayResult, streaming, { toolCallId: toolCall.id })

  // 「被截断了」的提示：开头几行 + 按钮，折叠态也可见。全文到手后整块消失，
  // 完整正文接管卡片原有的展示位置。
  const truncatedNotice = truncated && loadedFullText === null
    ? (
        <TruncatedOutputNotice head={truncated.text}>
          <LoadFullOutputButton url={truncated.fullTextUrl} onLoaded={setLoadedFullText} />
        </TruncatedOutputNotice>
      )
    : null

  if (!renderResult) {
    return (
      <div ref={rootRef} className="qf-tool-message p-2.5 rounded-md border border-border bg-card text-card-foreground shadow-xs">
        <DefaultToolCardBody toolName={toolName} params={toolCall.arguments} result={displayResult} isStreaming={streaming} stateKey={toolCall.id || ''} />
        {truncatedNotice}
      </div>
    )
  }

  if (renderResult.isCustom) {
    return (
      <div ref={rootRef} className="qf-tool-message">
        {renderResult.content}
        {truncatedNotice}
      </div>
    )
  }

  return (
    <div ref={rootRef} className="qf-tool-message p-2.5 rounded-md border border-border bg-card text-card-foreground shadow-xs">
      {renderResult.content}
      {truncatedNotice}
    </div>
  )
})
