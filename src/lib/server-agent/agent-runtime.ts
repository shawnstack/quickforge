import type { AgentEvent } from '@earendil-works/pi-agent-core'
import { t } from '@/lib/i18n'
import { getCachedToolDisplaySettings } from '@/lib/tool-display-settings'
import { SubagentRunEventPublisher } from '../subagent-run-detail'
import { WorkflowAgentRunEventPublisher } from '../workflow-agent-run-events'
import type { ServerAgentEvent } from '../server-agent-types'

const SSE_WATCHDOG_INTERVAL_MS = 5000
const SSE_SILENCE_RECOVERY_MS = 15000

/** 维护按监听器身份去重且保持 live 迭代顺序的事件订阅总线。 */
export class AgentEventBus {
  private listeners = new Map<
    ((event: AgentEvent) => void) | ((event: ServerAgentEvent) => void),
    (event: ServerAgentEvent) => void
  >()

  subscribe(listener: (event: AgentEvent) => void): () => void {
    if (!this.listeners.has(listener)) {
      this.listeners.set(listener, (event) => { listener(event as AgentEvent) })
    }
    return () => { this.listeners.delete(listener) }
  }

  subscribeEvents(listener: (event: ServerAgentEvent) => void): () => void {
    if (!this.listeners.has(listener)) this.listeners.set(listener, listener)
    return () => { this.listeners.delete(listener) }
  }

  dispatch(event: ServerAgentEvent): void {
    for (const listener of this.listeners.values()) {
      try {
        listener(event)
      } catch {
        continue
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}

/** 跟踪 SSE 服务端版本号单调性并在流式静默超时后触发兜底轮询。 */
export class SseStateWatchdog {
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private readonly isDisposed: () => boolean
  private readonly isStreaming: () => boolean
  private readonly onSilenceRecovery: () => void
  lastEventAt = Date.now()
  lastServerStateVersion: number

  constructor(
    initialServerStateVersion: number,
    isDisposed: () => boolean,
    isStreaming: () => boolean,
    onSilenceRecovery: () => void,
  ) {
    this.lastServerStateVersion = initialServerStateVersion
    this.isDisposed = isDisposed
    this.isStreaming = isStreaming
    this.onSilenceRecovery = onSilenceRecovery
  }

  noteEvent(event: Record<string, unknown>): boolean {
    this.lastEventAt = Date.now()
    const stateVersion = event.stateVersion
    if (typeof stateVersion === 'number' && Number.isFinite(stateVersion)) {
      if (stateVersion < this.lastServerStateVersion) return false
      this.lastServerStateVersion = stateVersion
    }
    return true
  }

  start(): void {
    if (this.pollTimer || this.isDisposed()) return
    this.lastEventAt = Date.now()
    this.pollTimer = setInterval(() => {
      if (this.isDisposed() || !this.isStreaming()) {
        this.stop()
        return
      }
      if (Date.now() - this.lastEventAt < SSE_SILENCE_RECOVERY_MS) return
      this.onSilenceRecovery()
    }, SSE_WATCHDOG_INTERVAL_MS)
  }

  stop(): void {
    if (!this.pollTimer) return
    clearInterval(this.pollTimer)
    this.pollTimer = null
  }
}

/** 统一创建子代理与工作流运行事件发布器，共享工具展示模式读取器。 */
export function createRunEventPublishers(): {
  subagentRunPublisher: SubagentRunEventPublisher
  workflowAgentRunPublisher: WorkflowAgentRunEventPublisher
} {
  const options = {
    t,
    getToolDisplayMode: () => getCachedToolDisplaySettings().toolDisplayMode,
  }
  return {
    subagentRunPublisher: new SubagentRunEventPublisher(options),
    workflowAgentRunPublisher: new WorkflowAgentRunEventPublisher(options),
  }
}
