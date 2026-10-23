CREATE TABLE `live_sync_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL
);

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_profiles_insert` AFTER INSERT ON `client_profiles` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_profiles_update` AFTER UPDATE ON `client_profiles` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_profiles_delete` AFTER DELETE ON `client_profiles` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_history_clients_insert` AFTER INSERT ON `history_clients` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_history_clients_update` AFTER UPDATE ON `history_clients` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_history_clients_delete` AFTER DELETE ON `history_clients` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_access_insert` AFTER INSERT ON `client_access` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_access_update` AFTER UPDATE ON `client_access` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_access_delete` AFTER DELETE ON `client_access` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_import_records_insert` AFTER INSERT ON `import_records` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_import_records_update` AFTER UPDATE ON `import_records` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_import_records_delete` AFTER DELETE ON `import_records` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_project_stages_insert` AFTER INSERT ON `project_stages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_project_stages_update` AFTER UPDATE ON `project_stages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_project_stages_delete` AFTER DELETE ON `project_stages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_app_users_insert` AFTER INSERT ON `app_users` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_app_users_update` AFTER UPDATE ON `app_users` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_app_users_delete` AFTER DELETE ON `app_users` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_orders_insert` AFTER INSERT ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_orders_update` AFTER UPDATE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_crm_client_orders_delete` AFTER DELETE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('crm',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_goal_settings_insert` AFTER INSERT ON `goal_settings` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_goal_settings_update` AFTER UPDATE ON `goal_settings` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_goal_settings_delete` AFTER DELETE ON `goal_settings` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_sales_history_insert` AFTER INSERT ON `sales_history` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_sales_history_update` AFTER UPDATE ON `sales_history` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_sales_history_delete` AFTER DELETE ON `sales_history` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_client_orders_insert` AFTER INSERT ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_client_orders_update` AFTER UPDATE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_goals_client_orders_delete` AFTER DELETE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('goals',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_workflow_client_orders_insert` AFTER INSERT ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('workflow',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_workflow_client_orders_update` AFTER UPDATE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('workflow',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_workflow_client_orders_delete` AFTER DELETE ON `client_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('workflow',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_items_insert` AFTER INSERT ON `inventory_items` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_items_update` AFTER UPDATE ON `inventory_items` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_items_delete` AFTER DELETE ON `inventory_items` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_kits_insert` AFTER INSERT ON `inventory_kits` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_kits_update` AFTER UPDATE ON `inventory_kits` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_kits_delete` AFTER DELETE ON `inventory_kits` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movements_insert` AFTER INSERT ON `inventory_movements` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movements_update` AFTER UPDATE ON `inventory_movements` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movements_delete` AFTER DELETE ON `inventory_movements` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movement_notes_insert` AFTER INSERT ON `inventory_movement_notes` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movement_notes_update` AFTER UPDATE ON `inventory_movement_notes` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_movement_notes_delete` AFTER DELETE ON `inventory_movement_notes` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_units_insert` AFTER INSERT ON `inventory_serial_units` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_units_update` AFTER UPDATE ON `inventory_serial_units` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_units_delete` AFTER DELETE ON `inventory_serial_units` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_shortages_insert` AFTER INSERT ON `inventory_serial_shortages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_shortages_update` AFTER UPDATE ON `inventory_serial_shortages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_inventory_inventory_serial_shortages_delete` AFTER DELETE ON `inventory_serial_shortages` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('inventory',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_orders_insert` AFTER INSERT ON `service_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_orders_update` AFTER UPDATE ON `service_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_orders_delete` AFTER DELETE ON `service_orders` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_equipment_insert` AFTER INSERT ON `service_equipment` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_equipment_update` AFTER UPDATE ON `service_equipment` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;

--> statement-breakpoint
CREATE TRIGGER `sync_service_service_equipment_delete` AFTER DELETE ON `service_equipment` BEGIN
 INSERT INTO live_sync_versions(id,revision) VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1;
END;
