-- Safe routing/status metadata only. Connector-owned secrets live elsewhere.
CREATE TABLE email_accounts (
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  connector_id TEXT NOT NULL,
  account_key TEXT NOT NULL,
  email_address TEXT NOT NULL,
  display_name TEXT,
  created_at TEXT NOT NULL,
  status_json TEXT NOT NULL CHECK (json_valid(status_json)),
  usable INTEGER NOT NULL CHECK (usable IN (0, 1)),
  UNIQUE (connector_id, account_key)
);
