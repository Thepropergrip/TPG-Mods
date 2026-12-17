CREATE TABLE IF NOT EXISTS portal_mods(id TEXT PRIMARY KEY,name TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),description TEXT NOT NULL DEFAULT '',priority_title TEXT NOT NULL DEFAULT '',priority_text TEXT NOT NULL DEFAULT '',limits_json TEXT NOT NULL DEFAULT '{}');
INSERT OR IGNORE INTO portal_mods(id,name,priority_title,priority_text) SELECT 'raider','TPG Raider Drone',priority_title,priority_text FROM portal_settings WHERE id=1;
CREATE TABLE IF NOT EXISTS portal_account_mods(account_id TEXT NOT NULL REFERENCES portal_accounts(id),mod_id TEXT NOT NULL REFERENCES portal_mods(id),full_limit INTEGER,update_limit INTEGER,PRIMARY KEY(account_id,mod_id));
INSERT OR IGNORE INTO portal_account_mods(account_id,mod_id) SELECT id,'raider' FROM portal_accounts WHERE role='tester';
ALTER TABLE portal_releases ADD COLUMN mod_id TEXT NOT NULL DEFAULT 'raider';
CREATE INDEX IF NOT EXISTS portal_releases_mod ON portal_releases(mod_id,status,published_at);
