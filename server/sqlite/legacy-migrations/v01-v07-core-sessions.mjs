export const LEGACY_MIGRATIONS_V01_V07 = Object.freeze([
  Object.freeze({
    version: 1,
    name: 'create_schema_migrations',
    up(database) {
      database.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY CHECK (version > 0),
          name TEXT NOT NULL UNIQUE,
          applied_at TEXT NOT NULL
        )
      `)
    },
  }),
  Object.freeze({
    version: 2,
    name: 'create_scheduled_task_runs',
    up(database) {
      database.exec(`
        CREATE TABLE scheduled_task_runs (
          id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
          task_id TEXT NOT NULL CHECK (length(trim(task_id)) > 0),
          status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
          trigger TEXT CHECK (trigger IS NULL OR trigger IN ('schedule', 'manual')),
          input_content TEXT,
          ai_result TEXT,
          result TEXT,
          error_message TEXT,
          warning TEXT,
          session_id TEXT,
          scheduled_at TEXT,
          started_at TEXT NOT NULL CHECK (length(trim(started_at)) > 0),
          finished_at TEXT,
          duration_ms INTEGER CHECK (duration_ms IS NULL OR (typeof(duration_ms) = 'integer' AND duration_ms >= 0)),
          agent_id TEXT,
          agent_label TEXT,
          agent_snapshot_json TEXT CHECK (agent_snapshot_json IS NULL OR json_valid(agent_snapshot_json))
        );

        CREATE INDEX scheduled_task_runs_task_started_idx
          ON scheduled_task_runs (task_id, started_at DESC, id DESC);
        CREATE INDEX scheduled_task_runs_started_idx
          ON scheduled_task_runs (started_at DESC, id DESC);
        CREATE INDEX scheduled_task_runs_status_started_idx
          ON scheduled_task_runs (status, started_at DESC, id DESC);
        CREATE INDEX scheduled_task_runs_trigger_started_idx
          ON scheduled_task_runs (trigger, started_at DESC, id DESC);
      `)
    },
  }),
  Object.freeze({
    version: 3,
    name: 'scheduled_task_runs_authoritative_cutover',
    up(database) {
      database.exec(`
        ALTER TABLE scheduled_task_runs RENAME TO scheduled_task_runs_v2;

        CREATE TABLE scheduled_task_runs (
          task_id TEXT NOT NULL CHECK (length(trim(task_id)) > 0),
          id TEXT NOT NULL CHECK (length(trim(id)) > 0),
          status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
          trigger TEXT CHECK (trigger IS NULL OR trigger IN ('schedule', 'manual')),
          input_content TEXT,
          ai_result TEXT,
          result TEXT,
          error_message TEXT,
          warning TEXT,
          session_id TEXT,
          scheduled_at TEXT,
          started_at TEXT NOT NULL CHECK (length(trim(started_at)) > 0),
          finished_at TEXT,
          duration_ms INTEGER CHECK (duration_ms IS NULL OR (typeof(duration_ms) = 'integer' AND duration_ms >= 0)),
          agent_id TEXT,
          agent_label TEXT,
          agent_snapshot_json TEXT CHECK (agent_snapshot_json IS NULL OR json_valid(agent_snapshot_json)),
          extra_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extra_json) AND json_type(extra_json) = 'object'),
          legacy_json TEXT CHECK (legacy_json IS NULL OR (json_valid(legacy_json) AND json_type(legacy_json) = 'object')),
          source TEXT NOT NULL CHECK (length(trim(source)) > 0),
          updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
          PRIMARY KEY (task_id, id)
        ) WITHOUT ROWID;

        INSERT INTO scheduled_task_runs (
          task_id, id, status, trigger, input_content, ai_result, result, error_message,
          warning, session_id, scheduled_at, started_at, finished_at, duration_ms,
          agent_id, agent_label, agent_snapshot_json, extra_json, legacy_json, source, updated_at
        )
        SELECT
          task_id, id, status, trigger, input_content, ai_result, result, error_message,
          warning, session_id, scheduled_at, started_at, finished_at, duration_ms,
          agent_id, agent_label, agent_snapshot_json, '{}', NULL, 'v2_shadow',
          COALESCE(finished_at, started_at)
        FROM scheduled_task_runs_v2;

        DROP TABLE scheduled_task_runs_v2;

        CREATE INDEX scheduled_task_runs_task_started_idx
          ON scheduled_task_runs (task_id, started_at DESC, id DESC);
        CREATE INDEX scheduled_task_runs_started_idx
          ON scheduled_task_runs (started_at DESC, id DESC, task_id DESC);
        CREATE INDEX scheduled_task_runs_status_started_idx
          ON scheduled_task_runs (status, started_at DESC, id DESC, task_id DESC);
        CREATE INDEX scheduled_task_runs_trigger_started_idx
          ON scheduled_task_runs (trigger, started_at DESC, id DESC, task_id DESC);

        CREATE TABLE scheduled_runs_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          phase TEXT NOT NULL CHECK (phase IN ('hybrid', 'cutover_running', 'sqlite_authoritative_json_pending', 'authoritative')),
          run_count INTEGER CHECK (run_count IS NULL OR run_count >= 0),
          digest TEXT,
          backup_file TEXT,
          diagnostic_json TEXT CHECK (diagnostic_json IS NULL OR json_valid(diagnostic_json)),
          updated_at TEXT NOT NULL
        );
        INSERT INTO scheduled_runs_state (singleton, phase, updated_at)
          VALUES (1, 'hybrid', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

        CREATE TABLE scheduled_runs_maintenance_lock (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          owner TEXT NOT NULL,
          owner_pid INTEGER,
          fencing INTEGER NOT NULL DEFAULT 1,
          operation TEXT NOT NULL,
          acquired_at TEXT NOT NULL,
          heartbeat_at TEXT,
          expires_at TEXT NOT NULL
        );
      `)
    },
  }),
  Object.freeze({
    version: 4,
    name: 'create_session_index',
    up(database) {
      database.exec(`
        CREATE TABLE session_index (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          created_at TEXT,
          last_modified TEXT,
          message_count INTEGER CHECK (message_count IS NULL OR (typeof(message_count) = 'integer' AND message_count >= 0)),
          pinned_at TEXT,
          archived_at TEXT,
          is_pinned INTEGER NOT NULL CHECK (is_pinned IN (0, 1)),
          is_archived INTEGER NOT NULL CHECK (is_archived IN (0, 1)),
          state_version INTEGER CHECK (state_version IS NULL OR (typeof(state_version) = 'integer' AND state_version >= 0)),
          metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
          metadata_digest TEXT NOT NULL CHECK (length(metadata_digest) = 64 AND metadata_digest NOT GLOB '*[^0-9a-f]*'),
          indexed_at TEXT NOT NULL CHECK (length(trim(indexed_at)) > 0),
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;

        CREATE INDEX session_index_created_idx
          ON session_index (scope, project_id, created_at DESC, session_id DESC);
        CREATE INDEX session_index_modified_idx
          ON session_index (scope, project_id, last_modified DESC, session_id DESC);
        CREATE INDEX session_index_pinned_idx
          ON session_index (scope, project_id, pinned_at DESC, session_id DESC)
          WHERE is_pinned = 1;
        CREATE INDEX session_index_archived_idx
          ON session_index (scope, project_id, archived_at DESC, session_id DESC)
          WHERE is_archived = 1;
      `)
    },
  }),
  Object.freeze({
    version: 5,
    name: 'add_session_index_query_indexes',
    up(database) {
      database.exec(`
        CREATE INDEX session_index_scope_created_query_idx
          ON session_index (scope, project_id, is_archived, is_pinned DESC, pinned_at DESC, created_at DESC);
        CREATE INDEX session_index_scope_modified_query_idx
          ON session_index (scope, project_id, is_archived, is_pinned DESC, pinned_at DESC, last_modified DESC);
        CREATE INDEX session_index_projects_created_query_idx
          ON session_index (scope, is_archived, is_pinned DESC, pinned_at DESC, created_at DESC);
        CREATE INDEX session_index_projects_modified_query_idx
          ON session_index (scope, is_archived, is_pinned DESC, pinned_at DESC, last_modified DESC);
        CREATE INDEX session_index_aggregate_modified_query_idx
          ON session_index (is_archived, is_pinned DESC, pinned_at DESC, last_modified DESC);
      `)
    },
  }),
  Object.freeze({
    version: 6,
    name: 'session_state_transactional_storage',
    up(database) {
      database.exec(`
        CREATE TABLE session_states (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision > 0),
          state_version INTEGER NOT NULL CHECK (typeof(state_version) = 'integer' AND state_version >= 0),
          state_json TEXT NOT NULL CHECK (json_valid(state_json) AND json_type(state_json) = 'object'),
          state_digest TEXT NOT NULL CHECK (length(state_digest) = 64 AND state_digest NOT GLOB '*[^0-9a-f]*'),
          metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
          metadata_digest TEXT NOT NULL CHECK (length(metadata_digest) = 64 AND metadata_digest NOT GLOB '*[^0-9a-f]*'),
          created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
          updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;

        CREATE INDEX session_states_session_id_idx ON session_states (session_id);

        CREATE TABLE session_state_tombstones (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision > 0),
          deleted_at TEXT NOT NULL CHECK (length(trim(deleted_at)) > 0),
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;
        CREATE INDEX session_state_tombstones_session_id_idx ON session_state_tombstones (session_id);

        CREATE TABLE session_storage_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          phase TEXT NOT NULL CHECK (phase IN ('json_authoritative', 'cutover_running', 'sqlite_authoritative_json_pending', 'authoritative')),
          state_count INTEGER CHECK (state_count IS NULL OR state_count >= 0),
          digest TEXT,
          backup_file TEXT,
          diagnostic_json TEXT CHECK (diagnostic_json IS NULL OR json_valid(diagnostic_json)),
          updated_at TEXT NOT NULL
        );
        INSERT INTO session_storage_state (singleton, phase, updated_at)
          VALUES (1, 'json_authoritative', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

        CREATE TABLE session_json_mirror_queue (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision >= 0),
          state_json TEXT CHECK (state_json IS NULL OR (json_valid(state_json) AND json_type(state_json) = 'object')),
          metadata_json TEXT CHECK (metadata_json IS NULL OR (json_valid(metadata_json) AND json_type(metadata_json) = 'object')),
          attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
          last_error TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          ),
          CHECK (
            (operation = 'upsert' AND state_json IS NOT NULL AND metadata_json IS NOT NULL) OR
            (operation = 'delete' AND state_json IS NULL AND metadata_json IS NULL)
          )
        ) WITHOUT ROWID;

        CREATE TABLE session_state_maintenance_lock (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          owner TEXT NOT NULL,
          owner_pid INTEGER,
          fencing INTEGER NOT NULL DEFAULT 1,
          operation TEXT NOT NULL,
          acquired_at TEXT NOT NULL,
          heartbeat_at TEXT,
          expires_at TEXT NOT NULL
        );
      `)
    },
  }),
  Object.freeze({
    version: 7,
    name: 'session_messages_incremental_storage',
    up(database) {
      database.exec(`
        CREATE TABLE session_messages (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          seq INTEGER NOT NULL CHECK (typeof(seq) = 'integer' AND seq >= 0),
          message_id TEXT CHECK (message_id IS NULL OR length(trim(message_id)) > 0),
          message_json TEXT NOT NULL CHECK (json_valid(message_json) AND json_type(message_json) = 'object'),
          message_digest TEXT NOT NULL CHECK (length(message_digest) = 64 AND message_digest NOT GLOB '*[^0-9a-f]*'),
          created TEXT NOT NULL CHECK (length(trim(created)) > 0),
          updated TEXT NOT NULL CHECK (length(trim(updated)) > 0),
          PRIMARY KEY (scope, project_id, session_id, seq),
          UNIQUE (scope, project_id, session_id, message_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;

        CREATE INDEX session_messages_session_id_idx ON session_messages (session_id);
      `)
    },
  }),
])
