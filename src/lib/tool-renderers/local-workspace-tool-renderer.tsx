import { t, type AppTextKey } from '@/lib/i18n'
import { summarizeParams } from '@/lib/tool-param-summary'
import { extractQuickForgeTiming } from '@/lib/tool-execution-events'
import {
  detailsWithoutDiffText,
  getDiffDetails,
  isRecord,
  ToolDetailsBound,
  ToolDetailsProvider,
  ToolPanel,
  renderCodeBlock,
  renderConsoleBlock,
  renderDiff,
  renderInlineDiffStats,
  renderPresentedFilesSummary,
  renderStatus,
  renderTerminateCommandButton,
  renderToolChevron,
  renderToolFileSummary,
  renderToolIcon,
  runtimeIdsFromDetails,
  stringifyValue,
  toolDisplayDetailed,
  toolOutputText,
  toolStatus,
  type ToolResultLike,
} from './shared'

/**
 * run_command 的日志查看上下文：`outputFile` 与 `sessionId` 都由工具 details 提供
 * （server/tools/run-command.mjs 的 commonDetails + agent-session-events 补的 sessionId）。
 * 二者缺一就不渲染「查看完整日志」按钮。
 */
function runCommandLogContext(params: Record<string, unknown> | undefined, result: ToolResultLike | undefined) {
  if (!isRecord(result?.details)) return undefined
  const { outputFile } = result.details
  const sessionId = runtimeIdsFromDetails(result.details).sessionId
  if (typeof outputFile !== 'string' || !outputFile) return undefined
  return {
    sessionId,
    outputFile,
    command: typeof params?.command === 'string' ? params.command.replace(/\s+/g, ' ').trim().slice(0, 120) : undefined,
  }
}

/**
 * 本地工作区工具（manage_global_memory / read_file / grep_files / write_file /
 * edit_file / run_command / present_files / activate_skill /
 * read_skill_resource）的通用渲染器，T4 由 原 html`` 模板迁为 React。
 *
 * class 链：quickforge-local-tool-shell > quickforge-tool-header（details > summary
 * + quickforge-tool-actions 终止命令按钮）+ quickforge-tool-panel 展开区
 * （input/output/diff/details）。面板放在 details 外，标题行才能按内容收缩，
 * 展开日志时终止按钮仍紧跟摘要末尾。
 */
export class LocalWorkspaceToolRenderer {
  private toolName: string
  private labelKey: AppTextKey

  constructor(toolName: string, labelKey: AppTextKey) {
    this.toolName = toolName
    this.labelKey = labelKey
  }

  render(params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean, options?: { toolCallId?: string }) {
    const status = toolStatus(result, isStreaming)
    const timing = extractQuickForgeTiming(result?.details)
    // write_file / edit_file / read_file 摘要区渲染 FileIcon + basename 的整体元素，
    // present_files 同理逐文件渲染（每个文件各自是预览入口）：可预览时该元素是
    // 静态 span 挂 click 直接预览（span 非交互元素，不违反「summary 内禁嵌交互元素」
    // 的 HTML 规范）；present_files 不再额外渲染右上角眼睛按钮，文件名 hover 下划线
    // 即可点提示。其余工具保持 summarizeParams 纯文本摘要。
    const rawSummary = (this.toolName === 'write_file' || this.toolName === 'edit_file' || this.toolName === 'read_file')
      ? renderToolFileSummary(this.toolName, params)
      : this.toolName === 'present_files'
        ? renderPresentedFilesSummary(params)
        : summarizeParams(this.toolName, params, result)
    // run_command 带 description 时摘要行优先显示描述；悬停 title 同时带上命令，命令仍可达。
    const commandText = this.toolName === 'run_command' && typeof params?.command === 'string'
      ? params.command.replace(/\s+/g, ' ').trim()
      : ''
    const summaryText = typeof rawSummary === 'string' ? rawSummary : ''
    const summaryTitle = summaryText && commandText && summaryText !== commandText
      ? `${summaryText}\n${commandText}`
      : summaryText
    const summary = summaryText
      ? <span className="quickforge-command-summary" title={summaryTitle}>{rawSummary}</span>
      : rawSummary
    const detailed = toolDisplayDetailed()
    const input = detailed ? stringifyValue(params) : ''
    const output = toolOutputText(this.toolName, params, result, isStreaming)
    const diff = getDiffDetails(result?.details)
    const isNewFile = isRecord(result?.details) && result?.details?.created === true
    const details = detailed ? stringifyValue(diff ? detailsWithoutDiffText(result?.details) : result?.details) : ''
    const variant = result?.isError ? 'error' as const : 'default' as const

    return {
      // QuickForge process rows are intentionally borderless. Rendering as
      // custom content keeps the chat surface from adding its default tool card
      // before the DOM decoration pass moves the tool into the Process group.
      isCustom: true,
      content: (
        <ToolDetailsProvider initiallyOpen={false} stateKey={options?.toolCallId}>
          <div className="quickforge-local-tool-shell">
            {/* 标题行与展开面板分层：details 只包 summary，展开区作为兄弟节点铺满整行。
                标题行才能按内容收缩，让运行中的终止按钮始终紧跟摘要末尾（包括展开看日志时）。
                开合状态由外层 Provider 持有，details 与兄弟面板读同一份：面板收起时不生成。 */}
            <div className="quickforge-tool-header">
              <ToolDetailsBound
                className="group/tool quickforge-local-tool"
                initiallyOpen={false}
                aria-busy={status === 'running' ? 'true' : undefined}
                summary={
                  <summary className={this.toolName === 'run_command' && isRecord(result?.details) && result.details.background === true ? 'quickforge-tool-summary quickforge-background-command flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none' : 'quickforge-tool-summary flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none'}>
                    {renderToolIcon(this.toolName)}
                    <span className="quickforge-tool-title min-w-0">
                      <span className={status === 'running' ? 'quickforge-tool-label quickforge-tool-running-sweep' : this.toolName === 'run_command' && isRecord(result?.details) && result.details.background === true ? 'quickforge-tool-label line-through' : 'quickforge-tool-label'}>{t(this.labelKey)}{summary ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {summary}</span> : null}</span>
                      {renderToolChevron()}
                      {(this.toolName === 'write_file' || this.toolName === 'edit_file') ? renderInlineDiffStats(diff) : null}
                      {status === 'running' ? null : renderStatus(status, timing)}
                    </span>
                  </summary>
                }
              />
              <span className="quickforge-tool-actions inline-flex shrink-0 items-center gap-1">
                {renderTerminateCommandButton(this.toolName, status, result?.details)}
              </span>
            </div>
            <ToolPanel>
              <div className="quickforge-tool-panel mt-3 min-w-0 max-w-full space-y-3">
                {input ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('input')}</div>{renderCodeBlock(input, 'json')}</div> : null}
                {output ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('output')}</div>{this.toolName === 'run_command' ? renderConsoleBlock(output, variant, runCommandLogContext(params, result)) : renderCodeBlock(output, 'text')}</div> : null}
                {typeof diff?.text === 'string' ? renderDiff(diff, isNewFile) : null}
                {details ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('details')}</div>{renderCodeBlock(details, 'json')}</div> : null}
              </div>
            </ToolPanel>
          </div>
        </ToolDetailsProvider>
      ),
    }
  }
}
