import { Globe } from 'lucide-react'
import { t } from '@/lib/i18n'
import { dispatchOpenAgentBrowser } from '@/lib/browser-history-client'
import { summarizeParams } from '@/lib/tool-param-summary'
import { extractQuickForgeTiming } from '@/lib/tool-execution-events'
import {
  isRecord,
  ToolDetails,
  renderCodeBlock,
  renderStatus,
  renderToolChevron,
  renderToolIcon,
  stringifyValue,
  toolDisplayDetailed,
  toolOutputText,
  toolStatus,
  type ToolResultLike,
} from './shared'

/**
 * MCP 工具动态渲染器（mcp__server__tool，T4 由 原 html`` 模板迁为 React，
 * class 链保持不变）：summary 行展示 server / 原名 / 参数摘要，detailed 模式
 * 附 input/output/details 原始 JSON。
 */
export function parseMcpToolName(toolName: string) {
  if (!toolName.startsWith('mcp__')) return null
  const rest = toolName.slice('mcp__'.length)
  const separatorIndex = rest.indexOf('__')
  if (separatorIndex <= 0 || separatorIndex >= rest.length - 2) return null
  return {
    serverName: rest.slice(0, separatorIndex),
    toolName: rest.slice(separatorIndex + 2),
  }
}

function mcpToolInfo(toolName: string, details: unknown) {
  const parsed = parseMcpToolName(toolName)
  const detailRecord = isRecord(details) ? details : undefined
  const serverName = typeof detailRecord?.server === 'string' && detailRecord.server
    ? detailRecord.server
    : parsed?.serverName ?? ''
  const originalToolName = typeof detailRecord?.tool === 'string' && detailRecord.tool
    ? detailRecord.tool
    : parsed?.toolName ?? toolName
  return parsed || detailRecord?.mcp === true
    ? { serverName, toolName: originalToolName }
    : null
}

function outputLanguageFromText(text: string) {
  if (!text) return 'text'
  try {
    JSON.parse(text)
    return 'json'
  } catch {
    return 'text'
  }
}

export class McpToolRenderer {
  private toolName: string
  private label?: string

  constructor(toolName: string, label?: string) {
    this.toolName = toolName
    this.label = label
  }

  render(params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean, options?: { toolCallId?: string }) {
    const status = toolStatus(result, isStreaming)
    const timing = extractQuickForgeTiming(result?.details)
    const info = mcpToolInfo(this.toolName, result?.details) ?? parseMcpToolName(this.toolName)
    const serverName = info?.serverName ?? ''
    const originalToolName = info?.toolName ?? this.toolName
    const summary = summarizeParams(this.toolName, params, result)
    const title = this.label && this.label !== originalToolName
      ? `${this.label} (${originalToolName})`
      : originalToolName

    return {
      isCustom: true,
      content: (
        <ToolDetails
          className="group/tool quickforge-mcp-tool"
          initiallyOpen={false}
          stateKey={options?.toolCallId}
          aria-busy={status === 'running' ? 'true' : undefined}
          summary={
            <summary className="quickforge-tool-summary flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none">
              {renderToolIcon(this.toolName)}
              <span className="quickforge-tool-title min-w-0">
                <span className={status === 'running' ? 'quickforge-tool-label quickforge-tool-running-sweep' : 'quickforge-tool-label'}>MCP{serverName ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {serverName}</span> : null}<span className="quickforge-tool-summary-detail text-muted-foreground"> · {title}</span>{summary ? <span className="quickforge-command-summary text-muted-foreground"> · {summary}</span> : null}</span>
                {renderToolChevron()}
                {status === 'running' ? null : renderStatus(status, timing)}
              </span>
            </summary>
          }
        >
          {() => {
            const detailed = toolDisplayDetailed()
            const input = detailed ? stringifyValue(params) : ''
            const output = toolOutputText(this.toolName, params, result, isStreaming)
            const details = detailed ? stringifyValue(result?.details) : ''
            const isBrowserMcp = serverName === 'browser' || serverName === 'desktop-browser'
            return (
              <div className="mt-3 space-y-3">
                {isBrowserMcp ? (
                  <div className="flex items-center">
                    <button
                      type="button"
                      data-open-agent-browser-tool-card="true"
                      className="inline-flex items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-muted/30 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground active:scale-[0.97]"
                      onClick={(event) => {
                        event.stopPropagation()
                        dispatchOpenAgentBrowser()
                      }}
                    >
                      <Globe className="size-3.5 shrink-0" />
                      <span>{t('liveBrowserOpenInAgentTab')}</span>
                    </button>
                  </div>
                ) : null}
                {input ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('input')}</div>{renderCodeBlock(input, 'json')}</div> : null}
                {output ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('output')}</div>{renderCodeBlock(output, outputLanguageFromText(output))}</div> : null}
                {details ? <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t('details')}</div>{renderCodeBlock(details, 'json')}</div> : null}
              </div>
            )
          }}
        </ToolDetails>
      ),
    }
  }
}
