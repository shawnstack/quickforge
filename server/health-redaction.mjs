const HOST_PATH_FIELDS = ['dataDir', 'configDir', 'storageDir', 'cacheDir', 'logsDir', 'workspaceRoot']

export function redactHostPathsForRemote(status) {
  if (!status || typeof status !== 'object') return status
  if (status.isLocalRequest === true) return status
  const redacted = { ...status }
  for (const key of HOST_PATH_FIELDS) {
    if (key in redacted) redacted[key] = null
  }
  if (redacted.project && typeof redacted.project === 'object') {
    redacted.project = { ...redacted.project, path: null }
  }
  return redacted
}
