CREATE TABLE IF NOT EXISTS portal_alerts (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,body_text TEXT NOT NULL,title_color TEXT NOT NULL DEFAULT '',title_bullet TEXT NOT NULL DEFAULT '',
 document_json TEXT NOT NULL,mod_ids_json TEXT,account_ids_json TEXT,revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS portal_alert_acks (
 alert_id TEXT NOT NULL REFERENCES portal_alerts(id),account_id TEXT NOT NULL REFERENCES portal_accounts(id),
 revision INTEGER NOT NULL,acknowledged_at TEXT NOT NULL,PRIMARY KEY(alert_id,account_id)
);
