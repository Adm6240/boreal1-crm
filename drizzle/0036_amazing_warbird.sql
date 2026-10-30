CREATE TABLE `rental_contracts` (
	`order_id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `client_orders`(`id`) ON UPDATE no action ON DELETE no action
);

--> statement-breakpoint
DROP TRIGGER serial_origin_immutable;
--> statement-breakpoint
CREATE TRIGGER serial_origin_immutable BEFORE UPDATE OF origin_id,serial_key,kind,receipt_id ON inventory_serial_units BEGIN
 SELECT RAISE(ABORT,'serial_origin_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER serial_item_return_guard BEFORE UPDATE OF item_id ON inventory_serial_units WHEN NEW.item_id IS NOT OLD.item_id BEGIN
 SELECT CASE WHEN NOT (
  OLD.status='dispatched' AND NEW.status='available' AND NEW.order_id IS NULL AND NEW.parent_id IS NULL AND NEW.revision=OLD.revision+1
  AND EXISTS(SELECT 1 FROM inventory_serial_events e WHERE e.unit_id=OLD.id AND e.action='contract_return' AND e.order_id=OLD.order_id
   AND json_extract(e.payload,'$.priorRevision')=OLD.revision AND json_extract(e.payload,'$.originItemId')=OLD.item_id
   AND json_extract(e.payload,'$.destinationItemId')=NEW.item_id)
 ) THEN RAISE(ABORT,'serial_origin_immutable') END;
END;
