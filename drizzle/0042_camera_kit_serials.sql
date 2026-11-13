DROP TRIGGER IF EXISTS serial_parent_insert;
--> statement-breakpoint
CREATE TRIGGER serial_parent_insert BEFORE INSERT ON inventory_serial_units WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.kind NOT IN ('battery','charger','base') OR NOT EXISTS(SELECT 1 FROM inventory_serial_units WHERE id=NEW.parent_id AND kind='equipment' AND status='available' AND json_extract(payload,'$.'||NEW.kind||'ItemId')=NEW.item_id) THEN RAISE(ABORT,'serial_parent') END;
END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS serial_parent_update;
--> statement-breakpoint
CREATE TRIGGER serial_parent_update BEFORE UPDATE OF parent_id ON inventory_serial_units WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.kind NOT IN ('battery','charger','base') OR NOT EXISTS(SELECT 1 FROM inventory_serial_units WHERE id=NEW.parent_id AND kind='equipment' AND status='available' AND json_extract(payload,'$.'||NEW.kind||'ItemId')=NEW.item_id) THEN RAISE(ABORT,'serial_parent') END;
END;
