-- Realtime TURN usage can now carry who measured it: an operator or a read of
-- Cloudflare's GraphQL analytics. Existing rows keep the historical default.
ALTER TABLE turn_usage ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
