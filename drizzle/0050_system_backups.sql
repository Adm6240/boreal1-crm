CREATE TABLE `system_backup_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`backup_id` text NOT NULL,
	`object_key` text NOT NULL,
	`size` integer,
	`etag` text,
	`required` integer DEFAULT 0 NOT NULL,
	`metadata` text NOT NULL,
	`copied_bytes` integer DEFAULT 0 NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `system_backup_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_backup_file_key` ON `system_backup_files` (`backup_id`,`object_key`);
--> statement-breakpoint
CREATE INDEX `idx_backup_files_work` ON `system_backup_files` (`backup_id`,`done`);
--> statement-breakpoint
CREATE TABLE `system_backup_parts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`backup_id` text NOT NULL,
	`part_key` text NOT NULL,
	`kind` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`metadata` text NOT NULL,
	`verified` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `system_backup_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_backup_part_key` ON `system_backup_parts` (`backup_id`,`part_key`);
--> statement-breakpoint
CREATE INDEX `idx_backup_verify` ON `system_backup_parts` (`backup_id`,`verified`);
--> statement-breakpoint
CREATE TABLE `system_backup_rows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`backup_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_data` text NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `system_backup_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_backup_rows_cursor` ON `system_backup_rows` (`backup_id`,`id`);
--> statement-breakpoint
CREATE TABLE `system_backup_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`slot` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	`verified_at` text,
	`state` text NOT NULL,
	`summary` text NOT NULL,
	`error` text,
	`manifest_hash` text,
	`lease_token` text,
	`lease_until` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_backup_slot_attempt` ON `system_backup_runs` (`slot`,`attempt`);
--> statement-breakpoint
CREATE INDEX `idx_backup_created` ON `system_backup_runs` (`created_at`);
