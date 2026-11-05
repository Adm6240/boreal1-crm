DROP INDEX `idx_serial_identity`;--> statement-breakpoint
DROP INDEX `idx_serial_seal`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_serial_identity` ON `inventory_serial_units` (`kind`,`serial_key`) WHERE "inventory_serial_units"."status" <> 'voided';--> statement-breakpoint
CREATE UNIQUE INDEX `idx_serial_seal` ON `inventory_serial_units` (`seal_key`) WHERE "inventory_serial_units"."status" <> 'voided';