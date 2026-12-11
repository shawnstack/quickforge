import {
  PROCESS_EXPANDED_STATE_LIMIT,
  resolveProcessExpandedState,
} from '../panel-decoration/process-folding/state'

const expandedStatesByScope = new Map<string, Map<string, boolean>>()
const finishedAtByScope = new Map<string, Map<string, number>>()

function getScopeExpandedMap(scopeKey: string): Map<string, boolean> {
  let states = expandedStatesByScope.get(scopeKey)
  if (!states) {
    states = new Map()
    expandedStatesByScope.set(scopeKey, states)
  }
  return states
}

function getScopeFinishedAtMap(scopeKey: string): Map<string, number> {
  let map = finishedAtByScope.get(scopeKey)
  if (!map) {
    map = new Map()
    finishedAtByScope.set(scopeKey, map)
  }
  return map
}

function setBoundedEntry<T>(map: Map<string, T>, key: string, value: T) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size <= PROCESS_EXPANDED_STATE_LIMIT) return
  const oldestKey = map.keys().next().value
  if (oldestKey !== undefined) map.delete(oldestKey)
}

/** 读取指定面板作用域下折叠组或阶段的展开态，并在首次默认展开时记忆。 */
export function readProcessExpandedState(
  scopeKey: string,
  stateKey: string,
  defaultExpanded: boolean,
): boolean {
  const states = getScopeExpandedMap(scopeKey)
  const saved = states.get(stateKey)
  const resolved = resolveProcessExpandedState(saved, false, defaultExpanded, defaultExpanded)
  if (saved === undefined && defaultExpanded) {
    setBoundedEntry(states, stateKey, resolved)
  }
  return resolved
}

/** 记录用户在指定面板作用域下的手动展开/收起选择。 */
export function writeProcessExpandedState(
  scopeKey: string,
  stateKey: string,
  expanded: boolean,
): void {
  const states = getScopeExpandedMap(scopeKey)
  setBoundedEntry(states, stateKey, expanded)
}

/**
 * 计算并缓存已结束过程组的稳定完成时间戳，避免回合定稿后后续重渲染导致耗时持续跳动。
 */
export function resolveProcessGroupFinishedAt(
  scopeKey: string,
  turnKey: string,
  computedFinishedAt: number | undefined,
  isStreaming: boolean,
): number {
  if (isStreaming) return Date.now()
  const map = getScopeFinishedAtMap(scopeKey)
  const cached = map.get(turnKey)
  if (cached !== undefined && cached > 0) return cached
  const resolved = computedFinishedAt ?? Date.now()
  setBoundedEntry(map, turnKey, resolved)
  return resolved
}

/** 清空指定作用域的展开与耗时缓存（供测试隔离或销毁清理）。 */
export function clearProcessScopeState(scopeKey?: string): void {
  if (!scopeKey) {
    expandedStatesByScope.clear()
    finishedAtByScope.clear()
    return
  }
  expandedStatesByScope.delete(scopeKey)
  finishedAtByScope.delete(scopeKey)
}
