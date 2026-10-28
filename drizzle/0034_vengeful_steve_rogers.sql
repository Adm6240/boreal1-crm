DROP INDEX `idx_inventory_sku`;--> statement-breakpoint
ALTER TABLE `inventory_items` ADD `location` text DEFAULT 'Boreal' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_inventory_sku` ON `inventory_items` (`sku`,`location`);