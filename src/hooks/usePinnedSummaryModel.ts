import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { GoalState } from '@/lib/goal'
import { syncGoalUiState } from '@/lib/goal-ui'
import { shouldInvalidatePinnedSummary } from '@/lib/pinned-summary-events'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import {
  MAX_TERMINAL_SUBAGENT_RUNS,
  extractLatestTerminalSubagentRuns,
  extractRunningSubagentRuns,
} from '@/lib/subagent-run-detail'
import {
  extractLatestTodoWriteSnapshot,
  readLatestTodoWriteSnapshot,
  type BackgroundCommandSummary,
  type TodoWriteMessage,
} from '@/components/chat/panel-decoration'
import { t } from '@/lib/i18n'

const EMPTY_MESSAGES: AgentMessage[] = []
const botActivityEvents = new Set([
  'agent_start', 'agent_end', 'messages_replaced', 'state', 'error',
  'tool_approval_required', 'ask_user_required', 'ask_user_answered',
])

type PinnedSummaryAgent = {
  state: {
    messages: AgentMessage[]
    pendingToolCalls: Set<string>
    isStreaming?: boolean
    backgroundCommands?: BackgroundCommandSummary[]
    goal?: GoalState | null
  }
  sessionId?: string
  sessionSource?: string
  subscribe: (listener: (event: { type?: string }) => void) => () => void
}

function backgroundMessageFingerprint(messages: readonly AgentMessage[]): string {
  let count = 0
  let lastMark = ''
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as { role?: string; toolCallId?: string; timestamp?: unknown; details?: Record<string, unknown> }
    const details = message.details
    if (!details || typeof details !== 'object') continue
    if (details.quickforgeBackgroundCommand || details.background === true) {
      count += 1
      if (!lastMark) {
        lastMark = `${message.toolCallId ?? ''}:${String(details.running ?? '')}:${String(message.timestamp ?? '')}`
      }
    }
  }
  return `${count}:${lastMark}`
}

/** 计算置顶摘要实际依赖的轻量投影签名，普通读写工具调用不触发全应用顶层重渲染。 */
export function computePinnedSummarySignature(
  agent: PinnedSummaryAgent | null,
  goalEnabled: boolean,
): string {
  if (!agent) return ''
  const messages = agent.state.messages ?? EMPTY_MESSAGES
  const pending = agent.state.pendingToolCalls
  const todoKey = readLatestTodoWriteSnapshot(messages as unknown as TodoWriteMessage[])?.key ?? ''
  const mode = getCachedToolDisplaySettings().toolDisplayMode
  const running = extractRunningSubagentRuns(messages, pending, mode, t)
  const terminal = extractLatestTerminalSubagentRuns(messages, pending, mode, t, MAX_TERMINAL_SUBAGENT_RUNS)
  const runningSig = running.map((item) => `${item.runId}:${item.status}:${item.toolCalls ?? ''}`).join(',')
  const terminalSig = terminal.map((item) => `${item.runId}:${item.status}:${item.toolCalls ?? ''}`).join(',')
  const bgCommands = agent.state.backgroundCommands ?? []
  const bgCmdSig = bgCommands.map((cmd) => `${cmd.taskId}:${cmd.toolCallId ?? ''}:${cmd.startedAt ?? ''}`).join(',')
  const bgMsgSig = backgroundMessageFingerprint(messages)
  const goal = goalEnabled ? agent.state.goal ?? null : null
  const goalSig = goal ? `${goal.id}:${goal.revision}:${goal.status}:${goal.updatedAt ?? ''}` : ''
  return `${todoKey}|${runningSig}|${terminalSig}|${bgCmdSig}|${bgMsgSig}|${goalSig}`
}

/**
 * Derives the pinned-summary view model from the current agent snapshot.
 *
 * `revision` is bumped by App on the agent events that can change these
 * projections; in-place agent state updates do not change the agent identity.
 */
export function usePinnedSummaryModel({
  agent,
  currentSessionId,
}: {
  agent: PinnedSummaryAgent | null
  currentSessionId?: string
}) {
  const [revision, setRevision] = useState(0)
  const goalSource = agent?.sessionSource
  const isBotSession = agent?.sessionId?.startsWith('bot-') === true
  const goalEnabled = goalSource !== 'acp' && !isBotSession
  const signatureRef = useRef<string | null>(null)

  useEffect(() => {
    if (!agent) {
      signatureRef.current = null
      return undefined
    }
    const bot = agent.sessionId?.startsWith('bot-')
    signatureRef.current = computePinnedSummarySignature(agent, goalEnabled)
    return agent.subscribe((event) => {
      const type = String(event.type ?? '')
      if (bot && (botActivityEvents.has(type) || (type === 'message_end' && agent.state.messages.at(-1)?.role === 'assistant' && !agent.state.isStreaming))) {
        signatureRef.current = null
        setRevision((value) => value + 1)
        return
      }
      if (!shouldInvalidatePinnedSummary(type)) return
      const nextSignature = computePinnedSummarySignature(agent, goalEnabled)
      if (nextSignature === signatureRef.current) return
      signatureRef.current = nextSignature
      setRevision((value) => value + 1)
    })
  }, [agent, goalEnabled])

  const invalidate = useCallback(() => {
    signatureRef.current = null
    setRevision((value) => value + 1)
  }, [])

  const messages = agent?.state.messages ?? EMPTY_MESSAGES
  const pendingToolCalls = agent?.state.pendingToolCalls

  const todos = useMemo(() => (
    isBotSession ? [] : extractLatestTodoWriteSnapshot(messages)?.todos ?? []
  // eslint-disable-next-line react-hooks/exhaustive-deps -- revision tracks in-place agent state updates.
  ), [agent, isBotSession, revision])

  const subagentRuns = useMemo(() => extractLatestTerminalSubagentRuns(
    messages,
    pendingToolCalls,
    getCachedToolDisplaySettings().toolDisplayMode,
    t,
    MAX_TERMINAL_SUBAGENT_RUNS,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- revision tracks in-place agent state updates.
  ), [agent, revision])

  const backgroundCommands = useMemo(() => (
    agent?.state.backgroundCommands ?? []
  // eslint-disable-next-line react-hooks/exhaustive-deps -- revision tracks in-place agent state updates.
  ), [agent, revision])

  const runningSubagentRuns = useMemo(() => extractRunningSubagentRuns(
    messages,
    pendingToolCalls,
    getCachedToolDisplaySettings().toolDisplayMode,
    t,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- revision tracks in-place agent state updates.
  ), [agent, revision])

  const goal = useMemo(() => (
    goalEnabled ? agent?.state.goal ?? null : null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- revision tracks in-place agent state updates.
  ), [agent, goalEnabled, revision])

  const goalSessionId = agent?.sessionId ?? currentSessionId ?? goal?.sessionId ?? ''

  useEffect(() => {
    syncGoalUiState(goalSessionId, goal)
  }, [goal, goalSessionId])

  return {
    messages,
    botMessages: useMemo(() => ({ messages, revision }), [messages, revision]),
    todos,
    subagentRuns,
    backgroundCommands,
    runningSubagentRuns,
    goal,
    goalEnabled,
    goalSessionId,
    invalidate,
  }
}
