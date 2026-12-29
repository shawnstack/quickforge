export const LAN_PAIRING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS lan_pairing_config (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  instance_id TEXT NOT NULL CHECK (length(trim(instance_id)) > 0),
  device_name TEXT NOT NULL CHECK (length(trim(device_name)) > 0),
  discoverable INTEGER NOT NULL DEFAULT 0 CHECK (discoverable IN (0, 1)),
  allow_requests INTEGER NOT NULL DEFAULT 1 CHECK (allow_requests IN (0, 1)),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS lan_paired_clients (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  peer_instance_id TEXT NOT NULL CHECK (length(trim(peer_instance_id)) > 0),
  device_name TEXT NOT NULL CHECK (length(trim(device_name)) > 0),
  platform TEXT,
  remote_address TEXT,
  token_hash TEXT NOT NULL CHECK (length(trim(token_hash)) > 0),
  issued_at TEXT NOT NULL CHECK (length(trim(issued_at)) > 0),
  expires_at TEXT,
  last_seen_at TEXT
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_lan_paired_clients_issued
  ON lan_paired_clients (issued_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS lan_connected_hosts (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  peer_instance_id TEXT NOT NULL UNIQUE CHECK (length(trim(peer_instance_id)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  platform TEXT,
  base_url TEXT NOT NULL CHECK (length(trim(base_url)) > 0),
  token TEXT NOT NULL CHECK (length(trim(token)) > 0),
  granted_at TEXT NOT NULL CHECK (length(trim(granted_at)) > 0),
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired'))
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_lan_connected_hosts_granted
  ON lan_connected_hosts (granted_at DESC, id DESC);
`
