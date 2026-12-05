-- M5d: account-backed Servers and Channels, separate from Rooms.
-- Adds only the entities required for servers, members, channels and reads,
-- plus the message scope value needed to persist channel messages.

CREATE TABLE IF NOT EXISTS servers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_code TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_servers_owner ON servers (owner_id);

CREATE TABLE IF NOT EXISTS server_members (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_server_members_user ON server_members (user_id);

CREATE TABLE IF NOT EXISTS channels (
  id         TEXT PRIMARY KEY,
  server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name       TEXT NOT NULL COLLATE NOCASE,
  kind       TEXT NOT NULL CHECK (kind IN ('text','voice')),
  position   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (server_id, name)
);
CREATE INDEX IF NOT EXISTS idx_channels_server ON channels (server_id, position);

CREATE TABLE IF NOT EXISTS channel_reads (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id   TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);

-- D1/SQLite cannot alter a CHECK constraint in place. Copy every existing Room
-- and DM message unchanged, then replace the table with the wider constraint.
CREATE TABLE messages_m5d (
  id         TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm','channel')),
  scope_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO messages_m5d (id, scope_type, scope_id, author_id, body, created_at)
  SELECT id, scope_type, scope_id, author_id, body, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_m5d RENAME TO messages;
CREATE INDEX IF NOT EXISTS idx_messages_scope
  ON messages (scope_type, scope_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (author_id);
