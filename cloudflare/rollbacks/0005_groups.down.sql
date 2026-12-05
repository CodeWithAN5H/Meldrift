-- Manual rollback for 0005_groups.sql. Run only after stopping writes and
-- backing up D1. Group-only data is removed; every Room, DM, Server and
-- Server-channel message row is preserved byte-for-byte.

DELETE FROM messages WHERE scope_type = 'group';
DROP TABLE IF EXISTS group_invites;
DROP TABLE IF EXISTS group_members;
DROP TABLE IF EXISTS groups;

CREATE TABLE messages_m5d_restore (
  id         TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm','channel')),
  scope_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO messages_m5d_restore (id, scope_type, scope_id, author_id, body, created_at)
  SELECT id, scope_type, scope_id, author_id, body, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_m5d_restore RENAME TO messages;
CREATE INDEX IF NOT EXISTS idx_messages_scope
  ON messages (scope_type, scope_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (author_id);
