DROP INDEX `idx_inventory_order_item`;--> statement-breakpoint
CREATE INDEX `idx_inventory_order_item` ON `inventory_movements` (`order_id`,`item_id`);