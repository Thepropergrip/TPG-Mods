CREATE TABLE IF NOT EXISTS portal_manual_folders(mod_id TEXT PRIMARY KEY REFERENCES portal_mods(id),drive_folder TEXT NOT NULL);
INSERT OR IGNORE INTO portal_manual_folders(mod_id,drive_folder) SELECT id,'1e8jXdoIGFkT4i04jj5v0nj_2_UjVbbuM' FROM portal_mods WHERE id='raider';
INSERT OR IGNORE INTO portal_manual_folders(mod_id,drive_folder) SELECT id,'16qAdwU38soPSiuU_8k4uGsNSOkLg9JBH' FROM portal_mods WHERE id='altay';
CREATE TABLE IF NOT EXISTS portal_manuals(mod_id TEXT PRIMARY KEY REFERENCES portal_mods(id),drive_id TEXT NOT NULL,filename TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,document_date TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL);
