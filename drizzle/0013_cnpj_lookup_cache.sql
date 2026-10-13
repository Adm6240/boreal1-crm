CREATE TABLE `cnpj_lookup_cache` (
	`cnpj` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`payload` text NOT NULL,
	`expires_at` integer NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_cnpj_lookup_expiry` ON `cnpj_lookup_cache` (`expires_at`);
