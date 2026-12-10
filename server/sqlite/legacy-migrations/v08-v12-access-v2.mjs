export const LEGACY_MIGRATIONS_V08_V12 = Object.freeze([
  Object.freeze({
    version: 8,
    name: 'share_storage_migration',
    up(database) {
      database.exec(`
        CREATE TABLE share_sessions (
          share_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(share_id)) > 0),
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          permission TEXT NOT NULL CHECK (permission IN ('read', 'operate')),
          title_snapshot TEXT,
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT CHECK (project_id IS NULL OR project_id = '' OR length(trim(project_id)) > 0),
          password_hash TEXT,
          password_salt TEXT,
          password_version INTEGER CHECK (password_version IS NULL OR (typeof(password_version) = 'integer' AND password_version > 0)),
          auth_version INTEGER NOT NULL CHECK (typeof(auth_version) = 'integer' AND auth_version >= 0),
          allow_cloud_usage INTEGER NOT NULL CHECK (allow_cloud_usage IN (0, 1)),
          created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
          updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
          expires_at TEXT,
          revoked_at TEXT,
          superseded_at TEXT,
          access_count INTEGER NOT NULL CHECK (typeof(access_count) = 'integer' AND access_count >= 0),
          last_accessed_at TEXT,
          created_from_host TEXT,
          last_updated_from_host TEXT,
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision > 0),
          record_digest TEXT NOT NULL CHECK (length(record_digest) = 64 AND record_digest NOT GLOB '*[^0-9a-f]*'),
          deleted_at TEXT,
          extra_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extra_json) AND json_type(extra_json) = 'object'),
          CHECK (
            (scope = 'global' AND (project_id IS NULL OR project_id = '')) OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;

        CREATE INDEX share_sessions_session_id_idx ON share_sessions (session_id);

        CREATE TABLE share_tokens (
          share_id TEXT NOT NULL CHECK (length(trim(share_id)) > 0),
          token_hash TEXT NOT NULL CHECK (length(trim(token_hash)) > 0),
          issued_at TEXT NOT NULL CHECK (length(trim(issued_at)) > 0),
          expires_at TEXT,
          auth_version INTEGER NOT NULL CHECK (typeof(auth_version) = 'integer' AND auth_version >= 0),
          PRIMARY KEY (share_id, token_hash),
          FOREIGN KEY (share_id) REFERENCES share_sessions (share_id) ON DELETE CASCADE
        ) WITHOUT ROWID;

        CREATE TABLE share_storage_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          phase TEXT NOT NULL CHECK (phase IN ('json_authoritative', 'cutover_running', 'sqlite_authoritative_json_pending', 'authoritative')),
          share_count INTEGER CHECK (share_count IS NULL OR share_count >= 0),
          digest TEXT,
          backup_file TEXT,
          diagnostic_json TEXT CHECK (diagnostic_json IS NULL OR json_valid(diagnostic_json)),
          updated_at TEXT NOT NULL
        );
        INSERT INTO share_storage_state (singleton, phase, updated_at)
          VALUES (1, 'json_authoritative', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

        CREATE TABLE share_maintenance_lock (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          owner TEXT NOT NULL,
          owner_pid INTEGER,
          fencing INTEGER NOT NULL DEFAULT 1,
          operation TEXT NOT NULL,
          acquired_at TEXT NOT NULL,
          heartbeat_at TEXT,
          expires_at TEXT NOT NULL
        );

        CREATE TABLE share_json_mirror_queue (
          share_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(share_id)) > 0),
          operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
          share_json TEXT CHECK (share_json IS NULL OR (json_valid(share_json) AND json_type(share_json) = 'object')),
          attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
          last_error TEXT,
          updated_at TEXT NOT NULL,
          CHECK (
            (operation = 'upsert' AND share_json IS NOT NULL) OR
            (operation = 'delete' AND share_json IS NULL)
          )
        ) WITHOUT ROWID;
      `)
    },
  }),
  Object.freeze({
    version: 9,
    name: 'lan_access_storage_migration',
    up(database) {
      database.exec(`
        CREATE TABLE lan_access_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
          password_hash TEXT,
          password_salt TEXT,
          password_version INTEGER CHECK (password_version IS NULL OR (typeof(password_version) = 'integer' AND password_version > 0)),
          auth_version INTEGER NOT NULL CHECK (typeof(auth_version) = 'integer' AND auth_version >= 1),
          session_ttl_hours INTEGER NOT NULL CHECK (typeof(session_ttl_hours) = 'integer' AND session_ttl_hours >= 1 AND session_ttl_hours <= 168),
          updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision > 0),
          record_digest TEXT NOT NULL CHECK (length(record_digest) = 64 AND record_digest NOT GLOB '*[^0-9a-f]*'),
          extra_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extra_json) AND json_type(extra_json) = 'object'),
          CHECK (
            (enabled = 0) OR (password_hash IS NOT NULL AND password_salt IS NOT NULL)
          )
        ) WITHOUT ROWID;

        CREATE TABLE lan_access_tokens (
          token_id TEXT NOT NULL CHECK (length(trim(token_id)) > 0),
          seq INTEGER NOT NULL CHECK (typeof(seq) = 'integer' AND seq >= 0),
          token_hash TEXT NOT NULL CHECK (length(trim(token_hash)) > 0),
          issued_at TEXT NOT NULL CHECK (length(trim(issued_at)) > 0),
          expires_at TEXT,
          auth_version INTEGER NOT NULL CHECK (typeof(auth_version) = 'integer' AND auth_version >= 1),
          remote_address TEXT,
          user_agent TEXT,
          PRIMARY KEY (token_id)
        ) WITHOUT ROWID;
        CREATE INDEX lan_access_tokens_issued_idx ON lan_access_tokens (issued_at DESC, token_id DESC);
        CREATE INDEX lan_access_tokens_seq_idx ON lan_access_tokens (seq DESC, token_id DESC);

        CREATE TABLE lan_access_storage_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          phase TEXT NOT NULL CHECK (phase IN ('json_authoritative', 'cutover_running', 'sqlite_authoritative_json_pending', 'authoritative')),
          lan_token_count INTEGER CHECK (lan_token_count IS NULL OR lan_token_count >= 0),
          digest TEXT,
          backup_file TEXT,
          diagnostic_json TEXT CHECK (diagnostic_json IS NULL OR json_valid(diagnostic_json)),
          updated_at TEXT NOT NULL
        );
        INSERT INTO lan_access_storage_state (singleton, phase, updated_at)
          VALUES (1, 'json_authoritative', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

        CREATE TABLE lan_access_maintenance_lock (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          owner TEXT NOT NULL,
          owner_pid INTEGER,
          fencing INTEGER NOT NULL DEFAULT 1,
          operation TEXT NOT NULL,
          acquired_at TEXT NOT NULL,
          heartbeat_at TEXT,
          expires_at TEXT NOT NULL
        );

        CREATE TABLE lan_access_json_mirror_queue (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
          config_json TEXT CHECK (config_json IS NULL OR (json_valid(config_json) AND json_type(config_json) = 'object')),
          attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
          last_error TEXT,
          updated_at TEXT NOT NULL,
          CHECK (
            (operation = 'upsert' AND config_json IS NOT NULL) OR
            (operation = 'delete' AND config_json IS NULL)
          )
        ) WITHOUT ROWID;
      `)
    },
  }),
  Object.freeze({
    version: 10,
    name: 'session_states_metadata_covering_index',
    up(database) {
      database.exec(`
        CREATE INDEX session_states_metadata_cover_idx
          ON session_states (scope, project_id, session_id, metadata_json, metadata_digest);
      `)
    },
  }),
  Object.freeze({
    version: 11,
    name: 'session_state_v2_storage',
    up(database) {
      database.exec(`
        ALTER TABLE session_states RENAME TO session_states_v10_backup;
        ALTER TABLE session_messages RENAME TO session_messages_v10_backup;
        ALTER TABLE session_index RENAME TO session_index_v10_backup;
        ALTER TABLE session_state_tombstones RENAME TO session_state_tombstones_v10_backup;
        ALTER TABLE session_json_mirror_queue RENAME TO session_json_mirror_queue_v10_backup;
        ALTER TABLE session_storage_state RENAME TO session_storage_state_v10_backup;

        CREATE TABLE sessions (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          title TEXT NOT NULL DEFAULT '',
          title_source TEXT,
          created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
          updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
          message_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(message_count) = 'integer' AND message_count >= 0),
          state_version INTEGER NOT NULL DEFAULT 0 CHECK (typeof(state_version) = 'integer' AND state_version >= 0),
          task_status TEXT,
          archived_at TEXT,
          pinned_at TEXT,
          body_json TEXT NOT NULL CHECK (json_valid(body_json) AND json_type(body_json) = 'object'),
          meta_json TEXT NOT NULL CHECK (json_valid(meta_json) AND json_type(meta_json) = 'object'),
          revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision > 0),
          updated_at_ms INTEGER NOT NULL CHECK (typeof(updated_at_ms) = 'integer' AND updated_at_ms >= 0),
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        );

        CREATE INDEX idx_sessions_list ON sessions (scope, project_id, archived_at, updated_at DESC);
        CREATE INDEX idx_sessions_pinned ON sessions (scope, project_id, updated_at DESC) WHERE pinned_at IS NOT NULL;
        CREATE INDEX idx_sessions_session_id ON sessions (session_id);

        CREATE TABLE session_messages (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          seq INTEGER NOT NULL CHECK (typeof(seq) = 'integer' AND seq >= 0),
          message_id TEXT CHECK (message_id IS NULL OR length(trim(message_id)) > 0),
          message_json TEXT NOT NULL CHECK (json_valid(message_json) AND json_type(message_json) = 'object'),
          message_digest TEXT NOT NULL CHECK (length(message_digest) = 64 AND message_digest NOT GLOB '*[^0-9a-f]*'),
          PRIMARY KEY (scope, project_id, session_id, seq),
          UNIQUE (scope, project_id, session_id, message_id),
          FOREIGN KEY (scope, project_id, session_id) REFERENCES sessions (scope, project_id, session_id) ON DELETE CASCADE,
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        );

        CREATE INDEX idx_session_messages_session_id ON session_messages (session_id);

        CREATE TABLE session_tombstones (
          scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
          project_id TEXT NOT NULL,
          session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
          deleted_at INTEGER NOT NULL CHECK (typeof(deleted_at) = 'integer' AND deleted_at >= 0),
          PRIMARY KEY (scope, project_id, session_id),
          CHECK (
            (scope = 'global' AND project_id = '') OR
            (scope = 'project' AND length(trim(project_id)) > 0)
          )
        ) WITHOUT ROWID;
      `)
    },
  }),
  Object.freeze({
    version: 12,
    name: 'remove_share_lan_record_digests',
    up(database) {
      database.exec(`
        ALTER TABLE share_sessions DROP COLUMN record_digest;
        ALTER TABLE lan_access_state DROP COLUMN record_digest;
      `)
    },
  }),
])
