import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { extractTurnArtifacts, turnRollbackKey, type AiTurnArtifact, type AiTurnArtifactKind } from '@/lib/tool-artifacts'
import { t } from '@/lib/i18n'

const INCLUDED_SOURCES = new Set<AiTurnArtifact['source']>(['write_file', 'edit_file', 'present_files'])

export const ARTIFACT_KIND_LABELS: Record<AiTurnArtifactKind, string> = {
  html: 'HTML',
  image: 'IMG',
  markdown: 'MD',
  code: 'CODE',
  pdf: 'PDF',
  docx: 'DOCX',
  excel: 'XLSX',
  pptx: 'PPTX',
  unknown: 'FILE',
}

const ARTIFACT_KIND_CATEGORY_KEYS: Record<AiTurnArtifactKind, string> = {
  html: 'assistantArtifactCategoryWeb',
  image: 'assistantArtifactCategoryImage',
  markdown: 'assistantArtifactCategoryDocument',
  code: 'assistantArtifactCategoryCode',
  pdf: 'assistantArtifactCategoryDocument',
  docx: 'assistantArtifactCategoryDocument',
  excel: 'assistantArtifactCategorySpreadsheet',
  pptx: 'assistantArtifactCategoryPresentation',
  unknown: 'assistantArtifactCategoryFile',
}

const MAX_EXPANDED_ENTRIES = 500
const expandedCardState = new Map<string, boolean>()

/** 读取某个会话下某回合文件变更卡的展开状态（默认折叠）。 */
export function readArtifactCardExpanded(scopeKey: string, turnKey: string): boolean {
  const fullKey = `${scopeKey}:${turnKey}`
  const value = expandedCardState.get(fullKey)
  if (value === undefined) return false
  expandedCardState.delete(fullKey)
  expandedCardState.set(fullKey, value)
  return value
}

/** 写入某回合文件变更卡的展开状态，超上限时按最久未使用淘汰。 */
export function writeArtifactCardExpanded(scopeKey: string, turnKey: string, expanded: boolean): void {
  const fullKey = `${scopeKey}:${turnKey}`
  expandedCardState.delete(fullKey)
  expandedCardState.set(fullKey, expanded)
  while (expandedCardState.size > MAX_EXPANDED_ENTRIES) {
    const oldest = expandedCardState.keys().next().value
    if (oldest === undefined) break
    expandedCardState.delete(oldest)
  }
}

/** 清理测试或指定会话作用域下的产物卡展开态缓存。 */
export function clearArtifactCardExpandedScope(scopeKey?: string): void {
  if (!scopeKey) {
    expandedCardState.clear()
    return
  }
  const prefix = `${scopeKey}:`
  for (const key of [...expandedCardState.keys()]) {
    if (key.startsWith(prefix)) expandedCardState.delete(key)
  }
}

export type TurnArtifactCardPlan = {
  turnKey: string
  presented: AiTurnArtifact[]
  changed: AiTurnArtifact[]
  total: { added: number; removed: number }
  hasDiff: boolean
  turnIds: string[]
  rollbackKey: string
}

function isUserTurnBoundary(message: { role?: string }): boolean {
  return message.role === 'user' || message.role === 'user-with-attachments'
}

export function artifactFileName(path: string): string {
  return path.replace(/\\/g, '/').split('/').pop() || path
}

export function artifactFileDirectory(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const separator = normalized.lastIndexOf('/')
  return separator > 0 ? normalized.slice(0, separator) : '.'
}

export function artifactCategoryLabel(kind: AiTurnArtifactKind | undefined): string {
  return t(ARTIFACT_KIND_CATEGORY_KEYS[kind ?? 'unknown'] as Parameters<typeof t>[0])
}

export function artifactPathKey(path: string | undefined): string {
  return (path ?? '').replace(/\\/g, '/')
}

function diffTotal(artifacts: AiTurnArtifact[]) {
  return artifacts.reduce((total, artifact) => ({
    added: total.added + (typeof artifact.addedLines === 'number' ? artifact.addedLines : 0),
    removed: total.removed + (typeof artifact.removedLines === 'number' ? artifact.removedLines : 0),
  }), { added: 0, removed: 0 })
}

function mergeChangedArtifactsByPath(artifacts: AiTurnArtifact[]): AiTurnArtifact[] {
  const merged = new Map<string, AiTurnArtifact>()
  for (const artifact of artifacts) {
    const key = artifactPathKey(artifact.path)
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, artifact)
      continue
    }
    const hasStats = [existing.addedLines, existing.removedLines, artifact.addedLines, artifact.removedLines]
      .some((value) => typeof value === 'number')
    const net = (existing.addedLines ?? 0) + (artifact.addedLines ?? 0)
      - (existing.removedLines ?? 0) - (artifact.removedLines ?? 0)
    merged.set(key, {
      ...artifact,
      addedLines: hasStats ? Math.max(net, 0) : undefined,
      removedLines: hasStats ? Math.max(-net, 0) : undefined,
    })
  }
  return [...merged.values()]
}

function dedupePresentedArtifacts(artifacts: AiTurnArtifact[]): AiTurnArtifact[] {
  const merged = new Map<string, AiTurnArtifact>()
  for (const artifact of artifacts) {
    merged.set(artifactPathKey(artifact.path), artifact)
  }
  return [...merged.values()]
}

function toTurnPlan(turnKey: string, artifacts: AiTurnArtifact[], turnIds: string[]): TurnArtifactCardPlan | null {
  const presented = dedupePresentedArtifacts(artifacts.filter((artifact) => artifact.source === 'present_files'))
  const changed = mergeChangedArtifactsByPath(artifacts.filter((artifact) => artifact.source !== 'present_files'))
  if (presented.length === 0 && changed.length === 0) return null
  const total = diffTotal(changed)
  const hasDiff = changed.some((artifact) => artifact.source !== 'present_files' && (
    typeof artifact.addedLines === 'number' || typeof artifact.removedLines === 'number'
  ))
  return {
    turnKey,
    presented,
    changed,
    total,
    hasDiff,
    turnIds,
    rollbackKey: turnIds.length > 0 ? turnRollbackKey(turnIds) : '',
  }
}

/** 比较两份回合产物卡计划是否结构等价，避免流式重算时产生新对象击穿 AssistantMessage.memo。 */
export function areTurnArtifactPlansEqual(
  prev: TurnArtifactCardPlan | undefined,
  next: TurnArtifactCardPlan | undefined,
): boolean {
  if (prev === next) return true
  if (!prev || !next) return false
  if (
    prev.turnKey !== next.turnKey
    || prev.rollbackKey !== next.rollbackKey
    || prev.hasDiff !== next.hasDiff
    || prev.total.added !== next.total.added
    || prev.total.removed !== next.total.removed
    || prev.presented.length !== next.presented.length
    || prev.changed.length !== next.changed.length
  ) {
    return false
  }
  for (let i = 0; i < prev.presented.length; i += 1) {
    const a = prev.presented[i]
    const b = next.presented[i]
    if (a.path !== b.path || a.kind !== b.kind || a.source !== b.source || a.preview !== b.preview) return false
  }
  for (let i = 0; i < prev.changed.length; i += 1) {
    const a = prev.changed[i]
    const b = next.changed[i]
    if (
      a.path !== b.path
      || a.kind !== b.kind
      || a.source !== b.source
      || a.addedLines !== b.addedLines
      || a.removedLines !== b.removedLines
      || a.preview !== b.preview
    ) {
      return false
    }
  }
  return true
}

/**
 * 计算当前显示窗口内每个回合末尾 assistant 行对应的产物卡计划，
 * 边界划分与命令式 `syncAssistantArtifactCard` 完全一致；流式期间可排除末尾活跃回合以防抖动。
 */
export function buildTurnArtifactPlans(
  fullMessages: readonly AgentMessage[],
  displayMessages: readonly AgentMessage[],
  options?: { excludeTrailingTurn?: boolean },
): Map<number, TurnArtifactCardPlan> | null {
  if (fullMessages.length === 0 || displayMessages.length === 0) return null

  const turnByBoundary = new Map<AgentMessage, TurnArtifactCardPlan>()
  let leadingTurn: TurnArtifactCardPlan | undefined

  for (const turn of extractTurnArtifacts(fullMessages as AgentMessage[])) {
    const artifacts = turn.artifacts.filter((artifact) => Boolean(artifact.path) && INCLUDED_SOURCES.has(artifact.source))
    if (artifacts.length === 0) continue
    const turnKey = turn.userIndex >= 0 ? `u:${turn.userIndex}` : 'leading'
    const plan = toTurnPlan(turnKey, artifacts, turn.turnIds)
    if (!plan) continue
    if (turn.userIndex < 0) leadingTurn = plan
    else {
      const boundaryMessage = fullMessages[turn.userIndex]
      if (boundaryMessage) turnByBoundary.set(boundaryMessage, plan)
    }
  }

  if (!leadingTurn && turnByBoundary.size === 0) return null

  const plansByRow = new Map<number, TurnArtifactCardPlan>()
  let segmentStart = 0
  while (segmentStart < displayMessages.length) {
    const leading = segmentStart === 0 && !isUserTurnBoundary(displayMessages[0])
    let segmentEnd = segmentStart + (leading ? 0 : 1)
    while (segmentEnd < displayMessages.length && !isUserTurnBoundary(displayMessages[segmentEnd])) {
      segmentEnd += 1
    }
    const isTrailingSegment = segmentEnd >= displayMessages.length
    if (!(options?.excludeTrailingTurn && isTrailingSegment)) {
      const plan = leading ? leadingTurn : turnByBoundary.get(displayMessages[segmentStart])
      if (plan) {
        for (let index = segmentEnd - 1; index >= segmentStart; index -= 1) {
          if (displayMessages[index].role === 'assistant') {
            plansByRow.set(index, plan)
            break
          }
        }
      }
    }
    segmentStart = segmentEnd
  }

  return plansByRow.size > 0 ? plansByRow : null
}
