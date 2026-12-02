# Meldrift on Cloudflare

The second implementation of the Meldrift server contract, for people who want a
hosted server without running a machine. It is **not required** to use Meldrift:
local mode still runs the bundled Bun sidecar, and self-hosting still works.

```
Cloudflare Worker      HTTP routes, authentication, D1 queries, WS routing
SessionHub (DO/user)   sockets, presence, direct messages, friend events
RoomHub (DO/room)      voice roster, one stream, one control grant per room
D1                     accounts, sessions, friends, rooms, messages
Realtime TURN          optional relay fallback (off by default)
```

Live state is sharded twice: per user and per room. The desktop client keeps its
single WebSocket; room events are forwarded by the user's session object to that
room's object, which fans out to the other members. One busy room cannot slow
down another, and no object coordinates the whole deployment.

Read `docs/SERVER_CONTRACT.md` first: it describes what any Meldrift backend
must do, and why this adapter is shaped the way it is.

## Prerequisites

- A Cloudflare account. Workers, Durable Objects (SQLite-backed) and D1 all have
  free allowances; this adapter is written to stay inside them.
- Node 20+ or Bun, for Wrangler.
- **You** authenticate Wrangler. Never paste an API token into a chat, a commit
  or an issue.

## 1. Install and create the database

```bash
cd cloudflare
bun install            # or: npm install

npx wrangler login
npx wrangler d1 create meldrift
```

The command prints a `database_id`. Put it in `wrangler.jsonc`:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "meldrift",
    "database_id": "paste-the-id-here",
    "migrations_dir": "migrations"
  }
]
```

`00000000-0000-0000-0000-000000000000` is a placeholder and will not deploy.

## 2. Apply the schema

```bash
npx wrangler d1 migrations apply meldrift --local    # local dev database
npx wrangler d1 migrations apply meldrift --remote   # the real one
```

Migrations are plain SQL under `cloudflare/migrations/` and are applied in order.
Never edit an applied migration; add the next numbered file instead.

## 3. Configure limits (optional)

`wrangler.jsonc` `vars`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MELDRIFT_MAX_ROOM_MEMBERS` | `3` | People per group, host included. Also bounds voice, spectators and control. |
| `MELDRIFT_PASSWORD_ITERATIONS` | `100000` | PBKDF2-SHA256 iterations. Fixed at 100,000 by the platform: the Workers runtime refuses higher counts and lower ones weaken hashes. Existing hashes keep their own count. |
| `MELDRIFT_SESSION_DAYS` | `30` | Session lifetime. |
| `MELDRIFT_AUTH_BURST` | `12` | Auth attempts per client address per minute. |
| `MELDRIFT_ALLOWED_ORIGINS` | empty | Comma-separated browser origins. Empty accepts any origin (local mode); when set, a request that carries an `Origin` must match, including the `/ws` upgrade. Requests with no `Origin` (the packaged desktop client, curl) are always accepted. |
| `MELDRIFT_STUN_URLS` | `stun:stun.cloudflare.com:3478` | Comma-separated STUN URLs. |
| `MELDRIFT_TURN_ENABLED` | `false` | Turns the relay fallback on. Leave false until you have read the TURN section. |
| `MELDRIFT_TURN_KEY_ID` | — | Realtime TURN key id (not a secret). |
| `MELDRIFT_TURN_TTL_SECONDS` | `1800` | Credential lifetime, 60–172800. This is also how long an already-issued credential keeps relaying after the gate stops issuing, so keep it short. |
| `MELDRIFT_TURN_DAILY_CREDENTIAL_LIMIT` | `100` | Hard stop for credential issuance per day. |
| `MELDRIFT_TURN_MONTHLY_GB_LIMIT` | `1000` | Budget you are willing to relay per month (Cloudflare's shared free allowance is 1,000 GB, so lower this to keep headroom). |
| `MELDRIFT_TURN_SAFETY_PERCENT` | `80` | Stop issuing at this percentage of the monthly budget. |
| `MELDRIFT_TURN_USAGE_MODE` | `unmeasured` | `unmeasured`, `manual` or `analytics`. Only the last two enforce a byte budget, and they fail closed without a fresh reading. |
| `MELDRIFT_CF_ACCOUNT_ID` | — | Account id for the analytics read (`analytics` mode). |
| `MELDRIFT_TURN_USAGE_MAX_AGE_SECONDS` | `120` (analytics) / `259200` (manual) | How old a measurement may be before issuance is refused. |

Secrets (`MELDRIFT_TURN_KEY_API_TOKEN`, and `MELDRIFT_CF_ANALYTICS_TOKEN` when
`analytics` mode is used) are set with `wrangler secret put` and must never
appear in `wrangler.jsonc`, the repo or the desktop app. The analytics token
only needs **Account Analytics** read permission.

## 4. Deploy

```bash
npx wrangler deploy
```

Wrangler prints the `https://<name>.<subdomain>.workers.dev` address. The first
deploy creates both Durable Object classes (`SessionHub`, `RoomHub`) using the
`v1` migration in `wrangler.jsonc`. Do not rename or remove that migration tag
after deploying; add a new tag for a new class.

Then, in Meldrift: **Settings → Account → Mode → Remote server**, enter the
`https://` address, press **Test connection** (it reports the provider, the
effective group cap and whether TURN is available), and sign up.

Everyone who should play together must use the same address. Switching back to
**Local** stops using Cloudflare immediately and returns to the bundled server;
nothing is deleted on either side.

## 5. Local development

```bash
npx wrangler d1 migrations apply meldrift --local
npx wrangler dev --port 8788
```

`wrangler dev` runs the Worker, Durable Object and D1 locally in workerd; no
Cloudflare credentials are needed. To allow the conformance suite to register
many accounts from one address, raise the auth burst for the session:

```bash
npx wrangler dev --port 8788 --var MELDRIFT_AUTH_BURST:500
```

Then run the shared contract suite against it:

```bash
cd ../server
MELDRIFT_CONTRACT_URL=http://127.0.0.1:8788 \
  bun test test/contract.test.ts --timeout 20000
```

The longer timeout is for local `workerd`, where object-to-object calls and
D1 writes are noticeably slower than in production; the contract suite itself is
unchanged and also passes against the Bun adapter with its default timeout.

Adapter unit tests (password hashing, TURN gates):

```bash
cd cloudflare
bun test
./node_modules/.bin/tsc --noEmit
```

## 6. TURN (optional, off by default)

Direct P2P is attempted first and works without TURN. TURN only helps when both
peers are behind restrictive NATs, and it can cost money.

Pricing, as documented by Cloudflare: Realtime **SFU and TURN share one free
allowance of 1,000 GB egress per month**, then **$0.05/GB**. They are not
separate free tiers, ingress is free, and the allowance is shared with any SFU
usage on the same account. It is not a spending cap: nothing stops billing at
1,000 GB. Cloudflare may require a payment method before a TURN key can be used.

1. Create a **TURN key** in the dashboard (Realtime → TURN), or
   `POST /accounts/{account_id}/calls/turn_keys`.
2. Store the key id and token:

   ```bash
   npx wrangler secret put MELDRIFT_TURN_KEY_API_TOKEN
   ```

   Set `MELDRIFT_TURN_KEY_ID` in `wrangler.jsonc` and `MELDRIFT_TURN_ENABLED` to
   `"true"`.
3. Decide how usage is measured:
   - `MELDRIFT_TURN_USAGE_MODE=analytics` (recommended) reads month-to-date
     `egressBytes` from Cloudflare's GraphQL API. It needs
     `MELDRIFT_CF_ACCOUNT_ID` plus a token with **Account Analytics**:

     ```bash
     npx wrangler secret put MELDRIFT_CF_ANALYTICS_TOKEN
     ```

     Cloudflare reports TURN activity in analytics within about 30 seconds; the
     default max age is 120 s. If the read fails, returns a partial page, or no
     fresh value is cached, **issuance stops** rather than assuming the budget
     is intact.

     Limitations you should know before relying on it:
     - `callsTurnUsageAdaptiveGroups` is an **adaptively sampled** dataset, so
       the returned sum is an estimate of billed traffic, not an invoice. The
       query asks for one ungrouped aggregate for the whole month (Cloudflare's
       own billing guidance), which is the shape least affected by sampling,
       but a byte budget driven by it is approximate.
     - The stored month total only ever moves up (`MAX`), so a delayed or
       partial read cannot hand budget back. A new credential no longer
       refreshes the reading's age; only an actual measurement does.
     - "Month" is the UTC calendar month, which is how Cloudflare bills. A read
       taken just after midnight UTC on the 1st starts from zero.
   - `MELDRIFT_TURN_USAGE_MODE=manual` uses an operator-entered total and refuses
     when it is older than the max age (default 72 h).
   - `MELDRIFT_TURN_USAGE_MODE=unmeasured` (default) enforces only the daily
     credential count. Capabilities say so: `turn.measurement`.

     ```bash
     npx wrangler d1 execute meldrift --remote --command \
       "UPDATE turn_usage SET gb_used = 123.4, updated_at = $(date +%s000), \
        measured_at = $(date +%s000), source = 'manual' WHERE period = 'm:2026-11'"
     ```
4. Deploy. `GET /api/capabilities` reports `turn.enabled`,
   `turn.measurement` and the budget; `GET /api/voice/ice` (signed in) returns
   short-lived credentials with `expiresAt`.

**What the gate can and cannot stop.** It stops *new* relay credentials.
Stopping issuance does **not** revoke credentials that were already handed out:
a call that is already relaying keeps consuming egress until its credential
expires (Cloudflare then stops billing and drops the allocation shortly after),
so the credential TTL — not the gate — bounds the overshoot. That is why the
default TTL is 30 minutes; set `MELDRIFT_TURN_TTL_SECONDS` to a few minutes if
you want a tripped gate to bite quickly.

Cloudflare also exposes a per-credential revoke call
(`POST /v1/turn/keys/{key}/credentials/{username}/revoke`). This adapter does
**not** call it — it would need the minted username stored per user and a
lifecycle to act on, which is beyond the current design. Treat it as an
operator action, not something the gate does for you.

There is no hard billing cap in this design, and the code does not claim one.
The only absolute stop is setting `MELDRIFT_TURN_ENABLED` to `"false"` and
redeploying, which ends new issuance and lets existing credentials expire.

TURN transports are UDP, TCP and TLS. Cloudflare does **not** support TURN-over-TCP
*relaying* (RFC 6062), so a TCP/TLS client relays only over that transport.

## 7. Monitoring usage

`GET /api/usage` (signed in) returns the TURN gate: the decision and its reason,
the measurement mode, the measured monthly GB with its age and source, and the
daily/monthly credential counts. Live-state counters moved to per-object
Durable Object metrics in the dashboard, because summing them would require the
global object this design deliberately avoids.

Cloudflare's dashboard is authoritative for billing. Watch Workers requests,
Durable Objects requests/duration, D1 reads/writes and TURN separately; they are
independent quotas. Free-plan allowances as documented at implementation time:

| Service | Free allowance |
| --- | --- |
| Workers | 100,000 requests/day |
| Durable Objects | 100,000 requests/day, 13,000 GB-s/day |
| Durable Objects SQLite | 5M row reads/day, 100,000 row writes/day, 5 GB |
| D1 | 5M row reads/day, 100,000 row writes/day, 5 GB |
| TURN | 1,000 GB/month egress, shared with SFU; then $0.05/GB |

Set a budget alert in the Cloudflare dashboard before inviting people. Spending
limits for Workers/DO do **not** cover Realtime TURN.

## 8. Updating safely

1. Add a migration file, apply it locally, run the contract suite.
2. `npx wrangler d1 migrations apply meldrift --remote`.
3. `npx wrangler deploy`.
4. `GET /api/capabilities` should report the expected `contract`/`protocol`.
5. Keep the desktop build's `PROTOCOL_VERSION` in step; a mismatch is refused at
   the handshake with a message naming both versions.

Rolling back the Worker is safe when the schema change was additive. Never
destructively alter a table in the same release that stops using it.

## 9. Troubleshooting

| Symptom | Check |
| --- | --- |
| `database_id` error on deploy | Replace the placeholder id with the one `d1 create` printed. |
| `no such table` | `wrangler d1 migrations apply meldrift --remote`. |
| Test connection says "not a Meldrift signaling server" | You are pointing at something else, or at `/api/…` instead of the origin. |
| Test connection says protocol mismatch | Server and desktop build disagree; update one. |
| Signed in, no peers | Everyone must use the same URL and be friends or room mates. |
| "This room is full (3 people…)" | The group cap. Change `MELDRIFT_MAX_ROOM_MEMBERS` deliberately, or start another room. |
| Voice connects but no audio on strict NATs | TURN is off or gated. Check `/api/capabilities` → `turn.reason`. |
| 429 on sign-in | `MELDRIFT_AUTH_BURST`; clients behind one address share the budget. |

## What has been verified

Against a real deployment on a `workers.dev` address (Worker version
`0.7.1-alpha.1`, D1 `meldrift`, Durable Object migration `v1` for both classes):

- the full shared contract suite (13 tests) passes against the deployed Worker:
  discovery/CORS, accounts and session revocation, the group cap over HTTP and
  WS, chat ordering and paging, friends and DM gating, presence, voice
  signaling authorization, stream and control signaling, and refusal of
  media/input events;
- 23 targeted live checks pass: health and capabilities (`contract`/`protocol`
  `1`, `provider: cloudflare`), registration, login and per-session revocation,
  room creation, joining to the three-person cap, `room_full` on the fourth joiner,
  authenticated WebSocket, chat ack/delivery/persistence, non-member and
  non-host authorization refusals, reconnect with history intact, and
  STUN-only ICE (`turn.enabled: false`, no `turn:` URL or credential);
- the auth burst guard is live: twelve registrations from one address succeed
  and the next is `429`;
- **`MELDRIFT_PASSWORD_ITERATIONS` must stay at 100,000.** The Workers runtime
  rejects higher counts (`Pbkdf2 failed: iteration counts above 100000 are not
  supported`), which fails every registration with a 500 — this only appears on
  a real deployment, not under `wrangler dev`.

Locally, under `wrangler dev` (workerd) with D1 and the per-room Durable
Objects:

- the full shared contract suite (13 tests) passes against this adapter:
  discovery/CORS, accounts and session revocation, group cap over HTTP and WS,
  chat ordering and paging, friends and DM gating, presence, voice signaling
  authorization, stream and control signaling, and refusal of media/input
  events;
- 57 adapter unit tests pass, including the Durable Object lifecycle suite:
  presence across an instance swap, storage-backed restoration of the voice
  roster, stream and control grant, a stale socket not evicting a newer seat,
  room-chat fan-out, failed object-to-object calls, and room deletion;
- TypeScript compiles with `@cloudflare/workers-types`;
- password hashing/salting/rehashing, iteration and session-lifetime clamps,
  and the TURN measurement/gate paths have unit tests.

## What has not been verified

- No custom domain (the deployment uses its `workers.dev` address), no D1
  read-replication tuning, and no production billing or quota behaviour under
  real load.
- The deployment was verified as a single client against one network; two
  peers on different networks, and WebRTC media itself, remain unverified.
- No real TURN relay traffic; the credential call and the analytics read are
  stubbed in tests. **No GraphQL query has ever been run against a real
  account**, so the exact response shape, sampling behaviour and the
  analytics delay are unconfirmed for this deployment.
- Durable Object lifecycle tests are simulated: hibernation and eviction are
  modelled by discarding the instance and keeping storage/sockets, not by
  waiting for workerd to evict a real object. Real eviction timing, alarm
  behaviour and cross-object latency remain unmeasured.
- Real NAT traversal between two networks remains unverified for every adapter.
