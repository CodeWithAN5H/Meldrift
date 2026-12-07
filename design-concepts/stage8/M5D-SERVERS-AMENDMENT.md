# M5d Amendment — Persistent Servers and Channels

**Status:** approved and implemented in this slice.
**Scope:** one narrow amendment to Stage 8's schema restriction. It authorizes
M5d and nothing else. It does not change the separate FTS5 (M5b) or Groups
(M5c) decisions, and it does not turn M5 presentation work into a backend
milestone.

## 1. Why an amendment is needed

Stage 8 said the redesign permits only two schema changes (`messages_fts` in
M5b and the group tables in M5c). It also listed “Existing servers/channels” as
a backend source in `06-FEASIBILITY.md`. That second claim was false: Rooms
existed, but no account-backed Server, Channel or membership tables existed.
The M5 reference screens were fixture-backed, which is exactly what Stage 8
forbids shipping as product UI.

M5 cannot be completed honestly against fixtures. This amendment therefore
authorizes the minimum persistent model needed for real Servers, while keeping
every previously gated feature gated.

## 2. Scope of the exception

Authorized tables, and only these:

| Table | Purpose |
| --- | --- |
| `servers` | Account-backed community, owner, unique invite code, timestamps |
| `server_members` | Membership and `owner` / `member` role |
| `channels` | Text or Voice channel, ordered within one server, unique name per server |
| `channel_reads` | Per-user `last_read_at` for server-channel unread counts |

One existing table changes: `messages.scope_type` gains `channel`. SQLite
cannot alter a `CHECK` constraint, so both providers rebuild `messages` and
copy every Row/DM row unchanged. Channel messages stay in `messages`; no
parallel message store is created.

Explicitly **not** authorized or implemented here:

- FTS5 / `messages_fts` belongs to M5b; it is implemented separately and does
  not change M5d's server or channel tables.
- Groups tables, group membership or group UI (M5c) were gated when this
  amendment was written. They are now delivered separately by
  `M5C-GROUPS-AMENDMENT.md`; this document still defines no group behaviour.
- Replies/threads are not implemented. There is no reply table or hidden
  reply field. Mention *styling* is derived from `@DisplayName`, not stored.
- Server ownership transfer is not implemented.
- Arbitrary server or channel capacity caps are not invented. The only channel
  rule is that a server keeps at least one text channel.
- Streaming stays Room-only. Server voice reuses the existing voice plane.
- No offline or local-only server hosting. Servers require an account and are
  online.
- Rooms and DMs are not migrated into Servers, and Rooms stay temporary.

## 3. Product model

- **Server:** persistent community joined by seven-character invite code.
- **Roles:** exactly `owner` and `member` in this slice. Owners create/delete
  channels and delete the server; members may leave. The owner cannot leave;
  they must delete the server, because ownership transfer is deferred.
- **Channels:** `text` and `voice`. Creation seeds `#general` (text) and
  `Lounge` (voice).
- **Unread:** server-channel messages newer than `channel_reads.last_read_at`.
  Opening the channel marks it read. DMs and Rooms keep their existing paths.
- **Voice:** a Server voice channel is a voice scope keyed by channel id. Join
  requires current server membership and `channels.kind = 'voice'`; streaming
  and remote control remain Room-only.
- **Deletion:** deleting a server or channel removes its channel messages,
  memberships and reads. Room and DM messages are untouched.

## 4. Contract

Routes are available identically in the Bun and Cloudflare adapters:

| Method | Route | Authorization |
| --- | --- | --- |
| `POST` | `/api/servers` | signed in; creator becomes owner |
| `POST` | `/api/servers/join` | signed in; valid invite code |
| `POST` | `/api/servers/:id/leave` | member, not owner |
| `DELETE` | `/api/servers/:id` | owner only |
| `POST` | `/api/servers/:id/channels` | owner only |
| `DELETE` | `/api/servers/:id/channels/:channelId` | owner only; keeps one text channel |
| `POST` | `/api/channels/:id/read` | current server member |
| `GET` | `/api/messages?scopeType=channel&scopeId=…` | current server member |
| socket | `message.send` with `scopeType: 'channel'` | current server member |

Bootstrap includes `servers` with members, presence, channels and unread
counts. Socket events added: `server.members`, `server.deleted`,
`channel.created`, `channel.deleted`. `features.servers` announces capability
without changing the protocol version or existing Room/DM events.

## 5. Migration and rollback

**Bun / SQLite** (`server/src/db.ts`):

- `schemaVersion` uses `PRAGMA user_version`; M5d is version 1.
- Before the first migration of an existing file, `VACUUM INTO` writes a
  sibling `.pre-m5d-<timestamp>.bak`. Failure aborts startup.
- `migrateToM5d` runs in `BEGIN IMMEDIATE`: creates the four tables, rebuilds
  `messages` with `('room','dm','channel')`, copies rows, recreates indexes.
- `migrateDownFromM5d` deletes only `channel` messages, drops the four server
  tables, rebuilds the old two-value constraint, copies Row/DM rows unchanged,
  and resets `user_version` to 0.

**Cloudflare / D1** (`cloudflare/migrations/0004_servers.sql`):

- Additive table creation plus the same `messages` table rebuild.
- Manual rollback: `cloudflare/rollbacks/0004_servers.down.sql`, with the same
  data rules. D1 migrations have no automatic down; the SQL is explicit and
  must be run only after stopping writes and backing up D1.

Tests in `server/test/servers.test.ts` cover up → down → up with Room and DM
rows preserved, a pre-migration backup file, and a down migration that removes
channel-only data while preserving Room rows.

## 6. UI

The Server surface is real, not fixture-backed:

- Servers destination and persistent server tile rail.
- Channel sidebar with text/voice groups, owner-only create buttons, unread
  badges and invite.
- Overview with real channels and members; text channel with persisted
  conversation and `@DisplayName` mention styling; Voice channel screen that
  joins through the existing voice store; member panel with online/offline and
  owner role.
- Create/join server, create/delete channel, server settings, delete server and
  leave server flows. Owner-only destructive actions are hidden from members,
  and the server still enforces them.
- Rooms and DMs are visually and behaviourally unchanged.

## 7. Verification boundary

- Bun: typecheck, server tests and production build.
- Cloudflare: TypeScript check and D1 migration SQL. Worker behaviour is
  contract-compatible in code but this slice does not deploy it; no production
  D1 or Workers account is touched.
- Browser screenshots verify the web render. Tauri window behaviour and
  multi-machine voice are not claimed by screenshots.

## 8. Supersession

This amendment supersedes only the sentence in Stage 8 that limits schema
changes to `messages_fts` and the group tables, and the false “Existing
servers/channels” feasibility claim. All other Stage 8 rules remain in force,
including the separate FTS5 and Groups decisions, the Room/DM preservation rule and the
ban on shipping fixture-backed product screens.
