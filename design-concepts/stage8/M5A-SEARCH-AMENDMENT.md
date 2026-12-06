# M5a — In-memory conversation search

**Status:** approved for this slice and implemented on `deepseek/redesign`.
**Scope:** session-only search across Direct Messages, Groups, Server text
channels and Rooms.
**Not in this slice:** SQLite FTS5, persistent search storage, message editing or
message deletion (those operations do not exist in the app).

## What search is

Search is a local index over conversations the signed-in user can currently
read. It is not another message store: message persistence remains the existing
Room, DM, Group and Channel store. Nothing about search is written to SQLite or
D1, so a restart starts with an empty index and rebuilds it from authorized
conversation pages.

The existing Search overlay, tabs (All, Messages, People, Rooms), scheduler
entry points (Ctrl+F), arrow-key movement, Enter and Escape stay in place.
People and Room-name results remain direct workspace searches; message hits
now cover all four conversation kinds in the Messages section.

## Index architecture

### Building and updating

`src/lib/search/messageIndex.ts` owns a bounded `Map<messageId, entry>` and a
`Map<scopeKey, Set<messageId>>`.

- The workspace calls `syncScope` after a conversation page loads, after a send
  succeeds, and when `message.new` arrives, so incoming messages are immediately
  searchable.
- Local bootstrap uses `replaceAll` because the local adapter returns every
  stored message at once.
- Re-syncing a page is idempotent: an existing message id is refreshed rather
  than inserted twice. The index also removes an edited message's old terms by
  replacing the entry.
- `removeMessage`, `removeScope` and `clear` exist for deletions and data
  resets. The current product has no message edit/delete UI, so those entry
  points are available for M5b and future message actions rather than wired to a
  nonexistent control.
- A search open starts a read-only warm-up of up to 120 authorized scopes, three
  requests at a time, yielding between conversations. It never calls
  `openConversation`: a DM with no existing conversation returns no rows instead
  of creating one.

### Bounds

| Bound | Value | Reason |
| --- | --- | --- |
| Messages per conversation | 500 | A single busy room cannot monopolise memory |
| Messages across the session | 10,000 | Keeps the session index predictable |
| Conversations warmed per open | 120 | Bounds request work and latency |
| Rendered/returned hits | 200 | Matches the approved Stage A render cap |

Eviction is oldest-first by message timestamp. The overlay uses
`useDeferredValue`, so typing does not block on a large query.

## Permission model

`src/lib/search/access.ts` derives the allowed set from the same filtered
workspace collections the screens already use:

- a Room must be in `rooms`;
- a Group must be in `groups`;
- a DM peer must still be in `friends`;
- a Channel must belong to a Server in `servers` and be a text channel.

Membership is checked twice:

1. **At indexing time** — `syncScope` refuses an unauthorized scope and removes
   anything already indexed for it.
2. **At query time** — every hit is re-checked against the current allowed set.
   A stale entry can never be returned after a leave, deletion or friendship
   removal.

Workspace removals (`removeRemoteRoom`, `removeRemoteServer`,
`removeRemoteGroup`, `removeRemoteChannel`, `removeFriend`) drop their index
scopes immediately. Group/Server member updates also drop the whole conversation
if the signed-in user is no longer in the member list, and `applyRemoteWorkspace`
clears the index because the account changed.

## Matching and navigation

Matching is case- and accent-insensitive. Every query token must appear in the
body or sender name; phrase matches, starts of words and sender matches score
higher, then newer messages win. Snippets are context windows around the first
match, capped at 140 characters. Results show sender, conversation context and a
relative timestamp.

`destinationForScope` maps a hit to the existing workspace routes:

| Scope | Destination |
| --- | --- |
| DM | Messages with that friend |
| Group | Messages with that Group selected |
| Server text channel | That Server and channel |
| Room | That Room |

The overlay sets a `searchTarget`; `ChatThread` scrolls to the message and
highlights it when it is in the loaded page. If the message is older than the
loaded page, the correct conversation still opens and the attempt is cleared
after a short delay.

## States and errors

- **Empty query:** existing hint, updated to say results stay on this PC.
- **Indexing:** a compact “Indexing conversations…” notice; a zero-result query
  says older conversations are still being indexed.
- **Ready, no hits:** the existing “No matches” message, scoped to the tab.
- **Partial failure:** a visible notice naming the number of conversations that
  could not be indexed, with Retry. Results that did load remain usable.
- **Membership/list changes:** the next search open re-warms; joins mark the
  status idle so a newly joined Group or Server is included.

## Verification

- Unit suite: all four scopes, duplicate prevention, incremental incoming
  messages, refresh, deletion, unauthorized indexing, stale-result removal,
  snippets/sender/timestamp, per-scope and total bounds, 200-hit cap, route
  mapping, and allowed-scope derivation.
- Frontend typecheck, production build and full Vitest suite.
- Bun and Cloudflare suites remain unchanged: this is a client-only search index
  and no provider protocol was added.
- Browser screenshots at 1920, 1280, 1024 and 940×620.

## Rollback

Revert this milestone's client files. There is no schema, D1 migration, server
route or protocol change to undo, and the prior Search overlay remains usable.
