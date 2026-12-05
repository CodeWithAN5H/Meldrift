# Provider-independent server architecture

Meldrift's desktop client talks to a **server contract**, not to Bun and not to
Cloudflare. Two adapters implement that contract today:

| Adapter | Where | What it is |
| --- | --- | --- |
| **Bun** | `server/` | The bundled `meldrift-server.exe` sidecar (local mode) and the self-hosted HTTPS service (remote mode). |
| **Cloudflare** | `cloudflare/` | Workers + one realtime Durable Object + D1, plus optional Realtime TURN. |

The contract itself lives in `shared/contract.ts` and the wire types in
`shared/protocol.ts`. Both adapters import those files, and so does the client,
so a mismatch is a compile error rather than a runtime surprise.

## What the contract contains

`shared/contract.ts` lists the required HTTP operations, the WebSocket
requirement, and the behaviour every adapter must preserve (server-side
authorization, presence visibility, the group cap, persisted history, P2P media,
error envelopes). It also defines:

- `CONTRACT_VERSION` — the shape of `/api/capabilities`, the error envelope and
  the required operations.
- `PROTOCOL_VERSION` — the HTTP routes and WebSocket events. Bumped when the
  wire format changes incompatibly.
- `ServerCapabilitiesView` — provider id, features, effective limits, TURN state.
- `ErrorCode` — stable machine-readable codes beside the human message.

### Version negotiation

1. The client asks `GET /api/capabilities` **before** sending a password.
2. If `caps.protocol` and the client's `PROTOCOL_VERSION` have different major
   versions, the client stops with a specific message naming both versions and
   never opens a socket.
3. The WebSocket handshake carries `?protocol=<n>`. An adapter that disagrees
   refuses the upgrade with `400` and `code: "protocol_incompatible"` rather
   than accepting frames it cannot interpret.
4. `GET /api/health` reports `contract`, `protocol`, `provider` and `version`, so
   readiness checks and deployment tooling can tell adapters apart.

Additive changes (a new optional field, a new capability flag) do not need a
version bump. Removing a field, changing an event's meaning, or changing an
authorization rule does.

### Effective limits

The client must read `limits` from capabilities instead of assuming numbers.
Default product limits: **3 people per group including the host**, 3 voice
participants, 2 spectators, 2 queued control requests. Both adapters enforce the
room cap server-side (`MELDRIFT_MAX_ROOM_MEMBERS`), and voice, spectators and
control are bounded by it because all three require membership. A client that
ignores the UI still cannot create a fourth seat.

### Servers and channels (M5d)

Servers are account-backed persistent communities, separate from Rooms. They
are not temporary Rooms and DMs are not channels. Both adapters implement:

| Operation | Authorization |
| --- | --- |
| `POST /api/servers` | signed in; creator becomes owner |
| `POST /api/servers/join` | signed in; valid invite code |
| `POST /api/servers/:id/leave` | member, not owner |
| `DELETE /api/servers/:id` | owner only |
| `POST /api/servers/:id/channels` | owner only |
| `DELETE /api/servers/:id/channels/:channelId` | owner only; one text channel remains |
| `POST /api/channels/:id/read` | current server member |

Bootstrap carries `servers` with members, channels and unread counts. Channel
messages use `messages.scope_type = 'channel'`; reading and writing them
requires current server membership. New realtime events are `server.members`,
`server.deleted`, `channel.created`, and `channel.deleted`. Server voice
channels reuse the voice plane keyed by channel id, but join requires
`channels.kind = 'voice'` and current server membership. Streaming and remote
control remain Room-only.

The detailed schema and migration/rollback rules are in
`design-concepts/stage8/M5D-SERVERS-AMENDMENT.md`.

Presence visibility now includes friends, shared Room members, and members of
the same server.

## Compliance tests

`server/test/contract.test.ts` is written against the contract, not against Bun.
It covers discovery and CORS, accounts and session revocation, the group cap
(over HTTP *and* over the socket), chat ordering and paging, friends and DM
gating, presence fan-out, voice signaling authorization, stream and control
signaling, and the refusal of media/input events.

```bash
cd server && bun test                     # runs it against the in-process Bun service
MELDRIFT_CONTRACT_URL=http://127.0.0.1:8788 \
  bun test server/test/contract.test.ts   # runs the same file against another adapter
```

The second form is how the Cloudflare adapter is verified locally with
`wrangler dev` (see `cloudflare/README.md`).

## Real-time design per adapter

**Bun** keeps live state in one process's memory. Each room has at most a voice
roster, one stream and one control grant; a socket's identity is a counter so a
stale socket can never tear down a newer membership.

**Cloudflare** shards live state across two Durable Object classes:

| Object | Name | Owns |
| --- | --- | --- |
| `SessionHub` | the user id | that user's sockets, presence, DMs, friend notifications |
| `RoomHub` | the room id | voice roster, the single stream, the single control grant |

- The client still has **one** socket. The Worker routes `GET /ws` to the
  signed-in user's `SessionHub`. Room-scoped events (room chat, voice, stream,
  control) are forwarded by the session object to that room's `RoomHub`; the
  room object enforces membership and ownership, writes chat, and fans out to
  the other members' session objects. Nothing client-facing changed.
- Sockets are accepted with the **WebSocket Hibernation API**, so an idle
  connection costs no duration. Identity lives in `serializeAttachment`. Room
  objects hold no sockets and therefore no hibernation state.
- Room state is written through to Durable Object storage on every *state
  change* (join, leave, stream start/stop, grant changes) and reloaded when the
  object wakes. SDP/ICE relay never writes anything.
- Sharding by room is deliberate. A single global object serialises every room's
  signalling and is the shape Cloudflare explicitly warns against for
  fan-in workloads; here a busy room cannot slow another room, and the failure
  domain is one room rather than the deployment.
- The trade-off is one extra object hop per room event: a chat message is one
  request into the sender's session, one into the room, and one per recipient
  session. With the three-person cap that is three requests, and they run in
  parallel for recipients. Local `wrangler dev` shows this as roughly 2–3× the
  latency of the earlier single-object experiment; production object-to-object
  calls stay inside one datacentre.
- When a socket closes, its `SessionHub` tells every room the user belongs to
  which specific socket went away, so a second window stays joined and only the
  closed socket's voice seat, stream host role or control grant is cleaned up.
- Usage counters are checkpointed hourly by an alarm (24 invocations/day per
  awake object).

Nothing about this is exposed to the client beyond latency and the provider id.

## Media stays peer-to-peer

Both adapters only relay **SDP and ICE**. Audio, video and remote input never
enter either backend:

- voice: one `RTCPeerConnection` per participant, Opus, DTLS-SRTP;
- streaming: one video-only connection per viewer;
- control: a dedicated ordered data channel; the server sees only the signaling
  and the grant bookkeeping.

An event that looks like media or input (`media.frame`, `input.frame`, anything
unknown) is answered with `error: "Unknown event"`; it is never stored or
forwarded. The contract suite asserts this for both adapters.

## STUN and TURN

Direct connectivity is always attempted first: every client gets STUN and lets
ICE pick a direct candidate pair. TURN is a fallback for networks where that
fails, and it is optional in both adapters.

| Adapter | TURN source | Credential lifetime |
| --- | --- | --- |
| Bun | Your coturn (`MELDRIFT_TURN_URLS` + `MELDRIFT_TURN_USERNAME`/`CREDENTIAL`) or a shared secret (`MELDRIFT_TURN_SECRET`) | Static, or per-request `expiry:userId` HMAC with `expiresAt` |
| Cloudflare | Realtime TURN via a TURN key held in Worker secrets | Per-request, 60 s – 48 h, `expiresAt` returned |

The client stores the ICE configuration it fetched, and when `expiresAt` is
present it refetches two minutes early. Existing peer connections keep the
configuration they were created with; the next connection uses the fresh one.

Verified Cloudflare facts used by the adapter (checked against the official docs
while implementing):

- Credentials: `POST https://rtc.live.cloudflare.com/v1/turn/keys/{key}/credentials/generate-ice-servers`
  with `Authorization: Bearer <TURN key API token>` and `{ "ttl": seconds }`;
  the response is `{ "iceServers": [...] }`.
- `ttl`: the API takes a lifetime in seconds. This adapter clamps it to
  60–172800 s and defaults to **1800 s (30 min)**, chosen to bound how long an
  already-issued credential can keep relaying after the gate stops issuing.
  Cloudflare's credentials page documents that the TTL should exceed the
  expected call length but does not state a maximum; the 48 h upper clamp is
  this adapter's own guard, not a documented limit.
- Transports: **UDP, TCP and TLS** are supported. TURN-over-TCP *relaying*
  (RFC 6062) is **not** supported, so a TCP/TLS client relays over that transport
  only; it is not a way to relay TCP media.
- Pricing: Realtime SFU and TURN **share one free allowance of 1,000 GB egress
  per month**; after that it is **$0.05/GB**. They are not separate free tiers,
  and Realtime billing is a single line item. Ingress and TURN-to-SFU traffic
  are not charged. The allowance is not a spending cap: there is no published
  stop at 1,000 GB, so overage bills.
- Usage: the GraphQL Analytics API only, dataset
  `callsTurnUsageAdaptiveGroups`, metric `sum { egressBytes }`, token permission
  "Account Analytics". Cloudflare documents that TURN activity appears in
  analytics within about **30 seconds**.
- The dataset is **adaptively sampled**: Cloudflare may answer from a sample and
  extrapolate, and query-time sampling coarsens for wider ranges. Its sums are
  estimates of billed traffic, not invoices. Cloudflare's own guidance for
  billing is one query returning one value per owner, so this adapter asks for a
  single ungrouped monthly aggregate and refuses to trust a page that comes back
  full.
- **Stopping issuance does not revoke.** Credentials already handed out keep
  working until they expire; expiry stops billing and the allocation drops
  shortly afterwards. Cloudflare also exposes
  `POST /v1/turn/keys/{key}/credentials/{username}/revoke`, which this adapter
  does not call — it would need the minted username retained per user. Revoking
  outstanding credentials is therefore an operator action.

### Billing safeguards

A credential count is not a bandwidth measurement, so the adapter separates the
three things it can actually know:

| Mode | What the budget check reads | Verification |
| --- | --- | --- |
| `unmeasured` (default) | last recorded `gb_used`, or 0 | nothing: the daily credential cap is the only guard |
| `manual` | `gb_used` written by the operator | must be newer than `MELDRIFT_TURN_USAGE_MAX_AGE_SECONDS` (default 72 h) |
| `analytics` | month-to-date `egressBytes` from Cloudflare's GraphQL API | must be newer than the max age (default 120 s), otherwise a fresh read is required |

What that means in practice:

- **Measured usage.** `analytics` mode queries
  `callsTurnUsageAdaptiveGroups` for the current UTC month (optionally filtered
  to the TURN key), converts `egressBytes` to GB, and stores the result in
  `turn_usage.gb_used` with `source = 'analytics'`. Only egress is counted,
  matching Cloudflare's billing rule. The stored monthly total never goes
  backwards, so a delayed or partial read cannot hand budget back to the gate.
- **Reading age.** The age of a measurement comes from `turn_usage.measured_at`,
  which only a measurement writes. Credential issuance updates `updated_at`, so
  it cannot make an old reading look fresh.
- **Sampling and truncation.** The reading is an estimate because the dataset is
  adaptively sampled. A response that fills the query's row limit is treated as
  incomplete and the gate fails closed rather than summing a partial page. A
  measured zero is still a measurement, so an idle month does not re-query on
  every request.
- **Month boundary.** "Month" is the UTC calendar month, which is how Cloudflare
  bills; a reading just after the 1st starts from zero.
- **Reporting delay.** Cloudflare states TURN activity appears in analytics
  within ~30 seconds; 120 seconds is the default maximum age so a normal
  dashboard lag does not stop issuance.
- **When usage is unavailable.** In `manual` and `analytics` mode the gate
  **fails closed**: if there is no fresh measurement it refuses to mint relay
  credentials and says why in `turn.reason`. `unmeasured` mode does not pretend
  to enforce a byte budget, and `GET /api/capabilities` reports
  `turn.measurement` so a client (or operator) can see which regime is live.
- **What it does not stop.** Credentials already handed out stay valid until
  they expire, and those allocations keep relaying (and billing) until then.
  The gate stops *new* relay credentials; it cannot terminate an existing call.
  Exposure is therefore bounded by the credential TTL
  (`MELDRIFT_TURN_TTL_SECONDS`, default 30 min), not by the gate — lowering the
  TTL to a few minutes is the way to make a tripped gate bite quickly.
- **No hard cap.** The 1,000 GB free allowance is shared with any SFU usage on
  the account and has no published enforcement point. Setting
  `MELDRIFT_TURN_MONTHLY_GB_LIMIT` below 1,000 (or below the SFU-adjusted
  remainder) is the only way to reserve headroom; nothing here guarantees a
  bill of zero.

Controls, in order of what they can guarantee:

- `MELDRIFT_TURN_ENABLED` defaults to **false**; TURN is never enabled as a side
  effect of deploying. This is the only absolute stop.
- A TURN key id and token are required; missing either means STUN only.
- `MELDRIFT_TURN_DAILY_CREDENTIAL_LIMIT` (default 100) caps issued credentials
  per day. It limits issuance rate, **not** traffic.
- `MELDRIFT_TURN_MONTHLY_GB_LIMIT` (default 1000) and
  `MELDRIFT_TURN_SAFETY_PERCENT` (default 80) stop issuance at the safety
  threshold, using whichever measurement mode is configured.
- `analytics` mode needs `MELDRIFT_CF_ACCOUNT_ID` and
  `MELDRIFT_CF_ANALYTICS_TOKEN` (Account Analytics). Without both it fails
  closed rather than guessing.
- When any gate says stop, clients still receive STUN and keep working with
  direct P2P. There is no paid upgrade path and no silent fallback.
- Turning TURN off and redeploying is the fastest way to stop new relay usage.
  Existing allocations end when their credentials expire.
- `GET /api/usage` (signed in) reports the gate decision, the measurement, its
  age and source, and the credential counts. Cloudflare's dashboard remains
  authoritative for billing.

**Manual action required before TURN can work at all:** create a TURN key, store
it with `wrangler secret put`, decide the monthly budget, and — if you want the
budget enforced — configure `analytics` (or `manual`) measurement. Until then
the adapter reports `measurement: "unmeasured"` and the only hard limit is the
daily credential count.

## Free-tier planning targets

These are the allowances the design is written against; Cloudflare's docs remain
authoritative and can change.

| Service | Free allowance (Workers Free) | How this design stays inside it |
| --- | --- | --- |
| Workers requests | 100,000 / day | One request per HTTP call; static assets are not used. |
| Durable Objects requests | 100,000 / day | Objects sharded by user and room; hibernating sockets; inbound WebSocket messages bill at 20:1, but each room event adds one object hop per recipient. |
| Durable Objects compute | 13,000 GB-s / day | Idle sockets hibernate; handlers do no polling. |
| Durable Objects SQLite rows | 5M reads / 100k writes per day, 5 GB | State written per membership change, not per signal. |
| D1 reads | 5M rows / day | One query per collection; no N+1 loops. |
| D1 writes | 100k rows / day | Chat and membership writes only; `last_seen` at most every 5 minutes. |
| TURN | 1,000 GB/month egress shared with SFU, then $0.05/GB | Off by default; daily credential cap plus a measured monthly gate. |

Quotas are separate. Reaching one makes that operation fail; it does not buy
capacity on another.

## What was not verified

- No deployment to a Cloudflare account happened: the Worker, Durable Object and
  D1 migration were run locally under `wrangler dev` (workerd) and exercised by
  the contract suite. Remote activation, custom domains, D1 replication and
  account-level billing are **unverified**.
- No real TURN relay was used. Credential issuance, the gate and failure
  handling are unit-tested against a stubbed HTTP endpoint; actual connectivity
  through `turn.cloudflare.com` from two networks was not measured.
- Hibernation was not forced; the persistence path is exercised indirectly by
  the storage-backed state and by the contract suite, not by waiting for
  Cloudflare to evict an object.
- NAT traversal in general is not provable by tests. Direct P2P and TURN fallback
  still need two physical machines on different networks.
