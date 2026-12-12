import {
  CONTRACT_VERSION,
  isProtocolCompatible,
  protocolMismatchMessage,
  type ServerCapabilitiesView,
} from '../../shared/contract';
import {
  MAX_MESSAGE_LENGTH,
  MIN_PASSWORD_LENGTH,
  PROTOCOL_VERSION,
  isValidUsername,
  normalizeUsername,
  type BootstrapView,
  type CreateChannelBody,
  type CreateRoomBody,
  type CreateServerBody,
  type LoginBody,
  type GroupView,
  type MessageScope,
  type PublicUser,
  type Presence,
  type RegisterBody,
  type ServerEvent,
} from '../../shared/protocol';
import {
  hashPassword,
  hashToken,
  makeSessionToken,
  needsRehash,
  tokenFromRequest,
  verifyPassword,
} from './auth';
import {
  acceptFriendPair,
  addMember,
  bootstrapFor,
  presenceAudience,
  createRoom,
  createSession,
  createUser,
  deleteRoom,
  friendViewFor,
  friendship,
  getUserById,
  getUserByUsername,
  isConversationMember,
  isRoomMember,
  listMessages,
  makeInviteCode,
  searchMessages,
  openConversation,
  orderedPair,
  rateLimited,
  removeFriend,
  requestFriend,
  revokeSession,
  roomAudience,
  roomById,
  roomByInvite,
  roomView,
  sessionUser,
  toPublicUser,
  touchSession,
  type UserRow,
} from './db';
import { fail, json, readJson, corsHeaders } from './http';
import { SEARCH_QUERY_MAX_LENGTH, searchLimit } from '../../shared/search';
import {
  authBurst,
  limitsFor,
  originAllowed,
  passwordIterations,
  sessionTtlMs,
  type Env,
} from './config';
import { iceFor, turnStatus, turnUsageReport } from './turn';
import {
  addServerMember,
  channelById,
  channelName,
  channelNameTaken,
  createChannel,
  createServer,
  deleteChannel,
  deleteServer,
  isChannelMember,
  isServerMember,
  isServerOwner,
  leaveServer,
  markChannelRead,
  nextChannelPosition,
  serverAudience,
  serverByInvite,
  serverById,
  serverChannels,
  serverMembers,
  serverView,
  serversFor,
  serverVoiceChannels,
  textChannelCount,
  type ChannelRow,
} from './servers';
import {
  createGroup,
  createGroupInvite,
  deleteGroup,
  groupAudience,
  groupById,
  groupMembers,
  groupView,
  groupsFor,
  isGroupMember,
  joinGroup,
  leaveGroup,
} from './groups';

/* --------------------------------------------------------------------------
   Cloudflare Worker: the Meldrift contract over HTTP, plus the routing of
   WebSocket sessions to Durable Objects.

   The Worker owns authentication and persistence (D1). It never holds live
   state. A socket belongs to that user's `SessionHub`; room-scoped events are
   forwarded by the session to the room's `RoomHub`. Both objects are sharded by
   name (user id, room id), so no single object serialises every room.
   -------------------------------------------------------------------------- */

export { SessionHub } from './session';
export { RoomHub } from './room';

const AUTH_WINDOW_MS = 60_000;

function sessionHub(env: Env, userId: string): DurableObjectStub {
  return env.SESSIONS.get(env.SESSIONS.idFromName(userId));
}

function roomHub(env: Env, roomId: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

async function capabilities(env: Env): Promise<ServerCapabilitiesView> {
  const limits = limitsFor(env);
  return {
    name: 'meldrift-signaling',
    contract: CONTRACT_VERSION,
    protocol: PROTOCOL_VERSION,
    provider: 'cloudflare',
    version: env.MELDRIFT_VERSION ?? 'dev',
    features: {
      chat: true,
      directMessages: true,
      friends: true,
      presence: true,
      invitations: true,
      voice: true,
      streaming: true,
      remoteControl: true,
      servers: true,
      groups: true,
      search: true,
    },
    limits: {
      maxRoomMembers: limits.maxRoomMembers,
      maxVoiceParticipants: limits.maxVoiceParticipants,
      maxStreamViewers: limits.maxStreamViewers,
      maxControlQueue: Math.max(0, limits.maxRoomMembers - 1),
      maxMessageLength: MAX_MESSAGE_LENGTH,
    },
    turn: turnStatus(env),
  };
}

/**
 * Presence is per user now, so a snapshot asks each audience member's session
 * object. The audience is the same D1 rule both adapters use (friends plus
 * everyone sharing a room), and the fan-out is bounded by that list.
 */
async function presenceFor(env: Env, userId: string): Promise<Record<string, Presence>> {
  const ids = await presenceAudience(env.DB, userId);
  const map: Record<string, Presence> = {};
  await Promise.all(
    ids.map(async (id) => {
      try {
        const response = await sessionHub(env, id).fetch('https://session/presence', {
          method: 'POST',
          body: '{}',
        });
        if (!response.ok) {
          map[id] = 'offline';
          return;
        }
        const body = (await response.json()) as { presence?: Presence };
        map[id] = body.presence ?? 'offline';
      } catch {
        map[id] = 'offline';
      }
    }),
  );
  return map;
}

function patchPresence<T extends { userId: string; presence: Presence }>(
  entries: T[],
  presence: Record<string, Presence>,
): T[] {
  return entries.map((entry) => ({ ...entry, presence: presence[entry.userId] ?? 'offline' }));
}

async function notify(env: Env, userId: string, event: ServerEvent): Promise<void> {
  await sessionHub(env, userId).fetch('https://session/broadcast', {
    method: 'POST',
    body: JSON.stringify({ event }),
  });
}

async function roomEvent(env: Env, roomId: string, event: ServerEvent, excludeUserId?: string): Promise<void> {
  await roomHub(env, roomId).fetch('https://room/broadcast', {
    method: 'POST',
    body: JSON.stringify({ event, excludeUserId }),
  });
}

function clientKey(request: Request, kind: string): string {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  return `${kind}:${ip}`;
}

async function issueSession(env: Env, userId: string): Promise<string> {
  const token = makeSessionToken();
  await createSession(env.DB, userId, await hashToken(token), Date.now() + sessionTtlMs(env));
  return token;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');

    // Optional browser-origin allowlist (MELDRIFT_ALLOWED_ORIGINS). Unset means
    // "accept any origin", which is the previous behaviour; when set, a request
    // that states an origin must match it, and the WebSocket upgrade is covered
    // by the same rule. Requests with no Origin are always allowed.
    if (!originAllowed(env, origin)) {
      return fail('This origin is not allowed', 403, null, 'forbidden');
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    try {
      if (url.pathname === '/ws') return await upgrade(env, url, origin);
      return await route(request, env, url, origin);
    } catch (error) {
      console.error('[meldrift] request failed', error instanceof Error ? error.message : error);
      return fail('Server error', 500, origin, 'server_error');
    }
  },
} satisfies ExportedHandler<Env>;

async function upgrade(env: Env, url: URL, origin: string | null): Promise<Response> {
  const token = url.searchParams.get('token');
  if (!token) return fail('Sign in required', 401, origin, 'auth_required');
  const session = await sessionUser(env.DB, await hashToken(token));
  if (!session) return fail('Sign in required', 401, origin, 'auth_required');

  const clientProtocol = Number(url.searchParams.get('protocol') ?? PROTOCOL_VERSION);
  if (!isProtocolCompatible(PROTOCOL_VERSION, clientProtocol)) {
    return fail(
      protocolMismatchMessage(PROTOCOL_VERSION, clientProtocol),
      400,
      origin,
      'protocol_incompatible',
    );
  }

  // The session object must receive an upgrade request; the authenticated user
  // travels in a header only this Worker can set.
  return sessionHub(env, session.user.id).fetch(
    new Request('https://session/ws', {
      headers: {
        upgrade: 'websocket',
        'x-meldrift-user': JSON.stringify(session.user),
      },
    }),
  );
}

async function route(request: Request, env: Env, url: URL, origin: string | null): Promise<Response> {
  const method = request.method;
  const path = url.pathname;

  if (method === 'GET' && path === '/api/health') {
    return json(
      {
        ok: true,
        name: 'meldrift-signaling',
        contract: CONTRACT_VERSION,
        protocol: PROTOCOL_VERSION,
        provider: 'cloudflare',
        version: env.MELDRIFT_VERSION ?? 'dev',
      },
      200,
      origin,
    );
  }

  if (method === 'GET' && path === '/api/capabilities') {
    return json(await capabilities(env), 200, origin);
  }

  if (method === 'POST' && path === '/api/auth/register') {
    return register(request, env, origin);
  }
  if (method === 'POST' && path === '/api/auth/login') {
    return login(request, env, origin);
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    const token = tokenFromRequest(request);
    if (!token) return fail('Sign in required', 401, origin, 'auth_required');
    await revokeSession(env.DB, await hashToken(token));
    return json({ ok: true }, 200, origin);
  }

  const token = tokenFromRequest(request);
  if (!token) return fail('Sign in required', 401, origin, 'auth_required');
  const tokenHash = await hashToken(token);
  const session = await sessionUser(env.DB, tokenHash);
  if (!session) return fail('Sign in required', 401, origin, 'auth_required');
  await touchSession(env.DB, tokenHash, session.lastSeen).catch(() => undefined);
  const user = session.user;

  if (method === 'GET' && path === '/api/bootstrap') {
    const snapshot = await bootstrapFor(env.DB, user.id);
    const presence = await presenceFor(env, user.id);
    const servers = (await serversFor(env.DB, user.id)).map((server) => ({
      ...server,
      members: patchPresence(server.members, presence),
    }));
    const groups = (await groupsFor(env.DB, user.id)).map((group) => ({
      ...group,
      members: patchPresence(group.members, presence),
    }));
    const view: BootstrapView = {
      protocol: PROTOCOL_VERSION,
      user,
      rooms: snapshot.rooms.map((room) => ({
        ...room,
        members: patchPresence(room.members, presence),
      })),
      servers,
      friends: patchPresence(snapshot.friends, presence),
      requests: snapshot.requests,
      conversations: snapshot.conversations.map((conversation) => ({
        ...conversation,
        peerPresence: presence[conversation.peer.id] ?? ('offline' as Presence),
      })),
      groups,
    };
    return json(view, 200, origin);
  }

  if (method === 'GET' && path === '/api/voice/ice') {
    const result = await iceFor(env, user.id);
    const limits = limitsFor(env);
    return json(
      {
        iceServers: result.iceServers,
        maxParticipants: limits.maxVoiceParticipants,
        ...(result.expiresAt !== undefined ? { expiresAt: result.expiresAt } : {}),
      },
      200,
      origin,
    );
  }

  if (method === 'GET' && path === '/api/usage') {
    return json(
      {
        provider: 'cloudflare',
        limits: limitsFor(env),
        turn: await turnUsageReport(env),
        note:
          'Live-state counters moved to per-object Durable Object metrics in the Cloudflare dashboard; ' +
          'Cloudflare is authoritative for TURN bytes and billing.',
      },
      200,
      origin,
    );
  }

  if (method === 'POST' && path === '/api/servers') {
    return createServerRoute(request, env, user, origin);
  }
  if (method === 'POST' && path === '/api/servers/join') {
    return joinServerRoute(request, env, user, origin);
  }
  if (method === 'POST' && /^\/api\/servers\/[^/]+\/leave$/.test(path)) {
    return leaveServerRoute(path.split('/')[3] ?? '', env, user, origin);
  }
  if (method === 'DELETE' && /^\/api\/servers\/[^/]+$/.test(path)) {
    return deleteServerRoute(path.slice('/api/servers/'.length), env, user, origin);
  }
  if (method === 'POST' && /^\/api\/servers\/[^/]+\/channels$/.test(path)) {
    return createChannelRoute(request, path.split('/')[3] ?? '', env, user, origin);
  }
  if (method === 'DELETE' && /^\/api\/servers\/[^/]+\/channels\/[^/]+$/.test(path)) {
    const parts = path.split('/');
    return deleteChannelRoute(parts[3] ?? '', parts[5] ?? '', env, user, origin);
  }
  if (method === 'POST' && /^\/api\/channels\/[^/]+\/read$/.test(path)) {
    return markChannelReadRoute(path.split('/')[3] ?? '', env, user, origin);
  }
  if (method === 'POST' && path === '/api/groups') {
    return createGroupRoute(request, env, user, origin);
  }
  if (method === 'POST' && path === '/api/groups/invite') {
    return joinGroupRoute(request, env, user, origin);
  }
  if (method === 'POST' && /^\/api\/groups\/[^/]+\/invites$/.test(path)) {
    return createGroupInviteRoute(path.split('/')[3] ?? '', env, user, origin);
  }
  if (method === 'POST' && /^\/api\/groups\/[^/]+\/leave$/.test(path)) {
    return leaveGroupRoute(path.split('/')[3] ?? '', env, user, origin);
  }
  if (method === 'DELETE' && /^\/api\/groups\/[^/]+$/.test(path)) {
    return deleteGroupRoute(path.slice('/api/groups/'.length), env, user, origin);
  }
  if (method === 'POST' && path === '/api/rooms') {
    return createRoomRoute(request, env, user, origin);
  }
  if (method === 'POST' && path === '/api/rooms/join') {
    return joinRoomRoute(request, env, user, origin);
  }
  if (method === 'DELETE' && path.startsWith('/api/rooms/')) {
    return deleteRoomRoute(path.slice('/api/rooms/'.length), env, user, origin);
  }
  if (method === 'GET' && path === '/api/messages') {
    return messagesRoute(url, env, user, origin);
  }
  if (method === 'GET' && path === '/api/search') {
    return searchRoute(url, env, user, origin);
  }
  if (method === 'POST' && path === '/api/friends') {
    return requestFriendRoute(request, env, user, origin);
  }
  if (method === 'POST' && path === '/api/friends/accept') {
    return acceptFriendRoute(request, env, user, origin);
  }
  if (method === 'DELETE' && path.startsWith('/api/friends/')) {
    return removeFriendRoute(decodeURIComponent(path.split('/').pop() ?? ''), env, user, origin);
  }
  if (method === 'GET' && path.startsWith('/api/dm/')) {
    return openConversationRoute(decodeURIComponent(path.split('/').pop() ?? ''), env, user, origin);
  }

  return fail('Not found', 404, origin, 'not_found');
}

/* ---- auth ---------------------------------------------------------------- */

async function register(request: Request, env: Env, origin: string | null): Promise<Response> {
  if (await rateLimited(env.DB, clientKey(request, 'register'), authBurst(env), AUTH_WINDOW_MS)) {
    return fail('Too many attempts, try again shortly.', 429, origin, 'rate_limited');
  }
  const body = await readJson<RegisterBody>(request);
  if (!body) return fail('Invalid JSON body', 400, origin, 'invalid_input');

  const username = normalizeUsername(String(body.username ?? ''));
  const password = String(body.password ?? '');
  const displayName = String(body.displayName ?? '').trim().slice(0, 32) || username;
  const avatarColor = String(body.avatarColor ?? '#7c4df2').slice(0, 16);

  if (!isValidUsername(username)) {
    return fail('Username must be 3-24 letters, numbers or underscores.', 400, origin, 'invalid_input');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return fail(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400, origin, 'invalid_input');
  }
  if (password.length > 200) {
    return fail('Password is too long.', 400, origin, 'invalid_input');
  }
  if (!displayName) return fail('Display name is required', 400, origin, 'invalid_input');

  if (await getUserByUsername(env.DB, username)) {
    return fail('That username is taken', 409, origin, 'conflict');
  }

  const row: UserRow = {
    id: crypto.randomUUID(),
    username,
    display_name: displayName,
    avatar_color: avatarColor,
    password_hash: await hashPassword(password, passwordIterations(env)),
    created_at: Date.now(),
  };
  const token = makeSessionToken();
  try {
    await createUser(env.DB, row, {
      tokenHash: await hashToken(token),
      expiresAt: Date.now() + sessionTtlMs(env),
    });
  } catch {
    // The unique index is the real guard against a race between two signups.
    return fail('That username is taken', 409, origin, 'conflict');
  }

  return json({ token, user: toPublicUser(row) }, 201, origin);
}

async function login(request: Request, env: Env, origin: string | null): Promise<Response> {
  if (await rateLimited(env.DB, clientKey(request, 'login'), authBurst(env), AUTH_WINDOW_MS)) {
    return fail('Too many attempts, try again shortly.', 429, origin, 'rate_limited');
  }
  const body = await readJson<LoginBody>(request);
  if (!body) return fail('Invalid JSON body', 400, origin, 'invalid_input');

  const username = normalizeUsername(String(body.username ?? ''));
  const password = String(body.password ?? '');
  const row = await getUserByUsername(env.DB, username);

  // A missing user still runs a hash comparison so timing does not leak
  // whether the username exists.
  const iterations = passwordIterations(env);
  const stored = row?.password_hash ?? (await dummyHash(iterations));
  const valid = await verifyPassword(password, stored);
  if (!row || !valid) {
    return fail('Wrong username or password', 401, origin, 'invalid_credentials');
  }

  if (needsRehash(row.password_hash, iterations)) {
    const upgraded = await hashPassword(password, iterations);
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(upgraded, row.id)
      .run()
      .catch(() => undefined);
  }

  const token = await issueSession(env, row.id);
  return json({ token, user: toPublicUser(row) }, 200, origin);
}

let dummy: Promise<string> | null = null;
function dummyHash(iterations: number): Promise<string> {
  if (!dummy) dummy = hashPassword('meldrift-dummy-password', iterations);
  return dummy;
}

/* ---- servers and channels ------------------------------------------------ */

async function serverWithPresence(env: Env, row: Awaited<ReturnType<typeof serverById>>, userId: string) {
  if (!row) return null;
  const view = await serverView(env.DB, row, userId);
  const presence = await presenceFor(env, userId);
  return { ...view, members: patchPresence(view.members, presence) };
}

function decoded(raw: string): string | null {
  try {
    const value = decodeURIComponent(raw);
    return value && value.length <= 64 ? value : null;
  } catch {
    return null;
  }
}

async function createServerRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<CreateServerBody>(request);
  const name = String(body?.name ?? '').trim().slice(0, 60);
  if (!name) return fail('Server needs a name', 400, origin, 'invalid_input');

  let inviteCode = makeInviteCode();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (!(await serverByInvite(env.DB, inviteCode))) break;
    inviteCode = makeInviteCode();
  }
  const now = Date.now();
  const id = crypto.randomUUID();
  await createServer(env.DB, {
    id,
    name,
    inviteCode,
    textChannelId: crypto.randomUUID(),
    voiceChannelId: crypto.randomUUID(),
    ownerId: user.id,
    now,
  });
  const view = await serverWithPresence(env, await serverById(env.DB, id), user.id);
  return json(view, 201, origin);
}

async function joinServerRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ code?: string }>(request);
  const code = String(body?.code ?? '').trim().toUpperCase();
  if (!code) return fail('Enter an invite code', 400, origin, 'invalid_input');
  const row = await serverByInvite(env.DB, code);
  if (!row) return fail('No server matches that code', 404, origin, 'not_found');

  const result = await addServerMember(env.DB, row.id, user.id);
  const view = await serverWithPresence(env, row, user.id);
  if (!view) return fail('Server could not be joined', 500, origin, 'server_error');
  if (result === 'joined') {
    const members = view.members;
    for (const memberId of await serverAudience(env.DB, row.id)) {
      if (memberId === user.id) continue;
      await notify(env, memberId, { t: 'server.members', serverId: row.id, members });
    }
  }
  return json(view, 200, origin);
}

async function leaveServerRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const id = decoded(rawId);
  if (!id) return fail('Unknown server', 400, origin, 'invalid_input');
  const row = await serverById(env.DB, id);
  if (!row) return fail('This server no longer exists', 404, origin, 'not_found');
  if (!(await isServerMember(env.DB, id, user.id))) {
    return fail('You are not a member of this server', 403, origin, 'forbidden');
  }
  if (row.owner_id === user.id) {
    return fail('The owner must delete the server instead of leaving', 403, origin, 'forbidden');
  }
  for (const channelId of await serverVoiceChannels(env.DB, id)) {
    await roomHub(env, channelId)
      .fetch('https://room/member-left', {
        method: 'POST',
        body: JSON.stringify({ userId: user.id }),
      })
      .catch(() => undefined);
  }
  await leaveServer(env.DB, id, user.id);
  const presence = await presenceFor(env, user.id);
  const members = patchPresence(await serverMembers(env.DB, id), presence);
  for (const memberId of await serverAudience(env.DB, id)) {
    await notify(env, memberId, { t: 'server.members', serverId: id, members });
  }
  return json({ ok: true }, 200, origin);
}

async function deleteServerRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const id = decoded(rawId);
  if (!id) return fail('Unknown server', 400, origin, 'invalid_input');
  const row = await serverById(env.DB, id);
  if (!row) return fail('This server has already been deleted', 404, origin, 'not_found');
  if (row.owner_id !== user.id) {
    return fail('Only the server owner can delete it', 403, origin, 'forbidden');
  }
  const members = await serverAudience(env.DB, id);
  const voiceChannels = await serverVoiceChannels(env.DB, id);
  await deleteServer(env.DB, id);
  for (const channelId of voiceChannels) {
    await roomHub(env, channelId)
      .fetch('https://room/voice-scope-deleted', {
        method: 'POST',
        body: '{}',
      })
      .catch(() => undefined);
  }
  for (const memberId of members) {
    await notify(env, memberId, {
      t: 'server.deleted',
      serverId: id,
      name: row.name,
      actorId: user.id,
    });
  }
  return json({ ok: true }, 200, origin);
}

async function createChannelRoute(
  request: Request,
  rawServerId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const serverId = decoded(rawServerId);
  if (!serverId) return fail('Unknown server', 400, origin, 'invalid_input');
  const server = await serverById(env.DB, serverId);
  if (!server) return fail('This server no longer exists', 404, origin, 'not_found');
  if (!(await isServerOwner(env.DB, serverId, user.id))) {
    return fail('Only the owner can create channels', 403, origin, 'forbidden');
  }
  const body = await readJson<CreateChannelBody>(request);
  const kind = body?.kind === 'voice' ? 'voice' : 'text';
  const name = channelName(body?.name, kind);
  if (!name) {
    return fail('Channel names use letters, numbers, spaces, - or _', 400, origin, 'invalid_input');
  }
  if (await channelNameTaken(env.DB, serverId, name)) {
    return fail('That channel already exists', 409, origin, 'conflict');
  }
  const row: ChannelRow = {
    id: crypto.randomUUID(),
    server_id: serverId,
    name,
    kind,
    position: await nextChannelPosition(env.DB, serverId),
    created_at: Date.now(),
  };
  await createChannel(env.DB, row);
  const channel = (await serverChannels(env.DB, serverId, user.id)).find(
    (entry) => entry.id === row.id,
  );
  if (!channel) return fail('Channel could not be created', 500, origin, 'server_error');
  for (const memberId of await serverAudience(env.DB, serverId)) {
    await notify(env, memberId, { t: 'channel.created', serverId, channel });
  }
  return json(channel, 201, origin);
}

async function deleteChannelRoute(
  rawServerId: string,
  rawChannelId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const serverId = decoded(rawServerId);
  const channelId = decoded(rawChannelId);
  if (!serverId || !channelId) return fail('Unknown channel', 400, origin, 'invalid_input');
  const server = await serverById(env.DB, serverId);
  if (!server) return fail('This server no longer exists', 404, origin, 'not_found');
  if (!(await isServerOwner(env.DB, serverId, user.id))) {
    return fail('Only the owner can delete channels', 403, origin, 'forbidden');
  }
  const channel = await channelById(env.DB, channelId);
  if (!channel || channel.server_id !== serverId) {
    return fail('Unknown channel', 404, origin, 'not_found');
  }
  if (channel.kind === 'text' && (await textChannelCount(env.DB, serverId)) <= 1) {
    return fail('A server needs at least one text channel', 409, origin, 'conflict');
  }
  await deleteChannel(env.DB, serverId, channelId);
  await roomHub(env, channelId)
    .fetch('https://room/voice-scope-deleted', { method: 'POST', body: '{}' })
    .catch(() => undefined);
  for (const memberId of await serverAudience(env.DB, serverId)) {
    await notify(env, memberId, {
      t: 'channel.deleted',
      serverId,
      channelId,
      name: channel.name,
      actorId: user.id,
    });
  }
  return json({ ok: true }, 200, origin);
}

async function markChannelReadRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const channelId = decoded(rawId);
  if (!channelId) return fail('Unknown channel', 400, origin, 'invalid_input');
  if (!(await isChannelMember(env.DB, channelId, user.id))) {
    return fail('No access to this channel', 403, origin, 'forbidden');
  }
  const now = Date.now();
  await markChannelRead(env.DB, channelId, user.id, now);
  return json({ ok: true, lastReadAt: now }, 200, origin);
}

/* ---- private groups ------------------------------------------------------ */

async function groupWithPresence(
  env: Env,
  row: Awaited<ReturnType<typeof groupById>>,
  userId: string,
): Promise<GroupView | null> {
  if (!row) return null;
  const view = await groupView(env.DB, row);
  const presence = await presenceFor(env, userId);
  return { ...view, members: patchPresence(view.members, presence) };
}

async function createGroupRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ name?: string }>(request);
  const name = String(body?.name ?? '').trim().slice(0, 60);
  if (!name) return fail('Group needs a name', 400, origin, 'invalid_input');
  const row = await createGroup(env.DB, {
    id: crypto.randomUUID(),
    name,
    ownerId: user.id,
    now: Date.now(),
  });
  const view = await groupWithPresence(env, row, user.id);
  if (!view) return fail('Group could not be created', 500, origin, 'server_error');
  return json(view, 201, origin);
}

async function joinGroupRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ token?: string }>(request);
  const token = String(body?.token ?? '').trim();
  const limits = limitsFor(env);
  const result = await joinGroup(env.DB, token, user.id, limits.maxVoiceParticipants);
  if (result.status === 'full') {
    return fail(
      `This group is full (${limits.maxVoiceParticipants} people)`,
      409,
      origin,
      'conflict',
    );
  }
  if (!('group' in result)) {
    return fail('That invitation is invalid or has expired', 410, origin, 'not_found');
  }
  const view = await groupWithPresence(env, result.group, user.id);
  if (!view) return fail('Group could not be joined', 500, origin, 'server_error');
  if (result.status === 'joined') {
    for (const memberId of await groupAudience(env.DB, result.group.id)) {
      if (memberId === user.id) continue;
      await notify(env, memberId, {
        t: 'group.members',
        groupId: result.group.id,
        members: view.members,
      });
    }
  }
  return json(view, 200, origin);
}

async function createGroupInviteRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const id = decoded(rawId);
  if (!id) return fail('Unknown group', 400, origin, 'invalid_input');
  const group = await groupById(env.DB, id);
  if (!group) return fail('This group no longer exists', 404, origin, 'not_found');
  if (group.owner_id !== user.id) {
    return fail('Only the owner can invite people', 403, origin, 'forbidden');
  }
  return json(await createGroupInvite(env.DB, id, user.id), 201, origin);
}

async function leaveGroupRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const id = decoded(rawId);
  if (!id) return fail('Unknown group', 400, origin, 'invalid_input');
  const group = await groupById(env.DB, id);
  if (!group) return fail('This group no longer exists', 404, origin, 'not_found');
  if (!(await isGroupMember(env.DB, id, user.id))) {
    return fail('You are not a member of this group', 403, origin, 'forbidden');
  }
  if (group.owner_id === user.id) {
    return fail('The owner must delete the group instead of leaving', 403, origin, 'forbidden');
  }
  await roomHub(env, id)
    .fetch('https://room/member-left', {
      method: 'POST',
      body: JSON.stringify({ userId: user.id, leaveScope: true }),
    })
    .catch(() => undefined);
  await leaveGroup(env.DB, id, user.id);
  const members = patchPresence(await groupMembers(env.DB, id), await presenceFor(env, user.id));
  for (const memberId of await groupAudience(env.DB, id)) {
    await notify(env, memberId, { t: 'group.members', groupId: id, members });
  }
  return json({ ok: true }, 200, origin);
}

async function deleteGroupRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const id = decoded(rawId);
  if (!id) return fail('Unknown group', 400, origin, 'invalid_input');
  const group = await groupById(env.DB, id);
  if (!group) return fail('This group has already been deleted', 404, origin, 'not_found');
  if (group.owner_id !== user.id) {
    return fail('Only the owner can delete the group', 403, origin, 'forbidden');
  }
  const members = await groupAudience(env.DB, id);
  await roomHub(env, id)
    .fetch('https://room/group-deleted', { method: 'POST', body: '{}' })
    .catch(() => undefined);
  await deleteGroup(env.DB, id);
  for (const memberId of members) {
    await notify(env, memberId, {
      t: 'group.deleted',
      groupId: id,
      name: group.name,
      actorId: user.id,
    });
  }
  return json({ ok: true }, 200, origin);
}

/* ---- rooms --------------------------------------------------------------- */

async function createRoomRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<CreateRoomBody>(request);
  if (!body) return fail('Invalid JSON body', 400, origin, 'invalid_input');

  const name = String(body.name ?? '').trim().slice(0, 40);
  if (!name) return fail('Room needs a name', 400, origin, 'invalid_input');
  const kind = body.kind === 'voice' ? 'voice' : 'game';
  const gameTitle = kind === 'game' ? String(body.gameTitle ?? '').trim().slice(0, 60) || null : null;

  let inviteCode = makeInviteCode();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (!(await roomByInvite(env.DB, inviteCode))) break;
    inviteCode = makeInviteCode();
  }

  const row = await createRoom(
    env.DB,
    {
      id: crypto.randomUUID(),
      name,
      kind,
      game_title: gameTitle,
      invite_code: inviteCode,
      owner_id: user.id,
    },
    user.id,
  );

  const presence = await presenceFor(env, user.id);
  const view = await roomView(env.DB, row);
  return json({ ...view, members: patchPresence(view.members, presence) }, 201, origin);
}

async function joinRoomRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ code?: string }>(request);
  const code = String(body?.code ?? '').trim().toUpperCase();
  if (!code) return fail('Enter an invite code', 400, origin, 'invalid_input');

  const room = await roomByInvite(env.DB, code);
  if (!room) return fail('No room matches that code', 404, origin, 'not_found');

  const limits = limitsFor(env);
  const result = await addMember(env.DB, room.id, user.id, limits.maxRoomMembers);
  if (result === 'full') {
    return fail(
      `This room is full (${limits.maxRoomMembers} people, host included)`,
      409,
      origin,
      'room_full',
    );
  }

  const presence = await presenceFor(env, user.id);
  const view = await roomView(env.DB, room);
  const members = patchPresence(view.members, presence);
  if (result === 'joined') {
    await roomEvent(env, room.id, { t: 'room.members', roomId: room.id, members });
  }
  return json({ ...view, members }, 200, origin);
}

async function deleteRoomRoute(
  rawId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  let roomId: string;
  try {
    roomId = decodeURIComponent(rawId);
  } catch {
    return fail('Unknown room', 400, origin, 'invalid_input');
  }
  if (!roomId || roomId.length > 64) return fail('Unknown room', 400, origin, 'invalid_input');

  const room = await roomById(env.DB, roomId);
  if (!room) return fail('This room has already been deleted', 404, origin, 'not_found');
  if (room.owner_id !== user.id) {
    return fail('Only the room host can delete this room', 403, origin, 'forbidden');
  }

  const members = await roomAudience(env.DB, roomId);
  await deleteRoom(env.DB, roomId);
  await roomHub(env, roomId).fetch('https://room/room-deleted', {
    method: 'POST',
    body: JSON.stringify({ roomId, name: room.name, actorId: user.id, members }),
  });
  return json({ ok: true }, 200, origin);
}

/* ---- messages ------------------------------------------------------------ */

async function searchRoute(
  url: URL,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const query = (url.searchParams.get('q') ?? '').trim();
  if (!query) return fail('Enter a search term', 400, origin, 'invalid_input');
  if (query.length > SEARCH_QUERY_MAX_LENGTH) {
    return fail('Search term is too long', 400, origin, 'invalid_input');
  }
  const result = await searchMessages(env.DB, user.id, query, searchLimit(url.searchParams.get('limit')));
  return json(result, 200, origin);
}

async function messagesRoute(
  url: URL,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const scopeType = url.searchParams.get('scopeType') as MessageScope | null;
  const scopeId = url.searchParams.get('scopeId') ?? '';
  // `limit=abc` must not reach SQL as NaN and turn a read into a 500.
  const requested = Math.trunc(Number(url.searchParams.get('limit') ?? 100));
  const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, requested)) : 100;
  if (
    scopeType !== 'room' &&
    scopeType !== 'dm' &&
    scopeType !== 'channel' &&
    scopeType !== 'group'
  ) {
    return fail('Unknown message scope', 400, origin, 'invalid_input');
  }
  if (!scopeId) return fail('Missing scope', 400, origin, 'invalid_input');

  const allowed =
    scopeType === 'room'
      ? await isRoomMember(env.DB, scopeId, user.id)
      : scopeType === 'channel'
        ? await isChannelMember(env.DB, scopeId, user.id)
        : scopeType === 'group'
          ? await isGroupMember(env.DB, scopeId, user.id)
          : await isConversationMember(env.DB, scopeId, user.id);
  if (!allowed) return fail('No access to this conversation', 403, origin, 'forbidden');

  return json(await listMessages(env.DB, scopeType, scopeId, limit), 200, origin);
}

/* ---- friends and DMs ----------------------------------------------------- */

async function requestFriendRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ username?: string }>(request);
  const username = normalizeUsername(String(body?.username ?? ''));
  if (!username) return fail('Enter a username', 400, origin, 'invalid_input');
  if (username === user.username) return fail('That is your own username', 400, origin, 'invalid_input');

  const target = await getUserByUsername(env.DB, username);
  if (!target) return fail('No player with that username', 404, origin, 'not_found');

  const [a, b] = orderedPair(user.id, target.id);
  const existing = await friendship(env.DB, a, b);
  if (existing?.status === 'accepted') {
    return fail('You are already friends', 409, origin, 'conflict');
  }
  if (existing?.status === 'pending') {
    if (existing.requested_by === user.id) {
      return fail('Request already sent', 409, origin, 'conflict');
    }
    await acceptFriendPair(env.DB, a, b);
    const mine = await friendViewFor(env.DB, user.id, target.id);
    const theirs = await friendViewFor(env.DB, target.id, user.id);
    if (mine) await notify(env, user.id, { t: 'friend.update', friend: mine });
    if (theirs) await notify(env, target.id, { t: 'friend.update', friend: theirs });
    return json({ friend: mine }, 200, origin);
  }

  await requestFriend(env.DB, a, b, user.id);
  await notify(env, target.id, {
    t: 'friend.request',
    request: {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      createdAt: Date.now(),
    },
  });
  return json({ pending: true }, 201, origin);
}

async function acceptFriendRoute(
  request: Request,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  const body = await readJson<{ userId?: string }>(request);
  const requesterId = String(body?.userId ?? '');
  if (!requesterId) return fail('Missing user', 400, origin, 'invalid_input');

  const [a, b] = orderedPair(user.id, requesterId);
  const link = await friendship(env.DB, a, b);
  // Only the person who received the request may accept it.
  if (!link || link.status !== 'pending' || link.requested_by === user.id) {
    return fail('No pending request from that player', 404, origin, 'not_found');
  }
  await acceptFriendPair(env.DB, a, b);
  const mine = await friendViewFor(env.DB, user.id, requesterId);
  const theirs = await friendViewFor(env.DB, requesterId, user.id);
  if (mine) await notify(env, user.id, { t: 'friend.update', friend: mine });
  if (theirs) await notify(env, requesterId, { t: 'friend.update', friend: theirs });
  return json({ friend: mine }, 200, origin);
}

async function removeFriendRoute(
  friendId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  if (!friendId) return fail('Missing user', 400, origin, 'invalid_input');
  const [a, b] = orderedPair(user.id, friendId);
  await removeFriend(env.DB, a, b);
  // Both sides drop the friend (or pending request) at once. A failed
  // notification must not turn a completed removal into an error.
  await notify(env, friendId, { t: 'friend.removed', userId: user.id }).catch(() => undefined);
  await notify(env, user.id, { t: 'friend.removed', userId: friendId }).catch(() => undefined);
  return json({ ok: true }, 200, origin);
}

async function openConversationRoute(
  peerId: string,
  env: Env,
  user: PublicUser,
  origin: string | null,
): Promise<Response> {
  if (!peerId) return fail('Missing user', 400, origin, 'invalid_input');
  const peer = await getUserById(env.DB, peerId);
  if (!peer) return fail('No player with that id', 404, origin, 'not_found');
  if (!(await friendViewFor(env.DB, user.id, peerId))) {
    return fail('You are not friends with that player', 403, origin, 'forbidden');
  }
  const [a, b] = orderedPair(user.id, peerId);
  const conversationId = await openConversation(env.DB, a, b);
  return json({ conversationId }, 200, origin);
}
