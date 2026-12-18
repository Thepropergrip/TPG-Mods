CREATE TABLE IF NOT EXISTS portal_notices (
  mod_id TEXT NOT NULL REFERENCES portal_mods(id),
  kind TEXT NOT NULL CHECK(kind IN ('testing','dev')),
  title TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  title_color TEXT NOT NULL DEFAULT '',
  document_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(mod_id,kind)
);
