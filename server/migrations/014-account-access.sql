ALTER TABLE portal_accounts ADD COLUMN access_level TEXT NOT NULL DEFAULT 'tester' CHECK(access_level IN ('tester','viewer','admin','owner'));
UPDATE portal_accounts SET access_level='owner' WHERE role='admin' AND name='TPG';
