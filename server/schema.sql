PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS portal_mods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  description TEXT NOT NULL DEFAULT '',
  priority_title TEXT NOT NULL DEFAULT '',
  priority_text TEXT NOT NULL DEFAULT '',
  limits_json TEXT NOT NULL DEFAULT '{}'
);
INSERT OR IGNORE INTO portal_mods(id,name) VALUES('raider','TPG Raider Drone');
CREATE TABLE IF NOT EXISTS portal_notices (
  mod_id TEXT NOT NULL REFERENCES portal_mods(id),
  kind TEXT NOT NULL CHECK(kind IN ('testing','dev')),
  title TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  title_color TEXT NOT NULL DEFAULT '',
  title_bullet TEXT NOT NULL DEFAULT '',
  document_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(mod_id,kind)
);
CREATE TABLE IF NOT EXISTS portal_notice_cards (
  id TEXT PRIMARY KEY,
  mod_id TEXT NOT NULL REFERENCES portal_mods(id),
  kind TEXT NOT NULL CHECK(kind IN ('testing','dev')),
  title TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  title_color TEXT NOT NULL DEFAULT '',
  title_bullet TEXT NOT NULL DEFAULT '',
  document_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_notice_cards_mod ON portal_notice_cards(mod_id,kind,sort_order);
CREATE TABLE IF NOT EXISTS portal_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE BINARY,
  code_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('admin','tester')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','revoked')),
  auth_version INTEGER NOT NULL DEFAULT 1,
  full_limit INTEGER,
  update_limit INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  hash TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES portal_accounts(id),
  auth_version INTEGER NOT NULL,
  csrf TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_account_mods (
  account_id TEXT NOT NULL REFERENCES portal_accounts(id),
  mod_id TEXT NOT NULL REFERENCES portal_mods(id),
  full_limit INTEGER,
  update_limit INTEGER,
  PRIMARY KEY(account_id,mod_id)
);
CREATE INDEX IF NOT EXISTS portal_sessions_account ON portal_sessions(account_id);
CREATE TABLE IF NOT EXISTS portal_audit (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  subject_id TEXT,
  subject_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  action TEXT NOT NULL,
  ip TEXT NOT NULL,
  session_ref TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS portal_audit_time ON portal_audit(at);
CREATE INDEX IF NOT EXISTS portal_audit_subject ON portal_audit(subject_name,at);
CREATE INDEX IF NOT EXISTS portal_audit_ip ON portal_audit(ip,at);
CREATE TRIGGER IF NOT EXISTS portal_audit_no_update BEFORE UPDATE ON portal_audit
BEGIN SELECT RAISE(ABORT,'Audit records are append-only'); END;
CREATE TRIGGER IF NOT EXISTS portal_audit_no_delete BEFORE DELETE ON portal_audit
BEGIN SELECT RAISE(ABORT,'Audit records are append-only'); END;
CREATE TABLE IF NOT EXISTS portal_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  limits_json TEXT NOT NULL,
  priority_title TEXT NOT NULL DEFAULT '',
  priority_text TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO portal_settings(id,limits_json) VALUES(1,'{"full":null,"update":null,"ipFull":null,"ipUpdate":null,"period":"release"}');
CREATE TABLE IF NOT EXISTS portal_releases (
  id TEXT PRIMARY KEY,
  mod_id TEXT NOT NULL DEFAULT 'raider',
  version TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT 'Standard',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','withdrawn')),
  notes_json TEXT NOT NULL DEFAULT '[]',
  artifacts_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS portal_releases_status ON portal_releases(status,published_at);
CREATE TABLE IF NOT EXISTS portal_downloads (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts(id),
  release_id TEXT NOT NULL REFERENCES portal_releases(id),
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  ip TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_downloads_account ON portal_downloads(account_id,kind,period);
CREATE INDEX IF NOT EXISTS portal_downloads_ip ON portal_downloads(ip,kind,period);
CREATE TABLE IF NOT EXISTS portal_login_limits (
  id TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_login_guards (
  ip TEXT PRIMARY KEY,
  hour_failures INTEGER NOT NULL DEFAULT 0,
  day_failures INTEGER NOT NULL DEFAULT 0,
  hour_expires TEXT NOT NULL,
  day TEXT NOT NULL,
  pending INTEGER NOT NULL DEFAULT 0,
  pending_until TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_integration (
  id INTEGER PRIMARY KEY CHECK(id=1),
  encrypted_config TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portal_oauth_states (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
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

CREATE TABLE IF NOT EXISTS portal_helper_files(sha256 TEXT PRIMARY KEY,size INTEGER NOT NULL,parts INTEGER NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS portal_helper_parts(sha256 TEXT NOT NULL,part INTEGER NOT NULL,data_base64 TEXT NOT NULL,PRIMARY KEY(sha256,part));

CREATE TABLE IF NOT EXISTS portal_notice_order (mod_id TEXT NOT NULL REFERENCES portal_mods(id), kind TEXT NOT NULL CHECK(kind IN ('testing','dev')), ids_json TEXT NOT NULL, PRIMARY KEY(mod_id,kind));

CREATE TABLE IF NOT EXISTS portal_issues (
 id TEXT PRIMARY KEY, mod_id TEXT REFERENCES portal_mods(id), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 type TEXT NOT NULL DEFAULT 'Bug', severity TEXT NOT NULL DEFAULT 'Medium', status TEXT NOT NULL DEFAULT 'Open',
 category TEXT NOT NULL DEFAULT '', subcategory TEXT NOT NULL DEFAULT '', tags_json TEXT NOT NULL DEFAULT '[]',
 submitter TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', due_date TEXT, expected_date TEXT,
 created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, deleted_at TEXT, completed_at TEXT, source_release_id TEXT, source_version TEXT, source_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS portal_issues_scope ON portal_issues(mod_id,deleted_at,status,updated_at);
CREATE TABLE IF NOT EXISTS portal_issue_events (
 id TEXT PRIMARY KEY, issue_id TEXT NOT NULL REFERENCES portal_issues(id), at TEXT NOT NULL, actor TEXT NOT NULL,
 action TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', before_json TEXT, after_json TEXT
);
CREATE INDEX IF NOT EXISTS portal_issue_events_item ON portal_issue_events(issue_id,at);
CREATE TABLE IF NOT EXISTS portal_issue_bulk_guard (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS portal_alerts (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,body_text TEXT NOT NULL,title_color TEXT NOT NULL DEFAULT '',title_bullet TEXT NOT NULL DEFAULT '',
 document_json TEXT NOT NULL,mod_ids_json TEXT,account_ids_json TEXT,revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS portal_alert_acks (
 alert_id TEXT NOT NULL REFERENCES portal_alerts(id),account_id TEXT NOT NULL REFERENCES portal_accounts(id),
 revision INTEGER NOT NULL,acknowledged_at TEXT NOT NULL,PRIMARY KEY(alert_id,account_id)
);
CREATE TABLE IF NOT EXISTS portal_manual_folders(mod_id TEXT PRIMARY KEY REFERENCES portal_mods(id),drive_folder TEXT NOT NULL);
INSERT OR IGNORE INTO portal_manual_folders(mod_id,drive_folder) SELECT id,'1e8jXdoIGFkT4i04jj5v0nj_2_UjVbbuM' FROM portal_mods WHERE id='raider';
INSERT OR IGNORE INTO portal_manual_folders(mod_id,drive_folder) SELECT id,'16qAdwU38soPSiuU_8k4uGsNSOkLg9JBH' FROM portal_mods WHERE id='altay';
CREATE TABLE IF NOT EXISTS portal_manuals(mod_id TEXT PRIMARY KEY REFERENCES portal_mods(id),drive_id TEXT NOT NULL,filename TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,document_date TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL);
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

ALTER TABLE portal_accounts ADD COLUMN access_level TEXT NOT NULL DEFAULT 'tester' CHECK(access_level IN ('tester','viewer','admin','owner'));
UPDATE portal_accounts SET access_level='owner' WHERE role='admin' AND name='TPG';
INSERT OR IGNORE INTO portal_manual_folders(mod_id,drive_folder) SELECT id,'1_UYwiytLe5rlS-5UN9aNhNnLCAj8G3QS' FROM portal_mods WHERE id='beam';
