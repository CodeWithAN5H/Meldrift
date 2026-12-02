-- Meldrift Cloudflare adapter, schema v1.
--
-- Mirrors the Bun service's SQLite schema so both adapters persist the same
-- model. Differences are deliberate and documented:
--   * sessions store a SHA-256 hash of the bearer token, never the token itself
--   * usernames are stored already normalised (lowercase) with a unique index
--   * rate_limits and turn_usage exist for abuse and billing safeguards
-- All timestamps are Unix milliseconds, like the Bun service.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  avatar_color  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS rooms (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('game', 'voice')),
  game_title     TEXT,
  invite_code    TEXT NOT NULL,
  owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_invite ON rooms (invite_code);
CREATE INDEX IF NOT EXISTS idx_rooms_owner ON rooms (owner_id);

CREATE TABLE IF NOT EXISTS room_members (
  room_id   TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('host', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members (user_id);

CREATE TABLE IF NOT EXISTS messages (
  id         TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('room', 'dm')),
  scope_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- Newest-first paging for one conversation; the id keeps ties deterministic.
CREATE INDEX IF NOT EXISTS idx_messages_scope
  ON messages (scope_type, scope_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (author_id);

CREATE TABLE IF NOT EXISTS dm_conversations (
  id         TEXT PRIMARY KEY,
  member_a   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_b   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_pair ON dm_conversations (member_a, member_b);
CREATE INDEX IF NOT EXISTS idx_dm_member_a ON dm_conversations (member_a);
CREATE INDEX IF NOT EXISTS idx_dm_member_b ON dm_conversations (member_b);

CREATE TABLE IF NOT EXISTS friend_links (
  user_a       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  requested_by TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_a, user_b)
);
CREATE INDEX IF NOT EXISTS idx_friend_links_b ON friend_links (user_b);

-- Best-effort auth throttle. One row per client key, reset lazily.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- TURN safeguards. `day` and `month` rows are kept in one table:
--   key = 'd:2026-11-29' or 'm:2026-11'
-- `gb_used` is operator-recorded from Cloudflare's dashboard because the TURN
-- API does not report per-credential relay volume.
CREATE TABLE IF NOT EXISTS turn_usage (
  period             TEXT PRIMARY KEY,
  credentials        INTEGER NOT NULL DEFAULT 0,
  credential_seconds INTEGER NOT NULL DEFAULT 0,
  gb_used            REAL NOT NULL DEFAULT 0,
  updated_at         INTEGER NOT NULL DEFAULT 0
);
