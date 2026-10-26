CREATE TABLE `client_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`source_key` text NOT NULL,
	`html` text NOT NULL,
	`plain_text` text NOT NULL,
	`author` text NOT NULL,
	`added_at` text NOT NULL,
	`source_updated_at` text NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`source_hash` text NOT NULL,
	`source_payload` text NOT NULL,
	`author_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `client_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_client_notes_source` ON `client_notes` (`source_key`);--> statement-breakpoint
CREATE INDEX `idx_client_notes_client_date` ON `client_notes` (`client_id`,`added_at`);