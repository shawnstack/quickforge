import { useMemo } from 'react'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ServerAgentPendingAsk, ServerAgentPendingToolApproval } from '@/lib/server-agent-types'
import type { GoalState } from '@/lib/goal'
import { getAppLanguage, getDateLocale } from '@/lib/i18n'
import { assistantText } from '@/lib/message-utils'
import { extractSessionArtifacts } from '@/lib/tool-artifacts'
import type { TodoWriteItem } from '../chat/panel-decoration'
import { isBotHeartbeatMessage } from '../chat/surface/bot-heartbeat-message'
import { isCompactionMessage } from '../chat/surface/compaction-message'
import type { ReflectionEvent } from '../chat/surface/bot-reflection-events'
import { reflectionLabels } from '../chat/surface/bot-reflection-labels'
import { useBotReflectionTimeline } from '../chat/surface/useBotReflectionTimeline'
import type { BotSummary } from './bots-data'

export type BotSummaryInput = {
  bot: BotSummary
  state: {
    isStreaming?: boolean
    pendingAsk?: ServerAgentPendingAsk | null
    pendingToolApproval?: ServerAgentPendingToolApproval | null
  }
  visit?: { since: number; returnedAt: number }
  snapshot: { messages: AgentMessage[]; revision: number }
  openSettings: (bot: BotSummary) => void
  showChat: () => void
}

type Activity = {
  time: number
  text: string
  files?: string[]
  target: { index: number; timestamp: number } | { runId: string }
}

const labels = {
  zh: {
    idle: '待机', working: '执行中', waiting: '等你回复', approve: '等待审批', reflecting: '自省中', error: '心跳异常',
    answer: '去回答', review: '查看审批', settings: '查看心跳设置', process: '查看自省过程',
    recent: '最近动态', away: '你离开后', next: '下次心跳', off: '心跳已关闭', last: '最近自省',
    check: '正在处理当前任务', report: '有事找你', pending: '等待调度', interval: (n: number) => `每 ${n} 分钟`,
    failed: (n: number) => `连续失败 ${n} 次`, more: (n: number) => `再显示 ${n} 条`,
  },
  en: {
    idle: 'Idle', working: 'Working', waiting: 'Needs a reply', approve: 'Needs approval', reflecting: 'Reflecting', error: 'Heartbeat error',
    answer: 'Reply in chat', review: 'Review request', settings: 'Heartbeat settings', process: 'View reflection',
    recent: 'Recent activity', away: 'While you were away', next: 'Next heartbeat', off: 'Heartbeat off', last: 'Last reflection',
    check: 'Working on the current task', report: 'Needs your attention', pending: 'Not scheduled', interval: (n: number) => `Every ${n} min`,
    failed: (n: number) => `Failed ${n}×`, more: (n: number) => `Show ${n} more`,
  },
}

export function activityTime(value: string | number | null) {
  if (value == null) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const now = new Date()
  const today = now.toDateString() === date.toDateString()
  return date.toLocaleString(getDateLocale(), {
    month: today ? undefined : 'numeric', day: today ? undefined : 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

/** Each completed turn contributes its final reply, never tool arguments, intermediate reasoning or a silent heartbeat. */
export function botReplies(messages: AgentMessage[], streaming: boolean, language = getAppLanguage()): Activity[] {
  const result: Activity[] = []
  let start = -1
  let index = -1
  let files: string[] = []
  function finish() {
    const message = messages[index]
    if (message?.role !== 'assistant' || (message.stopReason && message.stopReason !== 'stop') || isCompactionMessage(message)) return
    const time = typeof message.timestamp === 'number' ? message.timestamp : Date.parse(message.timestamp)
    if (!Number.isFinite(time)) return
    const raw = typeof message.content === 'string' ? String(message.content).trim() : assistantText(message)
    const first = raw.split('\n', 1)[0].replace(/^[#>*_`\s-]+/, '')
    const report = first.match(/^(?:\[报告\]|【报告】)\s*(?:\*\*|__|`)?\s*[:：\-—]*\s*(.*)$/)
    if (isBotHeartbeatMessage(messages[start]) && !report) return
    const text = (report ? report[1] || labels[language].report : raw)
      .replace(/<next>[\s\S]*$/i, '').replace(/<card[^>]*>[\s\S]*?<\/card>/gi, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^[#>\s-]+|[*`]+/g, '').replace(/\s+/g, ' ').trim()
    if (!text && !files.length) return
    result.push({ time, text: text || files[0], files, target: { index, timestamp: time } })
  }
  messages.forEach((message, i) => {
    if (message.role === 'user' || message.role === 'user-with-attachments') {
      finish()
      start = i
      index = -1
      files = []
    } else if (message.role === 'assistant') {
      index = i
    } else if (message.role === 'toolResult' && !message.isError && (message.toolName === 'present_files' || message.toolName === 'write_file')) {
      for (const file of extractSessionArtifacts([message])) {
        const name = file.title || file.path?.split(/[/\\]/).pop()
        if (name && !files.includes(name)) files.push(name)
      }
    }
  })
  if (!streaming) finish()
  return result
}

function reflectionActivity(event: ReflectionEvent): Activity {
  const l = reflectionLabels(event)
  return {
    time: Date.parse(event.endedAt ?? event.startedAt),
    text: l.facts.organize || l.title[event.status],
    target: { runId: event.id },
  }
}

export function botActivityState(input: BotSummaryInput, events: ReflectionEvent[], todos: TodoWriteItem[], goal: GoalState | null | undefined, running: number) {
  const { bot, state } = input
  const l = labels[getAppLanguage()]
  const beat = bot.heartbeat
  const next = beat.enabled ? activityTime(beat.nextRunAt) || l.pending : l.off
  const error = beat.enabled && beat.lastError
  const ask = state.pendingAsk
  const approval = state.pendingToolApproval
  const reflection = events.at(-1)
  const current = todos.find(todo => todo.status === 'in_progress')
  const activeGoal = goal && ['planning', 'running', 'verifying'].includes(goal.status) ? goal.objective : undefined
  const working = state.isStreaming || bot.busy || running > 0 || activeGoal
  const count = todos.filter(todo => todo.status === 'completed').length
  const progress = current ? `${count}/${todos.length}` : ''
  const failure = beat.consecutiveFailures ? l.failed(beat.consecutiveFailures) : ''
  function status(): {
    mode: 'waiting' | 'thinking' | 'working' | 'alert' | 'idle'
    title: string; text: string; detail?: string; action?: string
    askId?: string; toolCallId?: string; runId?: string
  } {
    if (ask?.questions?.[0] && (!ask.sessionId || ask.sessionId === bot.sessionId)) {
      return { mode: 'waiting', title: l.waiting, text: ask.questions[0].question, action: l.answer, askId: ask.askId }
    }
    if (approval && (!approval.sessionId || approval.sessionId === bot.sessionId)) {
      return { mode: 'waiting', title: l.approve, text: approval.toolName, action: l.review, toolCallId: approval.toolCallId }
    }
    if (reflection?.status === 'running') {
      const text = reflectionLabels(reflection).stage[reflection.stage]
      return { mode: 'thinking', title: l.reflecting, text, action: l.process, runId: reflection.id, detail: text }
    }
    if (working) return { mode: 'working', title: l.working, text: current?.content || activeGoal || l.check, detail: [current?.content, progress].filter(Boolean).join(' · ') }
    if (error) return { mode: 'alert', title: l.error, text: error, detail: failure, action: l.settings }
    return { mode: 'idle', title: l.idle, text: '', detail: beat.enabled ? `${l.next} ${next}` : next }
  }
  const hero = status()
  return { hero, l, error, failure, next, reflection, bot, capsule: [hero.title, hero.detail].filter(Boolean).join(' · ') }
}

export function useBotPinnedSummary(input: BotSummaryInput | undefined, visible: boolean, todos: TodoWriteItem[], goal: GoalState | null | undefined, running: number) {
  const bot = visible ? input?.bot : undefined
  const events = useBotReflectionTimeline(bot?.id, bot?.sessionId ?? undefined)
  const snapshot = bot && input?.snapshot
  const streaming = Boolean(input?.state.isStreaming)
  const language = getAppLanguage()
  const replies = useMemo(() => snapshot ? botReplies(snapshot.messages, streaming, language) : [], [snapshot, streaming, language])
  const activities = useMemo(() => {
    const completed = events.filter(event => event.status !== 'running' && event.status !== 'unchanged' && event.status !== 'interrupted')
    return [...replies, ...completed.map(reflectionActivity)].sort((a, b) => b.time - a.time)
  }, [replies, events])
  if (!input || !bot) return null
  const { visit } = input
  const away = visit ? activities.filter(item => item.time > visit.since && item.time <= visit.returnedAt) : []
  return { ...botActivityState(input, events, todos, goal, running), activities, away }
}

export type BotPinnedView = NonNullable<ReturnType<typeof useBotPinnedSummary>>
