import { t, type AppTextKey } from '@/lib/i18n'
import { summarizeParams } from '@/lib/tool-param-summary'
import { extractQuickForgeTiming } from '@/lib/tool-execution-events'
import { CommandSummary } from './shared/command-summary'
import {
  detailsWithoutDiffText,
  elapsedMsFromTiming,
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

  render(params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean, options?: { toolCallId?: string; healedError?: boolean }) {
    const status = toolStatus(result, isStreaming)
    const healedError = status === 'error' && options?.healedError === true
    const timing = extractQuickForgeTiming(result?.details)
    const rawSummary = (this.toolName === 'write_file' || this.toolName === 'edit_file' || this.toolName === 'read_file')
      ? renderToolFileSummary(this.toolName, params)
      : this.toolName === 'present_files'
        ? renderPresentedFilesSummary(params)
        : summarizeParams(this.toolName, params, result)
    const summaryText = typeof rawSummary === 'string' ? rawSummary : ''
    const details = isRecord(result?.details) ? result.details : undefined
    const commandBody = typeof params?.command === 'string' && params.command.trim()
      ? params.command
      : typeof details?.command === 'string' && details.command.trim()
        ? details.command
        : ''
    const exitCode = typeof details?.code === 'number' ? details.code : undefined
    const cwd = typeof details?.cwd === 'string' && details.cwd ? details.cwd : undefined
    const popoverMeta = this.toolName === 'run_command'
      ? {
        cwd,
        exitCode: exitCode === 0 ? undefined : exitCode,
        durationMs: elapsedMsFromTiming(timing),
        log: runCommandLogContext(params, result),
      }
      : { durationMs: elapsedMsFromTiming(timing) }
    const summary = summaryText || commandBody
      ? (
        <CommandSummary
          body={commandBody || summaryText}
          title={t(this.labelKey)}
          variant={status === 'error' && !healedError ? 'error' : 'default'}
          meta={popoverMeta}
        >
          {rawSummary}
        </CommandSummary>
      )
      : rawSummary
    const diff = getDiffDetails(result?.details)

    const isBackgroundCommand = this.toolName === 'run_command' && isRecord(result?.details) && result.details.background === true

    return {
      isCustom: true,
      content: (
        <ToolDetailsProvider initiallyOpen={false} stateKey={options?.toolCallId}>
          <div className="quickforge-local-tool-shell">
            <div className="quickforge-tool-header">
              <ToolDetailsBound
                className="group/tool quickforge-local-tool"
                initiallyOpen={false}
                aria-busy={status === 'running' ? 'true' : undefined}
                summary={
                  <summary className={isBackgroundCommand ? 'quickforge-tool-summary quickforge-background-command flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none' : 'quickforge-tool-summary flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none'}>
                    {renderToolIcon(this.toolName)}
                    <span className="quickforge-tool-title min-w-0">
                      <span className={status === 'running' ? 'quickforge-tool-label quickforge-tool-running-sweep' : 'quickforge-tool-label'}>
                        {t(this.labelKey)}
                        {summary ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {summary}</span> : null}
                        {isBackgroundCommand ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {t('backgroundCommandBadge')}</span> : null}
                      </span>
                      {(this.toolName === 'write_file' || this.toolName === 'edit_file') ? renderInlineDiffStats(diff) : null}
                      {renderToolChevron()}
                      {healedError
                        ? <span className="quickforge-tool-healed-badge">{t('processErrorHealed')}</span>
                        : status === 'running' ? null : renderStatus(status, timing)}
                    </span>
                  </summary>
                }
              />
              <span className="quickforge-tool-actions inline-flex shrink-0 items-center gap-1">
                {renderTerminateCommandButton(this.toolName, status, result?.details)}
              </span>
            </div>
            <ToolPanel>
              {() => {
                const detailed = toolDisplayDetailed()
                const input = detailed ? stringifyValue(params) : ''
                const output = toolOutputText(this.toolName, params, result, isStreaming)
                const isNewFile = isRecord(result?.details) && result?.details?.created === true
                const details = detailed ? stringifyValue(diff ? detailsWithoutDiffText(result?.details) : result?.details) : ''
                const variant = status === 'error' ? 'error' as const : 'default' as const
                const commandEmptyLabel = status === 'running' ? t('consoleWaitingOutput') : t('consoleNoOutput')
                return (
                  <div className="quickforge-tool-panel mt-3 min-w-0 max-w-full space-y-3">
                    {input ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('input')}</div>{renderCodeBlock(input, 'json')}</div> : null}
                    {this.toolName === 'run_command'
                      ? (output
                          ? renderConsoleBlock(output, variant, runCommandLogContext(params, result))
                          : <div className="px-1 text-xs text-muted-foreground">{commandEmptyLabel}</div>)
                      : (output ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('output')}</div>{renderCodeBlock(output, 'text')}</div> : null)}
                    {typeof diff?.text === 'string' ? renderDiff(diff, isNewFile) : null}
                    {details ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('details')}</div>{renderCodeBlock(details, 'json')}</div> : null}
                  </div>
                )
              }}
            </ToolPanel>
          </div>
        </ToolDetailsProvider>
      ),
    }
  }
}
