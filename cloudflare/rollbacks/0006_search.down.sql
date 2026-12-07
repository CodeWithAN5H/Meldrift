-- Manual rollback for 0006_search.sql. Run only after stopping writes and
-- backing up D1. Only the derived index and its triggers are removed; every
-- message, room, DM, Group, Server and channel row is preserved unchanged.

DROP TRIGGER IF EXISTS messages_fts_user_au;
DROP TRIGGER IF EXISTS messages_fts_ad;
DROP TRIGGER IF EXISTS messages_fts_au;
DROP TRIGGER IF EXISTS messages_fts_ai;
DROP TABLE IF EXISTS messages_fts;
