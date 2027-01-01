import { useState } from 'react'
import { AlertTriangle, Check, ExternalLink, List } from 'lucide-react'
import { t } from '@/lib/i18n'
import { ToolMessage } from '@/components/chat/surface/ToolMessage'
import type { ToolCall, ToolResultMessage } from '@/components/chat/surface/ChatTypes'
import {
  OPEN_SUBAGENT_RUN_EVENT,
  canOpenSubagentRunPayload,
  resolveSubagentRunPayloadForOpen,
  shouldPublishSubagentRunPayload,
  subagentRunStore,
} from '@/lib/subagent-run-detail'
import { buildWorkflowSubagentRunPayload } from '@/lib/workflow-subagent-detail'
import {
  formatDuration,
  renderStatusIcon,
  renderToolChevron,
  renderToolIcon,
} from '@/lib/tool-renderers/shared'
import {
  workflowPhaseBlocks,
  workflowPhaseSpan,
  workflowProgressCounts,
  type WorkflowAgentBlock,
  type WorkflowAgentView,
  type WorkflowPhaseView,
  type WorkflowTimeline,
  type WorkflowTimelineEntry,
  type WorkflowToolView,
} from '@/lib/workflow-run-detail'

export type WorkflowEntryIndex = Map<string, WorkflowTimelineEntry>

function stepTone(status: WorkflowAgentView['status']) {
  if (status === 'done') return 'done'
  if (status === 'error' || status === 'aborted') return 'error'
  if (status === 'running') return 'running'
  return 'pending'
}

/**
 * 阶段状态：运行中优先，其次错误，再次全 queued / 空阶段。
 * 混合 done + queued 表示阶段仍在推进，不能提前显示成 done。
 */
function phaseTone(phase: WorkflowPhaseView) {
  const steps = [...phase.agents, ...phase.tools]
  if (steps.some((step) => step.status === 'running')) return 'running'
  if (steps.some((step) => step.status === 'error' || step.status === 'aborted')) return 'error'
  if (steps.length === 0 || steps.every((step) => step.status === 'queued')) return 'pending'
  if (steps.some((step) => step.status === 'queued')) return 'running'
  return 'done'
}

function firstNonEmptyLine(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean)
  return line || text.trim()
}

function agentStatusIndicator(status: WorkflowAgentView['status']) {
  if (status === 'done') {
    return (
      <span className="quickforge-workflow-detail-status-slot is-done" role="img" aria-label={t('done')}>
        <Check className="size-3" strokeWidth={2.2} aria-hidden="true" />
      </span>
    )
  }
  const icon = status === 'queued'
    ? renderStatusIcon('called')
    : status === 'aborted'
      ? renderStatusIcon('error')
      : renderStatusIcon(status)
  return <span className="quickforge-workflow-detail-status-slot">{icon}</span>
}

/** 把 workflow 工具记录合成为聊天 ToolMessage 需要的 toolCall / result 形状。 */
function workflowToolCall(tool: WorkflowToolView): ToolCall {
  return { type: 'toolCall', id: tool.id, name: tool.name, arguments: tool.args ?? {} }
}

function workflowToolResult(tool: WorkflowToolView): ToolResultMessage | undefined {
  if (tool.status === 'queued') return undefined
  const text = tool.resultPreview || tool.error
  return {
    role: 'toolResult',
    toolCallId: tool.id,
    toolName: tool.name,
    isError: tool.status === 'error' || tool.status === 'aborted',
    content: text ? [{ type: 'text', text }] : [],
    details: tool.startedAt !== undefined || tool.durationMs > 0
      ? {
          quickforgeTiming: {
            ...(tool.startedAt !== undefined ? { startedAt: tool.startedAt } : {}),
            ...(tool.durationMs > 0 ? { durationMs: tool.durationMs } : {}),
          },
        }
      : undefined,
    timestamp: 0,
  }
}

/** 工具行：直接复用聊天工具卡；只有 workflow tool() 行内联展开。 */
function ToolStep({ tool, parallelCount }: { tool: WorkflowToolView; parallelCount?: number }) {
  return (
    <div className="quickforge-workflow-detail-step" data-kind="tool" data-tone={stepTone(tool.status)}>
      <div className="quickforge-workflow-detail-tool-line">
        <ToolMessage
          toolCall={workflowToolCall(tool)}
          result={workflowToolResult(tool)}
          isStreaming={tool.status === 'running'}
        />
        {parallelCount ? (
          <span className="quickforge-workflow-detail-parallel-tag is-tool">
            {t('workflowDetailParallelCount', { count: parallelCount })}
          </span>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Agent 行：只呈现任务名、profile、单步元信息（schema/工具数/耗时）与状态，
 * 点击打开对应子 Agent 运行详情，不内联渲染 subagent 的当前工具跑马灯或内部过程。
 */
function AgentStep({
  block,
  workflowRunId,
  parallelCount,
}: {
  block: WorkflowAgentBlock
  workflowRunId: string
  parallelCount?: number
}) {
  const { agent, ownedTools } = block
  const existing = subagentRunStore.get(`${workflowRunId || 'workflow'}:agent:${agent.id}`)
  const payload = buildWorkflowSubagentRunPayload(workflowRunId, agent, t, { previous: existing })
  if (shouldPublishSubagentRunPayload(payload, existing)) subagentRunStore.publish(payload)
  const disabled = agent.status === 'queued' || !canOpenSubagentRunPayload(payload)
  const open = () => {
    if (disabled) return
    const payloadForOpen = resolveSubagentRunPayloadForOpen(payload, subagentRunStore.get(payload.runId))
    window.dispatchEvent(new CustomEvent(OPEN_SUBAGENT_RUN_EVENT, {
      detail: { runId: payloadForOpen.runId, payload: payloadForOpen },
    }))
  }
  const running = agent.status === 'running'
  const failedErrorLine = (agent.status === 'error' || agent.status === 'aborted') && agent.error
    ? firstNonEmptyLine(agent.error)
    : ''

  return (
    <div className="quickforge-workflow-detail-step" data-kind="agent" data-tone={stepTone(agent.status)}>
      <button
        type="button"
        className="quickforge-workflow-detail-agent"
        title={t('viewSubagentRunDetails')}
        aria-label={`${agent.label} · ${t('viewSubagentRunDetails')}`}
        disabled={disabled}
        onClick={open}
      >
        {renderToolIcon('run_subagent')}
        <span className="quickforge-workflow-detail-agent-main">
          <span
            className={running
              ? 'quickforge-workflow-detail-agent-label quickforge-tool-running-sweep'
              : 'quickforge-workflow-detail-agent-label'}
          >
            {agent.label}
          </span>
          {agent.profile && agent.profile !== agent.label ? (
            <span className="quickforge-workflow-detail-agent-meta">{agent.profile}</span>
          ) : null}
        </span>
        <span className="quickforge-workflow-detail-agent-right">
          {parallelCount ? (
            <span className="quickforge-workflow-detail-parallel-tag">
              {t('workflowDetailParallelCount', { count: parallelCount })}
            </span>
          ) : null}
          {agent.schemaValidated ? (
            <span className="quickforge-workflow-detail-chip is-schema" title={t('workflowAgentSchema')}>
              {t('workflowDetailSchemaShort')}
            </span>
          ) : null}
          {agent.toolCalls > 0 ? (
            <span
              className="quickforge-workflow-detail-chip"
              title={t('workflowAgentToolCalls', { count: agent.toolCalls })}
            >
              {t(agent.toolCalls === 1 ? 'workflowDetailAgentToolsShortOne' : 'workflowDetailAgentToolsShort', {
                count: agent.toolCalls,
              })}
            </span>
          ) : null}
          {agent.durationMs > 0 ? (
            <span className="quickforge-workflow-detail-step-duration">{formatDuration(agent.durationMs)}</span>
          ) : null}
          {agentStatusIndicator(agent.status)}
          {disabled ? (
            <span className="quickforge-workflow-detail-agent-link-spacer" aria-hidden="true" />
          ) : (
            <ExternalLink className="quickforge-workflow-detail-agent-link size-3" strokeWidth={1.8} aria-hidden="true" />
          )}
        </span>
      </button>
      {failedErrorLine ? (
        <div className="quickforge-workflow-detail-agent-error" title={agent.error}>
          {failedErrorLine}
        </div>
      ) : null}
      {ownedTools.length > 0 ? (
        <div className="quickforge-workflow-detail-tools" data-owned="true">
          {ownedTools.map((tool) => (
            <ToolStep key={tool.id} tool={tool} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** 阶段日志：默认收起（错误日志也不自动展开），错误在头部以紧凑计数标明。 */
function PhaseLogs({ logs, logOrigin }: { logs: WorkflowPhaseView['logs']; logOrigin: number }) {
  const [open, setOpen] = useState(false)
  if (logs.length === 0) return null
  const errorCount = logs.filter((log) => log.level === 'error').length
  return (
    <div className="quickforge-workflow-detail-phase-logs" data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="quickforge-workflow-detail-logs-head"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <List className="quickforge-workflow-detail-logs-icon size-3" strokeWidth={1.8} aria-hidden="true" />
        <span className="quickforge-workflow-detail-logs-label">{t('workflowDetailRunLogs')}</span>
        <span className="quickforge-workflow-detail-logs-count">{logs.length}</span>
        {errorCount > 0 ? (
          <span className="quickforge-workflow-detail-logs-flag">
            {t(errorCount === 1 ? 'workflowDetailLogErrorsOne' : 'workflowDetailLogErrors', { count: errorCount })}
          </span>
        ) : null}
        <span className="quickforge-workflow-detail-logs-chevron">{renderToolChevron()}</span>
      </button>
      {open ? (
        <ul className="quickforge-workflow-detail-logs-body">
          {logs.map((log, index) => (
            <li key={`${log.at}:${index}`} data-level={log.level}>
              <time>+{formatDuration(Math.max(0, log.at - logOrigin))}</time>
              <span>{log.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function PhaseSection({
  phase,
  ordinal,
  collapsed,
  onToggleCollapse,
  logOrigin,
  workflowRunId,
  entryIndex,
  timeline,
}: {
  phase: WorkflowPhaseView
  ordinal: number
  collapsed: boolean
  onToggleCollapse: () => void
  logOrigin: number
  workflowRunId: string
  entryIndex: WorkflowEntryIndex
  timeline: WorkflowTimeline
}) {
  const blocks = workflowPhaseBlocks(phase, entryIndex)
  const tone = phaseTone(phase)
  const progress = workflowProgressCounts(phase)
  const failedInPhase = phase.agents.filter((a) => a.status === 'error' || a.status === 'aborted').length
    + phase.tools.filter((tool) => tool.status === 'error' || tool.status === 'aborted').length
  const span = workflowPhaseSpan(phase, timeline)
  const phaseDurationMs = span ? Math.max(0, span.endOffsetMs - span.startOffsetMs) : 0
  const title = phase.title || t('workflowDetailRunLogs')
  const pending = tone === 'pending' && progress.total > 0

  return (
    <section
      className="quickforge-workflow-detail-phase"
      data-tone={tone}
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <button
        type="button"
        className="quickforge-workflow-detail-phase-head"
        aria-expanded={!collapsed}
        onClick={onToggleCollapse}
      >
        <span className="quickforge-workflow-detail-phase-text">
          <span className="quickforge-workflow-detail-phase-index" data-tone={tone}>
            {String(ordinal).padStart(2, '0')}
          </span>
          <span className="quickforge-workflow-detail-phase-name" title={title}>{title}</span>
        </span>
        <span className="quickforge-workflow-detail-phase-meta">
          {failedInPhase > 0 ? (
            <span className="quickforge-workflow-detail-phase-err">
              {t('workflowDetailPhaseFailed', { count: failedInPhase })}
            </span>
          ) : null}
          {pending ? (
            <span className="quickforge-workflow-detail-phase-note">{t('workflowDetailPending')}</span>
          ) : (
            <span className="quickforge-workflow-detail-phase-count">
              {tone === 'running' && progress.total > 0
                ? `${progress.done}/${progress.total}`
                : t('workflowDetailStepCount', { count: progress.total })}
            </span>
          )}
          {phaseDurationMs > 0 ? (
            <span className="quickforge-workflow-detail-phase-duration">{formatDuration(phaseDurationMs)}</span>
          ) : null}
          {renderToolChevron()}
        </span>
      </button>
      {collapsed ? null : (
        <div className="quickforge-workflow-detail-phase-body">
          {blocks.map((block) => {
            if (block.kind === 'parallel') {
              return (
                <div
                  key={block.groupId}
                  className="quickforge-workflow-detail-parallel"
                  data-done={block.allDone ? 'true' : undefined}
                >
                  <div className="quickforge-workflow-detail-parallel-head">
                    <svg
                      className="size-3 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M6 4v16M12 4v16M18 4v16" />
                    </svg>
                    <span>{t('workflowDetailParallelGroup', { count: block.items.length })}</span>
                  </div>
                  {block.items.map((item) => (
                    <AgentStep key={item.agent.id} block={item} workflowRunId={workflowRunId} />
                  ))}
                </div>
              )
            }
            if (block.kind === 'agent') {
              const entry = entryIndex.get(`agent:${block.agent.id}`)
              return (
                <AgentStep
                  key={block.agent.id}
                  block={block}
                  workflowRunId={workflowRunId}
                  parallelCount={entry?.parallelGroupStart ? entry.parallelGroupSize : undefined}
                />
              )
            }
            return (
              <div className="quickforge-workflow-detail-tools" key={`tools:${block.tools[0].id}`}>
                {block.tools.map((tool, toolIndex) => {
                  const entry = entryIndex.get(`tool:${tool.id}`)
                  return (
                    <ToolStep
                      key={tool.id}
                      tool={tool}
                      parallelCount={toolIndex === 0 && entry?.parallelGroupStart ? entry.parallelGroupSize : undefined}
                    />
                  )
                })}
              </div>
            )
          })}
          <PhaseLogs logs={phase.logs} logOrigin={logOrigin} />
        </div>
      )}
    </section>
  )
}

/**
 * 运行级错误横幅：折叠态保持单行紧凑，直接呈现首行摘要与一键定位；
 * 点击就地展开完整堆栈（40vh 内滚动），避免长堆栈把阶段列表挤出可视区。
 */
export function WorkflowErrorBanner({
  error,
  hasFailedSteps,
  onLocate,
}: {
  error: string
  hasFailedSteps: boolean
  onLocate: () => void
}) {
  const [open, setOpen] = useState(false)
  const label = t(open ? 'workflowErrorCollapse' : 'workflowErrorExpand')
  const summary = firstNonEmptyLine(error)
  return (
    <div className="quickforge-workflow-detail-error" data-open={open ? 'true' : undefined} role="alert">
      <div className="quickforge-workflow-detail-error-head">
        <button
          type="button"
          className="quickforge-workflow-detail-error-toggle"
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={() => setOpen((current) => !current)}
        >
          <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="quickforge-workflow-detail-error-summary" title={summary}>{summary}</span>
          <span className="quickforge-workflow-detail-error-chevron">{renderToolChevron()}</span>
        </button>
        {hasFailedSteps ? (
          <button type="button" className="quickforge-workflow-detail-error-jump" onClick={onLocate}>
            {t('workflowDetailLocate')}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="quickforge-workflow-detail-error-body">
          <div className="quickforge-workflow-detail-error-text">{error}</div>
        </div>
      ) : null}
    </div>
  )
}
