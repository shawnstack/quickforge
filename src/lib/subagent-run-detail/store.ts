import { MAX_SUBAGENT_RUN_SNAPSHOTS, type SubagentRunListener, type SubagentRunPayload } from './types'

export class SubagentRunStore {
  private readonly snapshots = new Map<string, SubagentRunPayload>()
  private readonly listeners = new Set<SubagentRunListener>()

  /** 发布最新快照；与现有快照指纹相同时去重返回 false。 */
  publish(payload: SubagentRunPayload): boolean {
    if (!payload.runId) return false
    const existing = this.snapshots.get(payload.runId)
    if (existing && existing.fingerprint === payload.fingerprint) return false
    if (!existing && this.snapshots.size >= MAX_SUBAGENT_RUN_SNAPSHOTS) {
      const oldestKey = this.snapshots.keys().next().value
      if (oldestKey !== undefined) this.snapshots.delete(oldestKey)
    }
    this.snapshots.set(payload.runId, payload)
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(payload)
      } catch {
        // 订阅方异常不应破坏发布链，也不应阻止其他订阅者收到更新。
      }
    }
    return true
  }

  get(runId: string): SubagentRunPayload | undefined {
    return this.snapshots.get(runId)
  }

  /** 按首次插入顺序返回全部快照；供会话级指示器枚举嵌套运行（如 workflow agent）。 */
  list(): SubagentRunPayload[] {
    return Array.from(this.snapshots.values())
  }

  /** 订阅全部更新，返回取消订阅函数。 */
  subscribe(listener: SubagentRunListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 仅清空快照缓存；订阅者集合保持不变（订阅关系与数据生命周期分离）。 */
  clear(): void {
    this.snapshots.clear()
  }

  get size(): number {
    return this.snapshots.size
  }
}

export const subagentRunStore = new SubagentRunStore()

class ActiveSubagentRunStore {
  private runId: string | undefined
  private readonly listeners = new Set<() => void>()

  get(): string | undefined {
    return this.runId
  }

  set(runId: string | undefined): void {
    if (this.runId === runId) return
    this.runId = runId
    for (const listener of Array.from(this.listeners)) {
      try {
        listener()
      } catch {
        continue
      }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const activeSubagentRunStore = new ActiveSubagentRunStore()
