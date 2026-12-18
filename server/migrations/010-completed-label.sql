-- Display/workflow label migration. Preserve completion timestamps and historical audit records.
UPDATE portal_issues SET status='Completed' WHERE status='Done';
