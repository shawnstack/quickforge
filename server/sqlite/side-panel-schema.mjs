export const SESSION_SIDE_PANEL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS session_side_chats (
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
  messages_json TEXT NOT NULL CHECK (json_valid(messages_json) AND json_type(messages_json) = 'array'),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (scope, project_id, session_id),
  FOREIGN KEY (scope, project_id, session_id) REFERENCES sessions (scope, project_id, session_id) ON DELETE CASCADE,
  CHECK (
    (scope = 'global' AND project_id = '') OR
    (scope = 'project' AND length(trim(project_id)) > 0)
  )
);
CREATE TABLE IF NOT EXISTS session_inspector_states (
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
  state_json TEXT NOT NULL CHECK (json_valid(state_json) AND json_type(state_json) = 'object'),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (scope, project_id, session_id),
  FOREIGN KEY (scope, project_id, session_id) REFERENCES sessions (scope, project_id, session_id) ON DELETE CASCADE,
  CHECK (
    (scope = 'global' AND project_id = '') OR
    (scope = 'project' AND length(trim(project_id)) > 0)
  )
);
`
