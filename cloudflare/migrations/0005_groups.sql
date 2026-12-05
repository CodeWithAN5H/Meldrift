-- M5c: private, invitation-only Groups.
--
-- Groups are not Servers and have no channels or roles. Membership, ownership
-- and single-use invitations live in their own tables. Group text reuses the
-- one messages table, so the CHECK is rebuilt and every existing Room, DM and
-- Server-channel row is copied unchanged.

CREATE TABLE IF NOT EXISTS groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_groups_owner ON groups (owner_id);

CREATE TABLE IF NOT EXISTS group_members (
  group_id  TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);

-- Only the SHA-256 hash of the invitation is stored. The raw token is returned
-- once to the owner, expires, and is consumed on the first successful join.
CREATE TABLE IF NOT EXISTS group_invites (
  token_hash TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  used_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_group_invites_group ON group_invites (group_id);

CREATE TABLE messages_m5c (
  id         TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm','channel','group')),
  scope_id   TEXT NOT NULL,
  author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO messages_m5c (id, scope_type, scope_id, author_id, body, created_at)
  SELECT id, scope_type, scope_id, author_id, body, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_m5c RENAME TO messages;
CREATE INDEX IF NOT EXISTS idx_messages_scope
  ON messages (scope_type, scope_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (author_id);
