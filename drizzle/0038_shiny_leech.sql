CREATE TABLE `inventory_edit_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`target` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` text,
	`used_by` text,
	`operation_id` text,
	`payload_hash` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_inventory_edit_code_hash` ON `inventory_edit_codes` (`code_hash`);--> statement-breakpoint
CREATE TABLE `inventory_movement_corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`movement_id` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`reason` text NOT NULL,
	`author_id` text NOT NULL,
	`approval_id` text NOT NULL,
	`created_at` text NOT NULL
);
