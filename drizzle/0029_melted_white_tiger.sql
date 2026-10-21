CREATE TABLE `inventory_entry_corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`payload` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`reason` text NOT NULL,
	`author_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_inventory_entry_corrections` ON `inventory_entry_corrections` (`entry_id`,`created_at`);