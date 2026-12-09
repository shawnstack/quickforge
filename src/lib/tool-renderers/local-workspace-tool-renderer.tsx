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
    const rawSummary = (this.toolName === 'write_file' || this.toolName === 'edit_file' || this.toolName === 'read_file')
      ? renderToolFileSummary(this.toolName, params)
      : this.toolName === 'present_files'
        ? renderPresentedFilesSummary(params)
        : summarizeParams(this.toolName, params, result)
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
