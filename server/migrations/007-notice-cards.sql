ALTER TABLE portal_notices ADD COLUMN title_bullet TEXT NOT NULL DEFAULT '';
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
