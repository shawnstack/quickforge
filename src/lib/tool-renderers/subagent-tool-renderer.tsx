/* eslint-disable react-refresh/only-export-components -- exports the renderer class and summary factory alongside its internal view component. */
import { useCallback, useSyncExternalStore } from 'react'
import { t } from '@/lib/i18n'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import {
  activeSubagentRunStore,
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
const subscribeActiveSubagentRun = (onChange: () => void) => activeSubagentRunStore.subscribe(onChange)

export type SubagentRunSummaryOptions = {
  meta?: string
  label?: string
  labelClassName?: string
  title?: string
  disabled?: boolean
  onOpen?: (payload: SubagentRunPayload) => void
}

/** 订阅当前在右侧 Inspector 激活的 subagent 运行详情，让聊天卡片同步呈现已打开态。 */
function useSubagentRunOpened(runId: string) {
  const getSnapshot = useCallback(
    () => Boolean(runId) && activeSubagentRunStore.get() === runId,
    [runId],
  )
  return useSyncExternalStore(subscribeActiveSubagentRun, getSnapshot, getSnapshot)
}

function SubagentRunSummary({
  payload,
  options,
}: {
  payload: SubagentRunPayload
  options: SubagentRunSummaryOptions
}) {
  const opened = useSubagentRunOpened(payload.runId)
  const canOpen = canOpenSubagentRunPayload(payload)
  const disabled = options.disabled === true || !canOpen
  const label = options.label ?? payload.statusLabel
  const title = options.title ?? (canOpen ? t('viewSubagentRunDetails') : payload.statusLabel)
  const currentTools = currentSubagentToolSummariesWithMemory(payload, subagentToolSummaryMemory)
  const baseLabelClassName = options.labelClassName ?? 'quickforge-subagent-label'
  const labelClassName = payload.status === 'running'
    ? `${baseLabelClassName} quickforge-tool-running-sweep`
    : baseLabelClassName

  return (
    <div className="quickforge-subagent-tool">
      <button
        type="button"
        className="quickforge-tool-summary flex w-full cursor-pointer list-none items-center gap-2 text-left text-sm text-muted-foreground select-none disabled:cursor-not-allowed disabled:opacity-70"
        data-open={opened ? 'true' : 'false'}
        aria-expanded={opened}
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
          <span className={labelClassName}>
            {label}
            {options.meta ? <span className="quickforge-tool-summary-detail text-muted-foreground"> · {options.meta}</span> : null}
          </span>
          {currentTools.length > 0 ? renderToolMarquee(currentTools.join(' · '), t('subagentRunningTools'), 'quickforge-subagent-marquee') : null}
          {payload.status === 'running' ? null : renderStatus(payload.status, payload.timing)}
        </span>
      </button>
    </div>
  )
}

export function renderSubagentRunSummary(
  payload: SubagentRunPayload,
  options: SubagentRunSummaryOptions = {},
) {
  return <SubagentRunSummary payload={payload} options={options} />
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
