CREATE TABLE access_connector (id TEXT PRIMARY KEY, token_hash TEXT, generation TEXT, captured_at TEXT, synced_at TEXT, row_count INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
INSERT INTO access_connector(id) VALUES ('maintenance');
--> statement-breakpoint
CREATE TABLE access_sync_runs (id TEXT PRIMARY KEY, captured_at TEXT NOT NULL, fingerprint TEXT NOT NULL, expected_count INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'staging', created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE access_os_mirror (generation TEXT NOT NULL, external_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(generation,external_id), FOREIGN KEY(generation) REFERENCES access_sync_runs(id));
--> statement-breakpoint
