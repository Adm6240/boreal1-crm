ALTER TABLE access_sync_runs ADD COLUMN contract TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE access_sync_runs ADD COLUMN month TEXT;
--> statement-breakpoint
ALTER TABLE access_sync_runs ADD COLUMN source_mode TEXT;
