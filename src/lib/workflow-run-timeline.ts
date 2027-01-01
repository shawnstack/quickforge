import type {
  WorkflowAgentStatus,
  WorkflowAgentView,
  WorkflowPhaseStep,
  WorkflowPhaseView,
  WorkflowRunView,
  WorkflowToolView,
} from './workflow-run-types'

export type WorkflowTimelineEntry = {
  id: string
  kind: 'agent' | 'tool'
  seq: number
  label: string
  phase: string
  status: WorkflowAgentStatus
  startOffsetMs: number
  durationMs: number
  parallel: boolean
  parallelGroupId: string | null
  parallelGroupStart: boolean
  parallelGroupSize: number
}

export type WorkflowTimeline = {
  entries: WorkflowTimelineEntry[]
  totalMs: number
  peakConcurrency: number
  savedMs: number
}

type TimelineSource = {
  id: string
  kind: 'agent' | 'tool'
  seq: number
  label: string
  phase: string
  status: WorkflowAgentStatus
  startedAt?: number
  durationMs: number
}

/**
 * 把阶段内的 Agent 与工具按 `seq` 交错展平，并把连续的 `tool()` 调用合并成
 * 一个 `tools` 步骤。渲染器据此把工具行放进独立的缩进区，形成
 * 「阶段 → Agent → 工具行」的层级，而不是让工具行与 Agent 同级平铺。
 */
export function workflowPhaseSteps(phase: WorkflowPhaseView): WorkflowPhaseStep[] {
  const ordered = [
    ...phase.agents.map((agent) => ({ kind: 'agent' as const, seq: agent.seq, agent })),
    ...phase.tools.map((tool) => ({ kind: 'tool' as const, seq: tool.seq, tool })),
  ].sort((left, right) => left.seq - right.seq)

  const steps: WorkflowPhaseStep[] = []
  let pendingTools: WorkflowToolView[] = []
  const flushTools = () => {
    if (pendingTools.length === 0) return
    steps.push({ kind: 'tools', seq: pendingTools[0].seq, tools: pendingTools })
    pendingTools = []
  }

  for (const step of ordered) {
    if (step.kind === 'tool') {
      pendingTools.push(step.tool)
      continue
    }
    flushTools()
    steps.push({ kind: 'agent', seq: step.agent.seq, agent: step.agent })
  }
  flushTools()
  return steps
}

/**
 * 依据服务端为每个 step 记录的 `startedAt` 与 `durationMs` 还原并发关系、峰值并发与省时统计。
 * 缺 `startedAt` 时按 `seq` 顺序顺延，保持单调但不伪造并行。
 */
export function workflowTimeline(view: WorkflowRunView): WorkflowTimeline {
  const sources: TimelineSource[] = [
    ...view.agents.map((agent) => ({
      id: `agent:${agent.id}`,
      kind: 'agent' as const,
      seq: agent.seq,
      label: agent.label,
      phase: agent.phase,
      status: agent.status,
      ...(agent.startedAt !== undefined ? { startedAt: agent.startedAt } : {}),
      durationMs: agent.durationMs,
    })),
    ...view.tools.map((tool) => ({
      id: `tool:${tool.id}`,
      kind: 'tool' as const,
      seq: tool.seq,
      label: tool.label,
      phase: tool.phase,
      status: tool.status,
      ...(tool.startedAt !== undefined ? { startedAt: tool.startedAt } : {}),
      durationMs: tool.durationMs,
    })),
  ].sort((left, right) => left.seq - right.seq)

  const knownStarts = sources
    .map((source) => source.startedAt)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const base = knownStarts.length > 0
    ? Math.min(...knownStarts)
    : (view.runStartedAt ?? 0)

  let cursor = 0
  const positioned = sources.map((source) => {
    const start = typeof source.startedAt === 'number' && Number.isFinite(source.startedAt)
      ? Math.max(0, source.startedAt - base)
      : cursor
    const durationMs = Math.max(0, source.durationMs)
    cursor = Math.max(cursor, start + durationMs)
    return { ...source, startOffsetMs: start, durationMs }
  })

  // 重叠判定 + 并查集聚合：同一并行组共享 parallelGroupId。
  const overlaps = (a: typeof positioned[number], b: typeof positioned[number]) => (
    a.durationMs > 0 && b.durationMs > 0
    && a.startOffsetMs < b.startOffsetMs + b.durationMs
    && b.startOffsetMs < a.startOffsetMs + a.durationMs
  )
  const parent = positioned.map((_, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    let cursorIndex = index
    while (parent[cursorIndex] !== cursorIndex) {
      const next = parent[cursorIndex]
      parent[cursorIndex] = root
      cursorIndex = next
    }
    return root
  }
  for (let left = 0; left < positioned.length; left += 1) {
    for (let right = left + 1; right < positioned.length; right += 1) {
      if (!overlaps(positioned[left], positioned[right])) continue
      const leftRoot = find(left)
      const rightRoot = find(right)
      if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot
    }
  }

  const groupStartSeqs = new Map<number, number>()
  const groupSizes = new Map<number, number>()
  for (let index = 0; index < positioned.length; index += 1) {
    const root = find(index)
    const current = groupStartSeqs.get(root)
    if (current === undefined || positioned[index].seq < current) {
      groupStartSeqs.set(root, positioned[index].seq)
    }
    groupSizes.set(root, (groupSizes.get(root) ?? 0) + 1)
  }

  const entries: WorkflowTimelineEntry[] = positioned.map((step, index) => {
    const root = find(index)
    const grouped = (groupSizes.get(root) ?? 0) > 1
    const groupStartSeq = groupStartSeqs.get(root)
    return {
      id: step.id,
      kind: step.kind,
      seq: step.seq,
      label: step.label,
      phase: step.phase,
      status: step.status,
      startOffsetMs: step.startOffsetMs,
      durationMs: step.durationMs,
      parallel: grouped,
      parallelGroupId: grouped && groupStartSeq !== undefined ? `pg:${groupStartSeq}` : null,
      parallelGroupStart: grouped && groupStartSeq === step.seq,
      parallelGroupSize: grouped ? (groupSizes.get(root) ?? 0) : 1,
    }
  })

  const spanEnd = entries.reduce((max, entry) => Math.max(max, entry.startOffsetMs + entry.durationMs), 0)
  const totalMs = Math.max(1, spanEnd, view.durationMs)

  const events = entries.flatMap((entry) => {
    if (entry.durationMs <= 0) return []
    return [
      { at: entry.startOffsetMs, delta: 1 },
      { at: entry.startOffsetMs + entry.durationMs, delta: -1 },
    ]
  }).sort((left, right) => left.at - right.at || left.delta - right.delta)
  let active = 0
  let peakConcurrency = 0
  for (const event of events) {
    active += event.delta
    if (active > peakConcurrency) peakConcurrency = active
  }

  const serialMs = entries.reduce((sum, entry) => sum + entry.durationMs, 0)
  return {
    entries,
    totalMs,
    peakConcurrency,
    savedMs: Math.max(0, serialMs - spanEnd),
  }
}

export type WorkflowPhaseSpan = {
  startOffsetMs: number
  endOffsetMs: number
}

/** 阶段跨度：该阶段全部条目的最早起点 → 最晚终点。 */
export function workflowPhaseSpan(phase: WorkflowPhaseView, timeline: WorkflowTimeline): WorkflowPhaseSpan | null {
  const entries = timeline.entries.filter((entry) => entry.phase === phase.title)
  if (entries.length === 0) return null
  const startOffsetMs = Math.min(...entries.map((entry) => entry.startOffsetMs))
  const endOffsetMs = Math.max(...entries.map((entry) => entry.startOffsetMs + entry.durationMs))
  return { startOffsetMs, endOffsetMs }
}

export type WorkflowProgressCounts = {
  done: number
  total: number
  percent: number
}

/** 统计整条工作流或单阶段的已完成步数与总步数（含 Agent 与 workflow tool）。 */
export function workflowProgressCounts(
  items: { agents: WorkflowAgentView[]; tools: WorkflowToolView[] },
): WorkflowProgressCounts {
  const total = items.agents.length + items.tools.length
  if (total === 0) return { done: 0, total: 0, percent: 0 }
  const done = items.agents.filter((agent) => agent.status === 'done').length
    + items.tools.filter((tool) => tool.status === 'done').length
  return { done, total, percent: Math.round((done / total) * 100) }
}

export type WorkflowAgentBlock = {
  kind: 'agent'
  agent: WorkflowAgentView
  ownedTools: WorkflowToolView[]
}

export type WorkflowToolsBlock = {
  kind: 'tools'
  tools: WorkflowToolView[]
}

export type WorkflowParallelBlock = {
  kind: 'parallel'
  groupId: string
  items: WorkflowAgentBlock[]
  allDone: boolean
}

export type WorkflowPhaseBlock = WorkflowAgentBlock | WorkflowToolsBlock | WorkflowParallelBlock

/**
 * 把阶段内的步骤流进一步组织成展示块：
 * 1. 紧随 Agent 的连续 tool() 归入该 Agent 的 ownedTools；阶段开头无前序 Agent 的 tool() 保持顶层 tools 块；
 * 2. 同属一个非空 parallelGroupId 且连续出现的多个 Agent（≥2）归入 parallel 块，由视图用轻左轨串联。
 */
export function workflowPhaseBlocks(
  phase: WorkflowPhaseView,
  entryIndex: ReadonlyMap<string, WorkflowTimelineEntry>,
): WorkflowPhaseBlock[] {
  const steps = workflowPhaseSteps(phase)
  const units: Array<WorkflowAgentBlock | WorkflowToolsBlock> = []

  for (const step of steps) {
    if (step.kind === 'agent') {
      units.push({ kind: 'agent', agent: step.agent, ownedTools: [] })
      continue
    }
    const previous = units[units.length - 1]
    if (previous && previous.kind === 'agent') {
      previous.ownedTools.push(...step.tools)
    } else {
      units.push({ kind: 'tools', tools: step.tools })
    }
  }

  const blocks: WorkflowPhaseBlock[] = []
  let index = 0
  while (index < units.length) {
    const unit = units[index]
    if (unit.kind !== 'agent') {
      blocks.push(unit)
      index += 1
      continue
    }
    const groupId = entryIndex.get(`agent:${unit.agent.id}`)?.parallelGroupId ?? null
    if (!groupId) {
      blocks.push(unit)
      index += 1
      continue
    }
    const grouped: WorkflowAgentBlock[] = [unit]
    let cursor = index + 1
    while (cursor < units.length) {
      const next = units[cursor]
      if (next.kind !== 'agent') break
      const nextGroupId = entryIndex.get(`agent:${next.agent.id}`)?.parallelGroupId ?? null
      if (nextGroupId !== groupId) break
      grouped.push(next)
      cursor += 1
    }
    if (grouped.length >= 2) {
      const allDone = grouped.every(
        (item) => item.agent.status === 'done' && item.ownedTools.every((tool) => tool.status === 'done'),
      )
      blocks.push({ kind: 'parallel', groupId, items: grouped, allDone })
    } else {
      blocks.push(unit)
    }
    index = cursor
  }

  return blocks
}
