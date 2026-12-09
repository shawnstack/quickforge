import { t } from '@/lib/i18n'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import {
  currentSubagentToolSummariesWithMemory,
  buildSubagentRunPayload,
  canOpenSubagentRunPayload,
  resolveSubagentRunPayloadForOpen,
  shouldPublishSubagentRunPayload,
  subagentRunStore,
  OPEN_SUBAGENT_RUN_EVENT,
  SubagentToolSummaryMemory,
  type SubagentRunPayload,
} from '@/lib/subagent-run-detail'
import { renderStatus, renderToolIcon, renderToolMarquee, type ToolResultLike } from './shared'

const subagentToolSummaryMemory = new SubagentToolSummaryMemory()

export type SubagentRunSummaryOptions = {
  meta?: string
  label?: string
  labelClassName?: string
  title?: string
  disabled?: boolean
  onOpen?: (payload: SubagentRunPayload) => void
}

export function renderSubagentRunSummary(
  payload: SubagentRunPayload,
  options: SubagentRunSummaryOptions = {},
) {
  const canOpen = canOpenSubagentRunPayload(payload)
  const disabled = options.disabled === true || !canOpen
  const label = options.label ?? payload.statusLabel
  const title = options.title ?? (canOpen ? t('viewSubagentRunDetails') : payload.statusLabel)
  const currentTools = currentSubagentToolSummariesWithMemory(payload, subagentToolSummaryMemory)
  return (
    <div className="quickforge-subagent-tool">
      <button
        type="button"
        className="quickforge-tool-summary flex w-full cursor-pointer list-none items-center gap-2 text-left text-sm text-muted-foreground select-none disabled:cursor-not-allowed disabled:opacity-70"
        title={title}
        aria-label={`${label} · ${title}`}
        aria-disabled={disabled ? 'true' : 'false'}
        disabled={disabled}
        onClick={() => {
          if (!canOpen) return
          const payloadForOpen = resolveSubagentRunPayloadForOpen(payload, subagentRunStore.get(payload.runId))
          options.onOpen?.(payloadForOpen)
          window.dispatchEvent(new CustomEvent(OPEN_SUBAGENT_RUN_EVENT, { detail: { runId: payloadForOpen.runId, payload: payloadForOpen } }))
        }}
      >
        {renderToolIcon('run_subagent')}
        <span className="quickforge-subagent-title min-w-0">
          <span className={options.labelClassName ?? 'quickforge-subagent-label'}>
            {label}
            {options.meta ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {options.meta}</span> : null}
          </span>
          {currentTools.length > 0 ? renderToolMarquee(currentTools.join(' · '), t('subagentRunningTools'), 'quickforge-subagent-marquee') : null}
          {/* 运行中隐藏状态区（icon+耗时），与 local-workspace 渲染器一致；运行态由 statusLabel 文案 + 跑马灯表达。 */}
          {payload.status === 'running' ? null : renderStatus(payload.status, payload.timing)}
        </span>
      </button>
    </div>
  )
}

export class SubagentToolRenderer {
  render(params: Record<string, unknown> | undefined, result: ToolResultLike | undefined, isStreaming?: boolean) {
    const toolDisplaySettings = getCachedToolDisplaySettings()
    const payload = buildSubagentRunPayload(params, result, isStreaming, toolDisplaySettings.toolDisplayMode, t, result?.toolCallId)
    const existing = subagentRunStore.get(payload.runId)
    if (shouldPublishSubagentRunPayload(payload, existing)) subagentRunStore.publish(payload)

    return {
      isCustom: true,
      content: renderSubagentRunSummary(payload),
    }
  }
}
