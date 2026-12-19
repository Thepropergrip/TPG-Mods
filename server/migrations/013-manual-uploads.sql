CREATE TABLE IF NOT EXISTS portal_manual_upload_folders (
 mod_id TEXT PRIMARY KEY REFERENCES portal_mods(id),
 drive_folder TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_manual_uploads (
 id TEXT PRIMARY KEY,
 mod_id TEXT NOT NULL REFERENCES portal_mods(id),
 account_id TEXT NOT NULL REFERENCES portal_accounts(id),
 filename TEXT NOT NULL,
 size INTEGER NOT NULL,
 session_encrypted TEXT NOT NULL,
 uploaded INTEGER NOT NULL DEFAULT 0,
 drive_id TEXT,
 expires_at TEXT NOT NULL,
 lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS portal_manual_upload_expiry ON portal_manual_uploads(expires_at);
