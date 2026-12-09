import { beforeEach, describe, expect, it, vi } from 'vitest'

const folding = vi.hoisted(() => ({
  releaseProcessGroups: vi.fn(() => ({ groups: 0, restored: 0, dropped: 0 })),
}))
vi.mock('@/components/chat/panel-decoration/process-folding', () => folding)

import {
  ProcessGroupReleaseBoundary,
  type ProcessGroupReleaseGate,
} from '../../src/components/chat/surface/ChatSurface'
import type {
  AgentMessage,
  AssistantMessage as AssistantMessageType,
  Usage,
} from '../../src/components/chat/surface/ChatTypes'

type BoundaryProps = ProcessGroupReleaseGate & {
  getReleaseRoot: () => HTMLElement | null
  onReleased?: () => void
}

type BoundaryInstance = {
  props: BoundaryProps
  getSnapshotBeforeUpdate(prevProps: BoundaryProps): unknown
  componentDidUpdate(prevProps: BoundaryProps, prevState: unknown, released: unknown): void
  componentWillUnmount(): void
}

function usage(): Usage {
  return {
    input: 10,
    output: 20,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 30,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
  }
}

function assistantMessage(timestamp: number): AssistantMessageType {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'answer' }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: usage(),
    stopReason: 'stop',
    timestamp,
  }
}

function releaseStats(groups: number) {
  return { groups, restored: groups, dropped: 0 }
}

function mounted(props: BoundaryProps): BoundaryInstance {
  return new ProcessGroupReleaseBoundary(props) as unknown as BoundaryInstance
}

const RELEASE_ROOT = () => ({}) as HTMLElement

beforeEach(() => {
  folding.releaseProcessGroups.mockReset()
  folding.releaseProcessGroups.mockReturnValue(releaseStats(0))
})

describe('chat surface process-group release hand-back', () => {
  const messages: AgentMessage[] = [{ role: 'user', content: 'run it', timestamp: 1 }]

  it('re-folds in the same commit that handed the groups back', () => {
    const onReleased = vi.fn()
    const prev: BoundaryProps = {
      messages,
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const next: BoundaryProps = {
      messages: [{ role: 'user', content: 'replaced', timestamp: 7 }],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const instance = mounted(prev)
    folding.releaseProcessGroups.mockReturnValue(releaseStats(1))

    instance.props = next
    const snapshot = instance.getSnapshotBeforeUpdate(prev)
    expect(folding.releaseProcessGroups).toHaveBeenCalledTimes(1)
    expect(onReleased).not.toHaveBeenCalled()

    instance.componentDidUpdate(prev, undefined, snapshot)
    expect(onReleased).toHaveBeenCalledTimes(1)
  })

  it('does not re-fold when no group was handed back', () => {
    const onReleased = vi.fn()
    const prev: BoundaryProps = { messages, getReleaseRoot: RELEASE_ROOT, onReleased }
    const next: BoundaryProps = {
      messages: [{ role: 'user', content: 'replaced', timestamp: 7 }],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const instance = mounted(prev)

    instance.props = next
    const snapshot = instance.getSnapshotBeforeUpdate(prev)
    expect(snapshot).toBe(false)
    instance.componentDidUpdate(prev, undefined, snapshot)
    expect(onReleased).not.toHaveBeenCalled()
  })

  it('skips both halves on a pure streaming frame (fresh partial object, same row sequence)', () => {
    const onReleased = vi.fn()
    const prev: BoundaryProps = {
      messages: [...messages, assistantMessage(9)],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const next: BoundaryProps = {
      messages: [...messages, { ...assistantMessage(9), content: [{ type: 'text', text: 'answ' }] }],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const instance = mounted(prev)

    instance.props = next
    expect(instance.getSnapshotBeforeUpdate(prev)).toBe(false)
    expect(folding.releaseProcessGroups).not.toHaveBeenCalled()
    instance.componentDidUpdate(prev, undefined, false)
    expect(onReleased).not.toHaveBeenCalled()
  })

  it('skips both halves when message_end commits the streaming row under the same identity', () => {
    const onReleased = vi.fn()
    const streaming = assistantMessage(9)
    const prev: BoundaryProps = {
      messages: [...messages, streaming],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const committed = { ...streaming, stopReason: 'stop' as const }
    const next: BoundaryProps = {
      messages: [...messages, committed],
      getReleaseRoot: RELEASE_ROOT,
      onReleased,
    }
    const instance = mounted(prev)

    instance.props = next
    expect(instance.getSnapshotBeforeUpdate(prev)).toBe(false)
    expect(folding.releaseProcessGroups).not.toHaveBeenCalled()
    instance.componentDidUpdate(prev, undefined, false)
    expect(onReleased).not.toHaveBeenCalled()
  })

  it('hands the nodes back on unmount without asking for a re-fold', () => {
    const onReleased = vi.fn()
    const instance = mounted({ messages, getReleaseRoot: RELEASE_ROOT, onReleased })
    folding.releaseProcessGroups.mockReturnValue(releaseStats(1))

    instance.componentWillUnmount()

    expect(folding.releaseProcessGroups).toHaveBeenCalledTimes(1)
    expect(onReleased).not.toHaveBeenCalled()
  })
})
