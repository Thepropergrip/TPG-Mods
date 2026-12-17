CREATE TABLE IF NOT EXISTS portal_companion_jobs (
 id TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES portal_accounts(id),
 session_hash TEXT NOT NULL,auth_version INTEGER NOT NULL,mod_id TEXT NOT NULL,
 release_id TEXT NOT NULL,release_stamp TEXT NOT NULL,mode TEXT NOT NULL,
 ticket_hash TEXT UNIQUE,ticket_expires TEXT NOT NULL,agent_hash TEXT,
 created_at TEXT NOT NULL,expires_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'waiting',command TEXT NOT NULL DEFAULT '',
 report_json TEXT NOT NULL DEFAULT '{}',grants_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS portal_companion_expiry ON portal_companion_jobs(expires_at);
