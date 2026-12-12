import { Database } from 'bun:sqlite';

/* --------------------------------------------------------------------------
   Server persistence. One SQLite file, WAL enabled, prepared statements cached
   by bun:sqlite. All timestamps are Unix milliseconds.

   M5d adds account-backed Servers and Channels. They are separate from rooms:
   no server is a room, and no channel is a room. The only change to an
   existing table is the message scope constraint, which gains 'channel'.
   -------------------------------------------------------------------------- */

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  password_hash: string;
  created_at: number;
}

export interface RoomRow {
  id: string;
  name: string;
  kind: string;
  game_title: string | null;
  invite_code: string;
  owner_id: string;
  created_at: number;
  last_active_at: number;
}

export interface MessageRow {
  id: string;
  scope_type: string;
  scope_id: string;
  author_id: string;
  body: string;
  created_at: number;
}

export interface ServerRow {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  created_at: number;
  updated_at: number;
}

export interface ChannelRow {
  id: string;
  server_id: string;
  name: string;
  kind: string;
  position: number;
  created_at: number;
}

export interface GroupRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
  updated_at: number;
}

export interface GroupInviteRow {
  token_hash: string;
  group_id: string;
  created_by: string;
  created_at: number;
  expires_at: number;
  used_by: string | null;
  used_at: number | null;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SCHEMA_VERSION_M5D = 1;
const SCHEMA_VERSION_M5C = 2;
const SCHEMA_VERSION_M5B = 3;
/** M6: sessions gain a fixed expiry, matching the Cloudflare adapter. */
const SCHEMA_VERSION_M6 = 4;

export function makeInviteCode(): string {
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
  return out;
}

export function makeToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function openDatabase(path: string): Database {
  const db = new Database(path, { create: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 3000;');
  migrate(db, path);
  return db;
}

export function schemaVersion(db: Database): number {
  const row = db.query('PRAGMA user_version').get() as { user_version: number };
  return row.user_version;
}

/**
 * VACUUM INTO produces a consistent copy even while WAL contains committed
 * pages. It is the backup taken before the only migration that changes an
 * existing table. A backup failure aborts the migration: starting up with a
 * half-migrated database would be worse than refusing to start.
 */
function backupBeforeM5d(db: Database, path: string): void {
  if (path === ':memory:' || schemaVersion(db) >= SCHEMA_VERSION_M5D) return;
  backupDatabase(db, path, 'pre-m5d');
}

function backupBeforeM5c(db: Database, path: string): void {
  if (path === ':memory:' || schemaVersion(db) >= SCHEMA_VERSION_M5C) return;
  backupDatabase(db, path, 'pre-m5c');
}

function backupBeforeM5b(db: Database, path: string): void {
  if (path === ':memory:' || schemaVersion(db) >= SCHEMA_VERSION_M5B) return;
  backupDatabase(db, path, 'pre-m5b');
}

function backupDatabase(db: Database, path: string, label: string): void {
  const target = `${path}.${label}-${Date.now()}.bak`;
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
}

export function migrate(db: Database, path = ':memory:'): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name  TEXT NOT NULL,
      avatar_color  TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      last_seen  INTEGER NOT NULL,
      expires_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id             TEXT PRIMARY KEY,
      name           TEXT NOT NULL,
      kind           TEXT NOT NULL CHECK (kind IN ('game','voice')),
      game_title     TEXT,
      invite_code    TEXT NOT NULL UNIQUE,
      owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at     INTEGER NOT NULL,
      last_active_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS room_members (
      room_id   TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role      TEXT NOT NULL DEFAULT 'member',
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id         TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm')),
      scope_id   TEXT NOT NULL,
      author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_scope
      ON messages (scope_type, scope_id, created_at);

    CREATE TABLE IF NOT EXISTS dm_conversations (
      id         TEXT PRIMARY KEY,
      member_a   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_b   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      UNIQUE (member_a, member_b)
    );

    CREATE TABLE IF NOT EXISTS friend_links (
      user_a       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status       TEXT NOT NULL CHECK (status IN ('pending','accepted')),
      requested_by TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      PRIMARY KEY (user_a, user_b)
    );
  `);

  if (schemaVersion(db) < SCHEMA_VERSION_M5D) {
    backupBeforeM5d(db, path);
    migrateToM5d(db);
  }
  if (schemaVersion(db) < SCHEMA_VERSION_M5C) {
    backupBeforeM5c(db, path);
    migrateToM5c(db);
  }
  if (schemaVersion(db) < SCHEMA_VERSION_M5B) {
    backupBeforeM5b(db, path);
    migrateToM5b(db);
  }
  if (schemaVersion(db) < SCHEMA_VERSION_M6) migrateToM6(db);
}

/**
 * Up migration. SQLite cannot alter a CHECK constraint, so the messages table
 * is rebuilt and every existing row is copied. Existing room and DM rows are
 * preserved exactly; channel messages are only possible after this succeeds.
 */
export function migrateToM5d(db: Database): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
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
    `);

    const definition = db
      .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
      .get() as { sql: string } | null;
    if (!definition?.sql.includes("'channel'")) {
      db.exec(`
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
      `);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION_M5D};`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/**
 * Down migration for rollback verification. Channel data belongs to M5d and is
 * deleted first; every Room and DM row is copied back unchanged. This is only
 * safe when the caller has already stopped the service and backed up the DB.
 */
export function migrateDownFromM5d(db: Database): void {
  if (schemaVersion(db) >= SCHEMA_VERSION_M5B) {
    throw new Error('Roll M5b back before M5d');
  }
  if (schemaVersion(db) >= SCHEMA_VERSION_M5C) {
    throw new Error('Roll M5c back before M5d');
  }
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DELETE FROM messages WHERE scope_type = 'channel';
      DROP TABLE IF EXISTS channel_reads;
      DROP TABLE IF EXISTS channels;
      DROP TABLE IF EXISTS server_members;
      DROP TABLE IF EXISTS servers;
    `);
    const definition = db
      .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
      .get() as { sql: string } | null;
    if (definition?.sql.includes("'channel'")) {
      db.exec(`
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
      `);
    }
    db.exec('PRAGMA user_version = 0;');
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * M5c up migration. Group messages join the one existing message store. The
 * messages CHECK is rebuilt a second time, preserving every Room, DM and
 * Server-channel row, and the Group tables reference users only.
 */
export function migrateToM5c(db: Database): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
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
    `);

    const definition = db
      .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
      .get() as { sql: string } | null;
    if (!definition?.sql.includes("'group'")) {
      db.exec(`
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
      `);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION_M5C};`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/**
 * M5c down migration. Group-only data is deleted; Room, DM, Server and channel
 * rows are copied back unchanged. Only safe with the service stopped.
 */
export function migrateDownFromM5c(db: Database): void {
  if (schemaVersion(db) >= SCHEMA_VERSION_M5B) {
    throw new Error('Roll M5b back before M5c');
  }
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DELETE FROM messages WHERE scope_type = 'group';
      DROP TABLE IF EXISTS group_invites;
      DROP TABLE IF EXISTS group_members;
      DROP TABLE IF EXISTS groups;
    `);
    const definition = db
      .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
      .get() as { sql: string } | null;
    if (definition?.sql.includes("'group'")) {
      db.exec(`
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
      `);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION_M5D};`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/** Friend links are stored once per pair, ordered, so both directions agree. */
export function migrateToM5b(db: Database): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        message_id UNINDEXED,
        scope_type UNINDEXED,
        scope_id UNINDEXED,
        author_id UNINDEXED,
        author_name,
        body,
        created_at UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );

      INSERT INTO messages_fts
        (rowid, message_id, scope_type, scope_id, author_id, author_name, body, created_at)
      SELECT messages.rowid, messages.id, messages.scope_type, messages.scope_id,
             messages.author_id, users.display_name, messages.body, messages.created_at
      FROM messages JOIN users ON users.id = messages.author_id;

      CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts
          (rowid, message_id, scope_type, scope_id, author_id, author_name, body, created_at)
        SELECT new.rowid, new.id, new.scope_type, new.scope_id, new.author_id,
               users.display_name, new.body, new.created_at
        FROM users WHERE users.id = new.author_id;
      END;

      CREATE TRIGGER IF NOT EXISTS messages_fts_au
      AFTER UPDATE OF body, scope_type, scope_id, author_id ON messages BEGIN
        DELETE FROM messages_fts WHERE rowid = old.rowid;
        INSERT INTO messages_fts
          (rowid, message_id, scope_type, scope_id, author_id, author_name, body, created_at)
        SELECT new.rowid, new.id, new.scope_type, new.scope_id, new.author_id,
               users.display_name, new.body, new.created_at
        FROM users WHERE users.id = new.author_id;
      END;

      CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
        DELETE FROM messages_fts WHERE rowid = old.rowid;
      END;

      CREATE TRIGGER IF NOT EXISTS messages_fts_user_au
      AFTER UPDATE OF display_name ON users BEGIN
        DELETE FROM messages_fts
        WHERE rowid IN (SELECT rowid FROM messages WHERE author_id = new.id);
        INSERT INTO messages_fts
          (rowid, message_id, scope_type, scope_id, author_id, author_name, body, created_at)
        SELECT messages.rowid, messages.id, messages.scope_type, messages.scope_id,
               messages.author_id, new.display_name, messages.body, messages.created_at
        FROM messages WHERE messages.author_id = new.id;
      END;
    `);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION_M5B};`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/**
 * Down migration. Only the derived search index is removed; every message and
 * conversation row is untouched. Stop the service and keep the pre-m5b backup
 * before running this.
 */
export function migrateDownFromM5b(db: Database): void {
  if (schemaVersion(db) < SCHEMA_VERSION_M5B) return;
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DROP TRIGGER IF EXISTS messages_fts_user_au;
      DROP TRIGGER IF EXISTS messages_fts_ad;
      DROP TRIGGER IF EXISTS messages_fts_au;
      DROP TRIGGER IF EXISTS messages_fts_ai;
      DROP TABLE IF EXISTS messages_fts;
      PRAGMA user_version = ${SCHEMA_VERSION_M5C};
    `);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/**
 * M6 up migration: add `sessions.expires_at`. Existing rows get 0, which reads
 * as already expired, so every client signs in again once after the upgrade.
 * Stored tokens are digests, so an old session is no longer a usable
 * credential anyway; deleting them silently would leave dead rows behind.
 */
export function migrateToM6(db: Database): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const columns = db.query('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'expires_at')) {
      db.exec('ALTER TABLE sessions ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;');
    }
    db.exec('DELETE FROM sessions WHERE expires_at <= 0;');
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION_M6};`);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

/** Friend links are stored once per pair, ordered, so both directions agree. */
export function orderedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}
