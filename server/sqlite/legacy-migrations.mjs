import { LEGACY_MIGRATIONS_V01_V07 } from './legacy-migrations/v01-v07-core-sessions.mjs'
import { LEGACY_MIGRATIONS_V08_V12 } from './legacy-migrations/v08-v12-access-v2.mjs'
import { LEGACY_MIGRATIONS_V13_V18 } from './legacy-migrations/v13-v18-dreaming.mjs'

export const LEGACY_MIGRATIONS = Object.freeze([
  ...LEGACY_MIGRATIONS_V01_V07,
  ...LEGACY_MIGRATIONS_V08_V12,
  ...LEGACY_MIGRATIONS_V13_V18,
])

export const LEGACY_COMPAT_TABLES = Object.freeze([
  'lan_access_json_mirror_queue',
  'lan_access_storage_state',
  'scheduled_runs_state',
  'session_index_v10_backup',
  'session_json_mirror_queue',
  'session_json_mirror_queue_v10_backup',
  'session_messages_v10_backup',
  'session_state_tombstones_v10_backup',
  'session_states_v10_backup',
  'session_storage_state',
  'session_storage_state_v10_backup',
  'share_json_mirror_queue',
  'share_storage_state',
])

export const LEGACY_DROPPED_COLUMNS = Object.freeze({
  sessions: Object.freeze(['harness']),
})
