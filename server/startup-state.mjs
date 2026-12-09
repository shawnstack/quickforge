export const STARTUP_STATES = Object.freeze({
  STARTING: 'starting',
  READY: 'ready',
  FAILED: 'failed',
})

export const MAINTENANCE_API_WHITELIST = Object.freeze([
  '/api/health',
])

let startupState = STARTUP_STATES.STARTING
let startupError = null

export function getStartupState() {
  return startupState
}

export function getStartupError() {
  return startupError
}

export function setStartupState(state, errorMessage = null) {
  if (!Object.values(STARTUP_STATES).includes(state)) throw new TypeError(`Invalid startup state: ${state}`)
  startupState = state
  startupError = state === STARTUP_STATES.FAILED
    ? (errorMessage || 'Startup failed')
    : null
}

export const STARTUP_RECOVERY_GUIDANCE = [
  'Recovery guidance:',
  '1. Stop all QuickForge processes so no data files are being changed or locked.',
  '2. Before recovery, make a complete copy of the entire QuickForge dataDir, including the SQLite database and any -wal/-shm files.',
  '3. Review the server logs to identify the failing storage domain and operation.',
  '4. Use the runbook or the maintenance export/restore tool for that domain; do not delete the database.',
].join('\n')

export function withStartupRecoveryGuidance(errorMessage) {
  return `${errorMessage || 'Startup failed'}\n\n${STARTUP_RECOVERY_GUIDANCE}`
}

// Test helper: restore the module-evaluation defaults.
export function resetStartupState() {
  startupState = STARTUP_STATES.STARTING
  startupError = null
}

// Maintenance gate for /api/* routes. Returns null when the request may be
// dispatched, or the maintenance refusal payload ({status, state}) otherwise.
// Non-/api paths (static assets, /share/) stay ungated so the frontend can
// load and show its splash/error page.
export function resolveMaintenanceGate(method, pathname) {
  const state = getStartupState()
  if (state === STARTUP_STATES.READY) return null
  if (!pathname || !pathname.startsWith('/api/')) return null
  if (method === 'GET' && MAINTENANCE_API_WHITELIST.includes(pathname)) return null
  return { status: 503, state }
}
