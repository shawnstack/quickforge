export type SessionViewEntry = {
  key: string
  weight: number
  lastAccessedAt: number
}

export type SessionViewPoolOptions = {
  maxInactive?: number
  weightBudget?: number
}

export const DEFAULT_MAX_INACTIVE_VIEWS = 1
export const DEFAULT_VIEW_WEIGHT_BUDGET = 1500

export function resolvePoolOptions(options: SessionViewPoolOptions = {}) {
  const maxInactive = options.maxInactive ?? DEFAULT_MAX_INACTIVE_VIEWS
  const weightBudget = options.weightBudget ?? DEFAULT_VIEW_WEIGHT_BUDGET
  return {
    maxInactive: Math.max(0, Math.floor(maxInactive)),
    weightBudget: Math.max(0, Math.floor(weightBudget)),
  }
}

/**
 * Select the views to keep mounted.
 *
 * The active view is always kept — it is on screen. Inactive views are admitted
 * by recency, subject to both the slot count and the weight budget. The active
 * view is charged against the budget too, so a single huge conversation may
 * leave no room for a second one.
 *
 * Returned keys are ordered least-recently-used first, which is the mount order
 * that keeps React's sibling reconciliation stable across renders.
 */
export function selectSessionViews(
  entries: readonly SessionViewEntry[],
  activeKey: string | null,
  options: SessionViewPoolOptions = {},
): string[] {
  const { maxInactive, weightBudget } = resolvePoolOptions(options)
  const active = entries.find((entry) => entry.key === activeKey) ?? null

  const candidates = entries
    .filter((entry) => entry.key !== activeKey)
    .sort((left, right) => right.lastAccessedAt - left.lastAccessedAt)

  const kept: SessionViewEntry[] = active ? [active] : []
  let used = active?.weight ?? 0
  let admitted = 0
  for (const candidate of candidates) {
    if (admitted >= maxInactive) break
    if (used + candidate.weight > weightBudget) continue
    kept.push(candidate)
    used += candidate.weight
    admitted += 1
  }

  return kept
    .sort((left, right) => left.lastAccessedAt - right.lastAccessedAt)
    .map((entry) => entry.key)
}

/**
 * Stamp a view as just accessed.
 *
 * `stamp` is injected so callers (and tests) control the clock; the pool only
 * needs a total order, not real time.
 */
export function touchSessionView(
  entries: readonly SessionViewEntry[],
  key: string,
  weight: number,
  stamp: number,
): SessionViewEntry[] {
  const existing = entries.find((entry) => entry.key === key)
  if (!existing) return [...entries, { key, weight, lastAccessedAt: stamp }]
  return entries.map((entry) => (
    entry.key === key ? { key, weight, lastAccessedAt: stamp } : entry
  ))
}

/** Drop everything the policy did not keep. */
export function pruneSessionViews(
  entries: readonly SessionViewEntry[],
  activeKey: string | null,
  options: SessionViewPoolOptions = {},
): SessionViewEntry[] {
  const keep = new Set(selectSessionViews(entries, activeKey, options))
  return entries.filter((entry) => keep.has(entry.key))
}
