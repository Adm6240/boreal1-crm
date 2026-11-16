CREATE TABLE maintenance_technicians (name_key TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL);
INSERT INTO maintenance_technicians (name_key,name,active,updated_by,updated_at) VALUES
('daniel','Daniel',1,'initial-team','2026-11-16T00:00:00Z'),
('felipe m.','Felipe M.',1,'initial-team','2026-11-16T00:00:00Z'),
('vitor','Vitor',1,'initial-team','2026-11-16T00:00:00Z'),
('fernando teixeira','Fernando Teixeira',1,'initial-team','2026-11-16T00:00:00Z');
