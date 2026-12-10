import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'

import type { GoalAction, GoalState } from '@/lib/goal'

export type GoalUiMockState = {
  pending: boolean
  dirty: boolean
  error: string | null
}

export type GoalControlStripComponent = ComponentType<{
  sessionId: string
  goal: GoalState | null
  enabled: boolean
  onAction: (action: GoalAction, objective?: string) => Promise<void>
}>

export type GoalControlStripHarness = {
  container: HTMLDivElement
  onAction: ReturnType<typeof vi.fn<(action: GoalAction, objective?: string) => Promise<void>>>
  render: (current: GoalState | null, enabled?: boolean) => void
  strip: () => HTMLElement | null
  q: <T extends HTMLElement>(selector: string) => T | null
  click: (selector: string) => void
  unmount: () => void
}

/** 共享的 goal-ui 状态桩，供各个控制条渲染测试文件复用并观测动作与订阅。 */
export const goalUi = {
  state: { pending: false, dirty: false, error: null as string | null } as GoalUiMockState,
  listeners: new Set<() => void>(),
  openSummary: [] as Array<{ sessionId: string; goalId: string; view: string }>,
  actions: [] as Array<{ action: GoalAction; execute: () => Promise<unknown> }>,
  setState(patch: Partial<GoalUiMockState>) {
    Object.assign(this.state, patch)
    for (const listener of [...this.listeners]) listener()
  },
  reset() {
    this.state = { pending: false, dirty: false, error: null }
    this.listeners.clear()
    this.openSummary.length = 0
    this.actions.length = 0
  },
}

/** 构造与 `@/lib/goal-ui` 导出形状一致的模块 mock，统一代理到 `goalUi`。 */
export function createGoalUiModuleMock() {
  return {
    getGoalUiState: () => ({ ...goalUi.state, draft: null }),
    subscribeGoalUi: (_sessionId: string, _goalId: string, listener: () => void) => {
      goalUi.listeners.add(listener)
      return () => goalUi.listeners.delete(listener)
    },
    requestOpenGoalSummary: (sessionId: string, goalId: string, view: string) => {
      goalUi.openSummary.push({ sessionId, goalId, view })
    },
    runGoalUiAction: async (_sessionId: string, _goalId: string, action: GoalAction, execute: () => Promise<unknown>) => {
      goalUi.actions.push({ action, execute })
      goalUi.setState({ pending: true })
      try {
        await execute()
        goalUi.setState({ pending: false, error: null })
      } catch (error) {
        goalUi.setState({ pending: false, error: error instanceof Error && error.message ? error.message : 'goalActionFailed' })
      }
    },
  }
}

/** 构造默认的 GoalState 测试夹具。 */
export function goal(overrides: Partial<GoalState> = {}): GoalState {
  return {
    id: 'goal-1',
    sessionId: 'session-1',
    revision: 3,
    objective: 'Ship the goal UI',
    status: 'running',
    criteria: [],
    scope: [],
    summary: '',
    budget: { maxIterations: 12, maxActiveDurationMs: 1_200_000 },
    usage: { iterations: 4, activeDurationMs: 300_000 },
    evidence: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

/** 挂载 GoalControlStrip 的 jsdom 渲染夹具，隔离每个用例的容器与 mock 状态。 */
export function createGoalControlStripHarness(Component: GoalControlStripComponent): GoalControlStripHarness {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  goalUi.reset()
  const onAction = vi.fn<(action: GoalAction, objective?: string) => Promise<void>>(async () => undefined)

  function render(current: GoalState | null, enabled = true) {
    act(() => {
      root.render(createElement(Component, {
        sessionId: 'session-1',
        goal: current,
        enabled,
        onAction,
      }))
    })
  }

  const strip = () => container.querySelector<HTMLElement>('.quickforge-goal-strip')
  const q = <T extends HTMLElement>(selector: string) => container.querySelector<T>(selector)
  const click = (selector: string) => {
    act(() => { q<HTMLButtonElement>(selector)!.click() })
  }
  const unmount = () => {
    act(() => root.unmount())
    container.remove()
  }

  return { container, onAction, render, strip, q, click, unmount }
}
