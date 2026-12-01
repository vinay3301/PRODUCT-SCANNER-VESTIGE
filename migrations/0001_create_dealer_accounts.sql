-- D1 foundation for registered dealer accounts.
-- PINs and session tokens are never stored in plaintext.
-- pin_lookup_hash is a keyed HMAC used for global PIN uniqueness and lookup.
-- pin_hash/pin_salt are used for secure PIN verification.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS dealers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  pin_lookup_hash TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dealers_active
  ON dealers (is_active);

CREATE TABLE IF NOT EXISTS dealer_data (
  dealer_id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (dealer_id) REFERENCES dealers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dealer_sessions (
  id TEXT PRIMARY KEY,
  dealer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY (dealer_id) REFERENCES dealers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_dealer_sessions_dealer
  ON dealer_sessions (dealer_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_dealer_sessions_expiry
  ON dealer_sessions (expires_at);

-- Stores server-side failed-attempt windows. attempt_key_hash is a keyed,
-- non-reversible identifier derived by the Worker; never store the PIN or IP.
CREATE TABLE IF NOT EXISTS login_attempts (
  attempt_key_hash TEXT PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  window_started_at INTEGER NOT NULL,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_lock
  ON login_attempts (locked_until);
