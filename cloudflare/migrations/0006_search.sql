-- M5b: persistent ranked message search.
--
-- D1 exposes SQLite's FTS5 module, so this is the same index shape as the Bun
-- adapter: a self-contained FTS5 table with stored metadata columns, BM25
-- ranking and a server-generated snippet. No message or conversation table is
-- rewritten. The backfill covers every message that existed before M5b.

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
