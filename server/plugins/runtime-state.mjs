import { randomUUID } from 'node:crypto'

let pluginsRevision = 1
const serverBootId = randomUUID()

/** Returns the monotonically increasing plugin catalog revision for runtime cache invalidation. */
export function getPluginsRevision() {
  return pluginsRevision
}

/** Returns the process-scoped boot identifier used to reset client revision baselines after restart. */
export function getPluginsServerBootId() {
  return serverBootId
}

/** Advances the plugin catalog revision after plugin reload, toggle, or config update. */
export function bumpPluginsRevision() {
  pluginsRevision += 1
  return pluginsRevision
}
