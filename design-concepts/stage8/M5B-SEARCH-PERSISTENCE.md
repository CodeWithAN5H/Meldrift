# M5b — Persistent FTS5 conversation search

**Status:** implemented on `deepseek/redesign`.
**Depends on:** M5a session index.
**Covers:** DMs, Groups, Server text channels and Rooms.

## Architecture

M5b adds a persistent server-side index and keeps the M5a client index as the
offline/older-server fallback.

```text
messages table ──triggers──> messages_fts (FTS5)
                                  │
GET /api/search?q=… ──SQL membership predicate──> ranked hits + snippets
                                  │
client maps conversation ids ──> existing Search overlay and ChatThread target
```

- `messages_fts` is a self-contained FTS5 table. It stores message id, scope,
  author id, author name, body and timestamp, so a hit needs no second content
  lookup. `bm25()` orders results and `snippet()` returns the 140-character
  context window.
- The index is updated by SQLite triggers for message insert, body/scope/author
  update, message delete and display-name update. Re-indexing the same message
  replaces its row instead of creating a duplicate.
- A backfill in the up migration copies every existing message and current
  display name into the index before the triggers take over.
- The client calls `/api/search` when the connected server advertises
  `features.search`. It does not warm 120 conversation pages in that mode.
  Older servers and local-only mode still use the M5a index.
- A message arriving or being sent still updates the M5a session layer. The
  server trigger updates the durable layer. New queries use the durable layer;
  offline queries use the session layer.
- Client hits are also checked against the current workspace scope set. The
  server SQL is authoritative; the client check prevents a stale scope from
  being rendered between a leave event and the next server query.

## FTS5 provider compatibility

Both providers were verified with the same index shape:

| Provider | Storage | FTS5 | Query |
| --- | --- | --- | --- |
| Bun | `bun:sqlite` file | Available in the bundled SQLite | `MATCH`, `bm25`, `snippet` |
| Cloudflare D1 | D1 SQLite | Supported by D1 (including virtual tables) | Same `MATCH`, `bm25`, `snippet` |

D1's documented limitation is export of databases containing virtual tables,
not query support. The migration and provider tests do not assume the Bun
database and D1 are interchangeable at the file level; they run the same DDL
and SQL through each provider path.

No external search service, extension install or paid infrastructure is used.

## Authorization

The query contains the permission predicate, not a post-filter:

- Room: caller is in `room_members`.
- DM: caller is `member_a` or `member_b` of the conversation.
- Group: caller is in `group_members`.
- Channel: caller is in `server_members` and the channel is `kind = 'text'`.

Membership is evaluated for every query, so a leave, kick or deleted scope stops
returning hits immediately. Removing a scope removes its rows through the
existing message deletion path; the FTS delete trigger keeps the index in step.
Search never calls `openConversation`, so it cannot create a DM as a side
effect.

## Query grammar and bounds

- Input is reduced to at most eight letter/number terms after accent folding.
- Each term is a quoted FTS5 prefix (`"launch"*`), joined with `AND`;
  punctuation and FTS operators can never escape the bound MATCH parameter.
- `q` is capped at 200 characters. `limit` defaults to 50 and is clamped to
  1..200. The overlay renders at most 200 message hits.
- Empty queries return 400; punctuation-only queries return an empty result set.

This intentionally uses token-prefix semantics rather than the M5a substring
scan. `launch` and `launc` match; a mid-word fragment such as `aunch` does not.

## Migrations and rollback

### Bun

- Schema version 3 (`SCHEMA_VERSION_M5B`), applied after M5c/M5d.
- Before migrating a file database, `VACUUM INTO` writes a
  `<name>.pre-m5b-<timestamp>.bak` copy. A failed migration rolls back its
  transaction and leaves the service at the previous version.
- `migrateDownFromM5b` drops the four triggers and `messages_fts`, then restores
  `user_version = 2`. Message, Room, DM, Group, Server and Channel rows are not
  touched.
- M5c/M5d down migrations refuse to run while version 3 is present.

### Cloudflare D1

- `cloudflare/migrations/0006_search.sql`: create index, backfill, create
  triggers.
- `cloudflare/rollbacks/0006_search.down.sql`: drop triggers and index only.
- D1 has no automatic pre-migration file copy. Take a D1 export/backup before
  applying in an operator environment. The migration is additive and does not
  rewrite existing tables.

## Failure behavior

- If the server search request fails, the overlay keeps any loaded session
  results, shows a visible error with Retry, and does not break chat.
- If the offline index is still warming, the existing indexing notice remains.
- Empty, no-results, loading, error and retry states all share the M5a overlay
  and keyboard model.

## Verification

- Bun: all four scopes, sender matching, prefix query, malformed/blank queries,
  non-member isolation, leave revocation, no DM creation, insert/update/delete
  triggers, display-name update, restart persistence, v2→v3 backfill, backup and
  down/up preservation.
- Cloudflare: migration files applied over SQLite, all-scope backfill, SQL
  membership filtering, update/delete triggers, rollback and rebuild; plus a
  local Wrangler D1 migration and query run.
- Frontend: typecheck, full Vitest, production build, persistent browser search
  before and after a server restart, error/retry, all four result navigation
  targets with message focus, Escape/Ctrl+F, and screenshots at 1920, 1280, 1024
  and 940×620.

## Known limits

- FTS5 prefix matching is not substring matching.
- Results are the first 200 ranked hits; there is no pagination cursor yet.
- D1 databases containing the FTS virtual table need a special export path
  (or dropping/recreating the index) for operator backups.
- There is no message edit/delete UI; the triggers are exercised directly and
  are ready for future endpoints.
