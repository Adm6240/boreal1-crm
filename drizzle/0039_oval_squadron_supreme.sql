CREATE TABLE `inventory_edit_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`target` text NOT NULL,
	`method` text NOT NULL,
	`path` text NOT NULL,
	`payload` text NOT NULL,
	`payload_hash` text NOT NULL,
	`snapshot` text NOT NULL,
	`reason` text NOT NULL,
	`requester` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_at` text NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`expires_at` integer,
	`secret` text,
	`approval_id` text,
	`rejection_reason` text,
	`executed_at` text,
	`revision` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_inventory_requests_status` ON `inventory_edit_requests` (`status`,`requested_at`);--> statement-breakpoint
CREATE INDEX `idx_inventory_requests_owner` ON `inventory_edit_requests` (`requester`);