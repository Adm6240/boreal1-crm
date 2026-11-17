CREATE INDEX IF NOT EXISTS idx_access_service_date ON access_os_mirror(generation,json_extract(payload,'$.serviceType'),json_extract(payload,'$.completedAt'));
CREATE INDEX IF NOT EXISTS idx_access_entry_date ON access_os_mirror(generation,json_extract(payload,'$.serviceType'),json_extract(payload,'$.entryDate'));
