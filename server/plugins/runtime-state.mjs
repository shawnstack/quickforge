let pluginsRevision = 1

/** Returns the monotonically increasing plugin catalog revision for runtime cache invalidation. */
export function getPluginsRevision() {
  return pluginsRevision
}

/** Advances the plugin catalog revision after plugin reload, toggle, or config update. */
export function bumpPluginsRevision() {
  pluginsRevision += 1
  return pluginsRevision
}
