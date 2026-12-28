export const SESSION_BROWSER_HISTORY_SQL = `
CREATE TABLE IF NOT EXISTS session_browser_states (
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
  browser_session_id TEXT NOT NULL CHECK (length(trim(browser_session_id)) > 0),
  last_url TEXT NOT NULL DEFAULT '',
  last_title TEXT NOT NULL DEFAULT '',
  last_screenshot_asset_id TEXT,
  last_tool TEXT,
  last_error TEXT,
  step_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(step_count) = 'integer' AND step_count >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (scope, project_id, session_id),
  FOREIGN KEY (scope, project_id, session_id) REFERENCES sessions (scope, project_id, session_id) ON DELETE CASCADE,
  CHECK (
    (scope = 'global' AND project_id = '') OR
    (scope = 'project' AND length(trim(project_id)) > 0)
  )
);
CREATE TABLE IF NOT EXISTS session_browser_actions (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL CHECK (length(trim(session_id)) > 0),
  browser_session_id TEXT NOT NULL CHECK (length(trim(browser_session_id)) > 0),
  seq INTEGER NOT NULL CHECK (typeof(seq) = 'integer' AND seq >= 1),
  tool_name TEXT NOT NULL CHECK (length(trim(tool_name)) > 0),
  status TEXT NOT NULL CHECK (status IN ('ok', 'error')),
  args_json TEXT NOT NULL CHECK (json_valid(args_json)),
  result_summary TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  screenshot_asset_id TEXT,
  highlight_json TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (typeof(duration_ms) = 'integer' AND duration_ms >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  UNIQUE (scope, project_id, session_id, seq),
  FOREIGN KEY (scope, project_id, session_id) REFERENCES sessions (scope, project_id, session_id) ON DELETE CASCADE,
  CHECK (
    (scope = 'global' AND project_id = '') OR
    (scope = 'project' AND length(trim(project_id)) > 0)
  )
);
CREATE INDEX IF NOT EXISTS idx_session_browser_actions_session
  ON session_browser_actions (scope, project_id, session_id, seq DESC);
`
