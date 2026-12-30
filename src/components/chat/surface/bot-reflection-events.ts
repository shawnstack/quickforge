import { createContext } from 'react'
import { isRenderableMessage } from './content-parts'
import type { AgentMessage } from './ChatTypes'

export const BotReflectionContext = createContext<string | undefined>(undefined)

export type ReflectionEvent = {
  id: string
  botId: string
  sessionId: string
  startedAt: string
  endedAt: string | null
  depth: 'light' | 'deep'
  trigger: 'manual' | 'scheduled'
  stage: 'collect' | 'compare' | 'analyze' | 'organize' | 'save'
  status: 'running' | 'done' | 'unchanged' | 'interrupted' | 'failed' | 'conflict'
  revision: number
  messageCount?: number
  scriptCount?: number
  duplicateCount?: number
  mergedCount?: number
  changedFileCount?: number
  toolCallCount?: number
  limited?: string[]
  restored?: boolean
}

/** Assign each run to the first later real row, or to the tail of the last window. */
export function reflectionSlots(events: readonly ReflectionEvent[], messages: AgentMessage[], start: number, rowCount: number, partial: boolean) {
  const slots = new Map<number, ReflectionEvent[]>()
  if (!events.length) return slots
  let next = 0
  let row = 0
  const place = (event: ReflectionEvent) => {
    const group = slots.get(row)
    if (group) group.push(event)
    else slots.set(row, [event])
  }
  for (let i = start; i < messages.length; i++) {
    const message = messages[i]
    if (!isRenderableMessage(message)) continue
    if (row === rowCount) return slots
    const time = typeof message.timestamp === 'number' ? message.timestamp : Date.parse(message.timestamp)
    if (row === 0 && (start > 0 || partial)) {
      let previous = time
      for (let j = start - 1; j >= 0; j--) {
        const prior = messages[j]
        if (!isRenderableMessage(prior)) continue
        previous = typeof prior.timestamp === 'number' ? prior.timestamp : Date.parse(prior.timestamp)
        break
      }
      while (next < events.length && Date.parse(events[next].startedAt) < previous) next++
    }
    while (next < events.length && Date.parse(events[next].startedAt) < time) place(events[next++])
    row++
  }
  if (row === rowCount) while (next < events.length) place(events[next++])
  return slots
}
