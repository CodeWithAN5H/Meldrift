import { PROTOCOL_VERSION } from './protocol';

/* --------------------------------------------------------------------------
   Meldrift server contract (provider independent)

   This file is the agreement between the desktop client and *any* Meldrift
   backend. It contains no provider code and no server imports: the Bun
   service in `server/` and the Cloudflare Worker/Durable Object adapter in
   `cloudflare/` both implement it, and the client only ever speaks it.

   Two version numbers exist on purpose:

   - CONTRACT_VERSION (here) covers the shape of `/api/capabilities`, the
     error envelope and the deployment expectations. A provider adapter may
     add capabilities without changing the wire protocol.
   - PROTOCOL_VERSION (shared/protocol.ts) covers HTTP routes and WebSocket
     events. Clients and servers exchange it on every handshake and refuse to
     talk when the major version differs.

   Operations required of every adapter
   -----------------------------------
   HTTP
     GET  /api/health          200, no auth. `name: "meldrift-signaling"`.
     GET  /api/capabilities    200, no auth. ServerCapabilitiesView.
     POST /api/auth/register   201 AuthResponse | 400/409.
     POST /api/auth/login      200 AuthResponse | 401/429.
     POST /api/auth/logout     200 {ok} | 401. Revokes exactly that token.
     GET  /api/bootstrap       200 BootstrapView | 401.
     GET  /api/voice/ice       200 VoiceConfigView | 401. TURN creds are
                               short-lived and never public.
     POST /api/rooms           201 RoomView | 400.
     POST /api/rooms/join      200 RoomView | 404/409 when full.
     DELETE /api/rooms/:id     200 {ok} | 403/404. Owner only.
     GET  /api/messages        200 MessageView[] | 403. `scopeType`,
                               `scopeId`, `limit` (1..200), newest last.
     GET  /api/search          200 MessageSearchView | 400. `q` and optional
                               `limit` (1..200). Every hit is filtered against
                               current membership on the server.
     POST /api/friends                201 {pending} | 200 {friend} | 409.
     POST /api/friends/accept         200 {friend} | 404.
     DELETE /api/friends/:id          200 {ok}. Idempotent.
     GET  /api/dm/:peerId             200 {conversationId} | 403.
     POST /api/servers                201 ServerView | 400/401.
     POST /api/servers/join           200 ServerView | 404/401.
     POST /api/servers/:id/leave      200 {ok} | 403/404. Owner cannot leave.
     DELETE /api/servers/:id          200 {ok} | 403/404. Owner only.
     POST /api/servers/:id/channels   201 ChannelView | 403/404/409.
     DELETE /api/servers/:id/channels/:channelId 200 {ok} | 403/404.
     POST /api/channels/:id/read      200 {ok} | 403/404.
     POST /api/groups                 201 GroupView | 400/401.
     POST /api/groups/invite          200 GroupView | 403/404/410.
     POST /api/groups/:id/invites     201 {token,expiresAt} | 403/404. Owner only.
     POST /api/groups/:id/leave       200 {ok} | 403/404. Owner cannot leave.
     DELETE /api/groups/:id           200 {ok} | 403/404. Owner only.

   WebSocket
     GET /ws?token=…           Upgrade. 401 before upgrade when unauthenticated.
                               Every ServerEvent/ClientEvent in protocol.ts is
                               part of the contract. SDP/ICE are relayed
                               opaquely and never interpreted.

   Behaviour every adapter must preserve
     - Authorization is server-side: membership for room reads/writes,
       accepted friendship for DMs, current voice/stream/control role for
       every signal, and the socket that owns a membership for its state.
     - Presence is visible only to friends, people sharing a room, members of
       the        same server and members of the same Group. Server voice channels
       require current server membership and `channels.kind = 'voice'`. Server
       Voice and Group Voice use the Room streaming and control plane under the
       M5c amendment: voice, opt-in camera, screen sharing, desktop audio and
       host-approved remote control all share the channel id. Either way, a host
       must be in that voice channel before sharing a screen.
     - Room membership is capped by `limits.maxRoomMembers` (default 3,
       including the host) and that cap also bounds voice, spectators and
       control participants.
     - Message history is persisted; live delivery only reaches connected
       sockets, and the client re-fetches history when a conversation opens.
     - Servers and channels are account-backed only. Owners manage the server
       and its channels; members may read/send and join voice. Their rows are
       separate from Rooms.
     - Groups are private, invitation-only conversations. Their owner creates
       single-use expiring invitations and may delete the Group; members may
       read/send, join Group Voice, share a screen and use the existing
       consent-based control handoff. Group rows are separate from Rooms and
       Servers, and Group voice/stream/control state is never chat history.
     - Media and remote input never pass through the server.
     - Errors are `{ error: string, code?: ErrorCode }` with the statuses above.

   Adding a provider means implementing this file and nothing in `src/`.
   -------------------------------------------------------------------------- */

/** Bumped when capabilities, the error envelope or required operations change. */
export const CONTRACT_VERSION = 1;

/** A provider adapter identifies itself so diagnostics can be honest. */
export type ProviderId = 'bun' | 'cloudflare';

export type ErrorCode =
  | 'protocol_incompatible'
  | 'auth_required'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'not_found'
  | 'forbidden'
  | 'conflict'
  | 'room_full'
  | 'not_member'
  | 'invalid_input'
  | 'turn_unavailable'
  | 'usage_limited'
  | 'server_error';

export const ERROR_CODES: readonly ErrorCode[] = [
  'protocol_incompatible',
  'auth_required',
  'invalid_credentials',
  'rate_limited',
  'not_found',
  'forbidden',
  'conflict',
  'room_full',
  'not_member',
  'invalid_input',
  'turn_unavailable',
  'usage_limited',
  'server_error',
];

/** Server-side limits. The client must read these instead of assuming. */
export interface ServerLimitsView {
  /** Everyone in a group, host included. */
  maxRoomMembers: number;
  maxVoiceParticipants: number;
  maxStreamViewers: number;
  maxControlQueue: number;
  maxMessageLength: number;
}

/** What an adapter actually implemented. Absent features must be false. */
export interface ServerFeaturesView {
  chat: boolean;
  directMessages: boolean;
  friends: boolean;
  presence: boolean;
  invitations: boolean;
  voice: boolean;
  streaming: boolean;
  remoteControl: boolean;
  servers: boolean;
  groups: boolean;
  /** Persistent server-side full-text message search. */
  search: boolean;
}

export type TurnMode = 'none' | 'static' | 'short-lived';

/**
 * TURN state, so the client and operator can see why a relay was or was not
 * offered. `reason` is for humans and must never contain a secret.
 */
export interface TurnStatusView {
  enabled: boolean;
  mode: TurnMode;
  provider: 'custom' | 'cloudflare' | null;
  /** Lifetime of a credential this server issues; null when static/none. */
  ttlSeconds: number | null;
  reason?: string;
  /**
   * How this deployment knows what TURN has cost so far. `unmeasured` means the
   * credential count is the only guard, so a byte budget is not enforced.
   */
  measurement?: 'unmeasured' | 'manual' | 'analytics';
  /** Bytes-derived usage for the current month, when one was measured. */
  usageGb?: number;
  /** Age of that measurement; null when nothing was ever recorded. */
  usageAgeSeconds?: number | null;
  budgetGb?: number;
  safetyPercent?: number;
}

/** `GET /api/capabilities` — public, unauthenticated, cacheable for a short time. */
export interface ServerCapabilitiesView {
  name: 'meldrift-signaling';
  contract: number;
  protocol: number;
  provider: ProviderId;
  version: string;
  features: ServerFeaturesView;
  limits: ServerLimitsView;
  turn: TurnStatusView;
}

/**
 * Wire protocols are compatible only when their major versions match. A
 * mismatch is reported before sign-in, with the versions, instead of failing
 * later in a confusing way.
 */
export function isProtocolCompatible(
  serverProtocol: number,
  clientProtocol: number = PROTOCOL_VERSION,
): boolean {
  if (!Number.isFinite(serverProtocol) || !Number.isFinite(clientProtocol)) return false;
  return Math.trunc(serverProtocol) === Math.trunc(clientProtocol);
}

export function protocolMismatchMessage(
  serverProtocol: number,
  clientProtocol: number = PROTOCOL_VERSION,
): string {
  return `This server speaks Meldrift protocol v${serverProtocol}, but this build speaks v${clientProtocol}. Update the desktop app or the server so both match.`;
}

/** Health is the readiness probe; capabilities is the contract negotiation. */
export interface ServerHealthView {
  ok: boolean;
  name: 'meldrift-signaling';
  contract: number;
  protocol: number;
  provider: ProviderId;
  version?: string;
  uptimeMs?: number;
}
