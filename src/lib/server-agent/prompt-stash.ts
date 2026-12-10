import { normalizeSelectedCapabilities } from '@/lib/selected-capabilities'
import type { FileContextReference, PromptCapabilitySelection } from '../server-agent-types'

export interface ConsumedPromptStash {
  selectedCapabilities: PromptCapabilitySelection[]
  contextReferences: FileContextReference[]
  selectedCommand: { type: 'plan' } | undefined
}

/** 管理下一轮 prompt 的一次性暂存项（能力选择、文件上下文引用与 plan 模式）。 */
export class PromptStash {
  private capabilities: PromptCapabilitySelection[] = []
  private contextReferences: FileContextReference[] = []
  private onContextReferencesConsumed?: () => void
  private planMode = false
  private onPlanModeConsumed?: () => void

  setCapabilities(capabilities: PromptCapabilitySelection[]): void {
    this.capabilities = normalizeSelectedCapabilities(capabilities)
  }

  setContextReferences(references: FileContextReference[], onConsumed?: () => void): void {
    this.contextReferences = Array.isArray(references) ? references.slice(0, 8) : []
    this.onContextReferencesConsumed = this.contextReferences.length > 0 ? onConsumed : undefined
  }

  setPromptMode(mode: 'plan' | 'ask' | null, onConsumed?: () => void): void {
    this.planMode = mode === 'plan'
    this.onPlanModeConsumed = mode ? onConsumed : undefined
  }

  setPlanMode(mode: boolean, onConsumed?: () => void): void {
    this.setPromptMode(mode ? 'plan' : null, onConsumed)
  }

  /** 原子取出并清空暂存项，同时触发已消费回调。 */
  consume(): ConsumedPromptStash {
    const selectedCapabilities = normalizeSelectedCapabilities(this.capabilities)
    const contextReferences = this.contextReferences
    const selectedCommand = this.planMode ? { type: 'plan' as const } : undefined
    this.capabilities = []
    this.contextReferences = []
    const onContextReferencesConsumed = this.onContextReferencesConsumed
    this.onContextReferencesConsumed = undefined
    onContextReferencesConsumed?.()
    if (this.planMode) {
      this.planMode = false
      const onConsumed = this.onPlanModeConsumed
      this.onPlanModeConsumed = undefined
      onConsumed?.()
    }
    return { selectedCapabilities, contextReferences, selectedCommand }
  }
}
