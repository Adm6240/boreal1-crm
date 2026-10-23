CREATE TABLE `activity_update_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_hash` text NOT NULL,
	`source_key` text NOT NULL,
	`baseline_hash` text NOT NULL,
	`client_id` text NOT NULL,
	`action` text NOT NULL,
	`previous_payload` text,
	`previous_revision` integer,
	`next_payload` text NOT NULL,
	`author_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_activity_update_source` ON `activity_update_audit` (`source_hash`,`source_key`);