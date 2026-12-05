-- Manual rollback for 0004_servers.sql. Run only after stopping writes and
-- backing up D1. Server and channel data belongs to M5d and is intentionally
-- removed; all Room and DM message rows are preserved byte-for-byte.

DELETE FROM messages WHERE scope_type = 'channel';
DROP TABLE IF EXISTS channel_reads;
DROP TABLE IF EXISTS channels;
DROP TABLE IF EXISTS server_members;
DROP TABLE IF EXISTS servers;

CREATE TABLE messages_pre_m5d (
  id         TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm')),
  scope_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO messages_pre_m5d (id, scope_type, scope_id, author_id, body, created_at)
  SELECT id, scope_type, scope_id, author_id, body, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_pre_m5d RENAME TO messages;
CREATE INDEX IF NOT EXISTS idx_messages_scope
  ON messages (scope_type, scope_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (author_id);
