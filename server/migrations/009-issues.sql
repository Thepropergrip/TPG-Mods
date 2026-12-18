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
