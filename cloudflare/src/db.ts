import {
  ROOM_MAX_MEMBERS,
  type BootstrapView,
  type ConversationView,
  type FriendRequestView,
  type FriendView,
  type MessageScope,
  type MessageSearchHitView,
  type MessageSearchView,
  type MessageView,
  type Presence,
  type PublicUser,
  type RoomMemberView,
  type RoomView,
} from '../../shared/protocol';
import { AUTHORIZED_SEARCH_SCOPE_SQL, SEARCH_SNIPPET_LENGTH, ftsQueryFor } from '../../shared/search';

/* --------------------------------------------------------------------------
   D1 access for the Cloudflare adapter.

   Every function here is a small, explicit query: no ORM, no query builder,
   no N+1 loop over rooms or conversations. Writes that must not half-apply
   (account creation, room creation) use `batch`, which D1 runs as one
   transaction.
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

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  let out = '';
  for (const byte of bytes) out += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
  return out;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
  };
}

/** One authorised pair, ordered, so both directions agree on the key. */
export function orderedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export async function getUserByUsername(db: D1Database, username: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first<UserRow>();
}

export async function getUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
}

export async function createUser(
  db: D1Database,
  user: UserRow,
  session: { tokenHash: string; expiresAt: number },
): Promise<void> {
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(user.id, user.username, user.display_name, user.avatar_color, user.password_hash, user.created_at),
    db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(session.tokenHash, user.id, now, now, session.expiresAt),
  ]);
}

export async function createSession(
  db: D1Database,
  userId: string,
  tokenHash: string,
  expiresAt: number,
): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, userId, now, now, expiresAt)
    .run();
}

export interface SessionUser {
  user: PublicUser;
  lastSeen: number;
}

/** Looks up a bearer token by its digest; expired sessions are ignored. */
export async function sessionUser(
  db: D1Database,
  tokenHash: string,
  now = Date.now(),
): Promise<SessionUser | null> {
  const row = await db
    .prepare(
      `SELECT users.*, sessions.last_seen
       FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
    )
    .bind(tokenHash, now)
    .first<UserRow & { last_seen: number }>();
  if (!row) return null;
  return { user: toPublicUser(row), lastSeen: row.last_seen };
}

/**
 * `last_seen` is diagnostic, so it is written at most every five minutes
 * instead of on every authenticated request. That keeps reads free of a
 * write amplification the Bun service can afford and D1 mostly cannot.
 */
export async function touchSession(
  db: D1Database,
  tokenHash: string,
  lastSeen: number,
  now = Date.now(),
): Promise<void> {
  if (now - lastSeen < 300_000) return;
  await db
    .prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?')
    .bind(now, tokenHash)
    .run();
}

export async function revokeSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

/* ---- Bootstrap ---------------------------------------------------------- */

interface RoomJoinRow extends RoomRow {
  user_id: string;
  role: string;
  joined_at: number;
  display_name: string;
  avatar_color: string;
}

/** One query per collection; rooms and their members share a single scan. */
export async function bootstrapFor(
  db: D1Database,
  userId: string,
): Promise<Omit<BootstrapView, 'protocol' | 'user' | 'servers' | 'groups'>> {
  const roomsQuery = db
    .prepare(
      `SELECT rooms.*, room_members.user_id, room_members.role, room_members.joined_at,
              users.display_name, users.avatar_color
       FROM rooms
       JOIN room_members ON room_members.room_id = rooms.id
       JOIN users ON users.id = room_members.user_id
       WHERE rooms.id IN (SELECT room_id FROM room_members WHERE user_id = ?)
       ORDER BY rooms.last_active_at DESC, room_members.joined_at ASC`,
    )
    .bind(userId)
    .all<RoomJoinRow>();

  const friendsQuery = db
    .prepare(
      `SELECT users.id, users.username, users.display_name, users.avatar_color,
              friend_links.created_at
       FROM friend_links
       JOIN users ON users.id = CASE WHEN friend_links.user_a = ? THEN friend_links.user_b ELSE friend_links.user_a END
       WHERE (friend_links.user_a = ? OR friend_links.user_b = ?)
         AND friend_links.status = 'accepted'
       ORDER BY users.display_name COLLATE NOCASE ASC`,
    )
    .bind(userId, userId, userId)
    .all<{ id: string; username: string; display_name: string; avatar_color: string; created_at: number }>();

  const requestsQuery = db
    .prepare(
      `SELECT users.id, users.username, users.display_name, users.avatar_color,
              friend_links.created_at
       FROM friend_links
       JOIN users ON users.id = friend_links.requested_by
       WHERE (friend_links.user_a = ? OR friend_links.user_b = ?)
         AND friend_links.status = 'pending'
         AND friend_links.requested_by != ?
       ORDER BY friend_links.created_at ASC`,
    )
    .bind(userId, userId, userId)
    .all<{ id: string; username: string; display_name: string; avatar_color: string; created_at: number }>();

  const conversationsQuery = db
    .prepare(
      `SELECT dm_conversations.id, dm_conversations.member_a, dm_conversations.member_b,
              (SELECT MAX(created_at) FROM messages
                WHERE messages.scope_type = 'dm' AND messages.scope_id = dm_conversations.id) AS last_message_at
       FROM dm_conversations
       WHERE dm_conversations.member_a = ? OR dm_conversations.member_b = ?`,
    )
    .bind(userId, userId)
    .all<{ id: string; member_a: string; member_b: string; last_message_at: number | null }>();

  const [roomsResult, friendsResult, requestsResult, conversationsResult] = await Promise.all([
    roomsQuery,
    friendsQuery,
    requestsQuery,
    conversationsQuery,
  ]);

  const rooms = new Map<string, RoomView>();
  for (const row of roomsResult.results ?? []) {
    let room = rooms.get(row.id);
    if (!room) {
      room = {
        id: row.id,
        name: row.name,
        kind: row.kind === 'voice' ? 'voice' : 'game',
        gameTitle: row.game_title,
        inviteCode: row.invite_code,
        ownerId: row.owner_id,
        createdAt: row.created_at,
        lastActiveAt: row.last_active_at,
        members: [],
      };
      rooms.set(row.id, room);
    }
    room.members.push({
      userId: row.user_id,
      displayName: row.display_name,
      avatarColor: row.avatar_color,
      role: row.role === 'host' ? 'host' : 'member',
      // Presence is patched by the caller from live sockets.
      presence: 'offline' as Presence,
      joinedAt: row.joined_at,
    });
  }

  const friends: FriendView[] = (friendsResult.results ?? []).map((row) => ({
    userId: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    presence: 'offline',
    since: row.created_at,
  }));

  const requests: FriendRequestView[] = (requestsResult.results ?? []).map((row) => ({
    userId: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    createdAt: row.created_at,
  }));

  const peerIds = (conversationsResult.results ?? []).map((row) =>
    row.member_a === userId ? row.member_b : row.member_a,
  );
  const peers = new Map<string, UserRow>();
  if (peerIds.length > 0) {
    const placeholders = peerIds.map(() => '?').join(',');
    const result = await db
      .prepare(`SELECT * FROM users WHERE id IN (${placeholders})`)
      .bind(...peerIds)
      .all<UserRow>();
    for (const row of result.results ?? []) peers.set(row.id, row);
  }

  const conversations: ConversationView[] = (conversationsResult.results ?? [])
    .map((row) => {
      const peerId = row.member_a === userId ? row.member_b : row.member_a;
      const peer = peers.get(peerId);
      if (!peer) return null;
      return {
        id: row.id,
        peer: toPublicUser(peer),
        peerPresence: 'offline' as Presence,
        lastMessageAt: row.last_message_at,
      };
    })
    .filter((entry): entry is ConversationView => entry !== null);

  return { rooms: [...rooms.values()], friends, requests, conversations };
}

/* ---- Rooms -------------------------------------------------------------- */

export async function roomById(db: D1Database, id: string): Promise<RoomRow | null> {
  return db.prepare('SELECT * FROM rooms WHERE id = ?').bind(id).first<RoomRow>();
}

export async function roomByInvite(db: D1Database, code: string): Promise<RoomRow | null> {
  return db.prepare('SELECT * FROM rooms WHERE invite_code = ?').bind(code).first<RoomRow>();
}

export async function isRoomMember(db: D1Database, roomId: string, userId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, userId)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function memberCount(db: D1Database, roomId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?')
    .bind(roomId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Every room this user belongs to; used to tell room objects about a closed socket. */
export async function roomsOfUser(db: D1Database, userId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT room_id FROM room_members WHERE user_id = ?')
    .bind(userId)
    .all<{ room_id: string }>();
  return (result.results ?? []).map((row) => row.room_id);
}

export async function roomAudience(db: D1Database, roomId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT user_id FROM room_members WHERE room_id = ?')
    .bind(roomId)
    .all<{ user_id: string }>();
  return (result.results ?? []).map((row) => row.user_id);
}

export async function membersOf(db: D1Database, roomId: string): Promise<RoomMemberView[]> {
  const result = await db
    .prepare(
      `SELECT room_members.user_id, room_members.role, room_members.joined_at,
              users.display_name, users.avatar_color
       FROM room_members JOIN users ON users.id = room_members.user_id
       WHERE room_members.room_id = ?
       ORDER BY room_members.joined_at ASC`,
    )
    .bind(roomId)
    .all<{
      user_id: string;
      role: string;
      joined_at: number;
      display_name: string;
      avatar_color: string;
    }>();
  return (result.results ?? []).map((row) => ({
    userId: row.user_id,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    role: row.role === 'host' ? 'host' : 'member',
    presence: 'offline',
    joinedAt: row.joined_at,
  }));
}

export async function roomView(db: D1Database, row: RoomRow): Promise<RoomView> {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === 'voice' ? 'voice' : 'game',
    gameTitle: row.game_title,
    inviteCode: row.invite_code,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    members: await membersOf(db, row.id),
  };
}

export async function createRoom(
  db: D1Database,
  room: Omit<RoomRow, 'created_at' | 'last_active_at'>,
  ownerId: string,
  now = Date.now(),
): Promise<RoomRow> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO rooms (id, name, kind, game_title, invite_code, owner_id, created_at, last_active_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(room.id, room.name, room.kind, room.game_title, room.invite_code, ownerId, now, now),
    db
      .prepare('INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
      .bind(room.id, ownerId, 'host', now),
  ]);
  return { ...room, owner_id: ownerId, created_at: now, last_active_at: now };
}

/**
 * Capacity is enforced by the insert itself, not by a count read first: a
 * check followed by an insert lets two concurrent joins both see a stale count
 * and overshoot the three-person cap. The conditional `INSERT ... SELECT` is
 * one statement in SQLite, so the count it reads is the count it writes against.
 */
export async function addMember(
  db: D1Database,
  roomId: string,
  userId: string,
  maxMembers = ROOM_MAX_MEMBERS,
): Promise<'joined' | 'member' | 'full'> {
  if (await isRoomMember(db, roomId, userId)) return 'member';

  const result = await db
    .prepare(
      `INSERT INTO room_members (room_id, user_id, role, joined_at)
       SELECT ?, ?, 'member', ?
       WHERE (SELECT COUNT(*) FROM room_members WHERE room_id = ?) < ?
         AND NOT EXISTS (SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?)`,
    )
    .bind(roomId, userId, Date.now(), roomId, maxMembers, roomId, userId)
    .run();

  const changes = Number((result as { meta?: { changes?: number } }).meta?.changes ?? 0);
  if (changes > 0) return 'joined';
  // Lost the race to another join of the same user, or the room filled up.
  return (await isRoomMember(db, roomId, userId)) ? 'member' : 'full';
}

/** One batch, so a room and its messages never disappear half-way. */
export async function deleteRoom(db: D1Database, roomId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM messages WHERE scope_type = 'room' AND scope_id = ?").bind(roomId),
    db.prepare('DELETE FROM rooms WHERE id = ?').bind(roomId),
  ]);
}

/* ---- Messages ----------------------------------------------------------- */

export async function listMessages(
  db: D1Database,
  scopeType: MessageScope,
  scopeId: string,
  limit: number,
): Promise<MessageView[]> {
  const result = await db
    .prepare(
      `SELECT messages.*, users.display_name, users.avatar_color
       FROM messages JOIN users ON users.id = messages.author_id
       WHERE messages.scope_type = ? AND messages.scope_id = ?
       ORDER BY messages.created_at DESC, messages.id DESC
       LIMIT ?`,
    )
    .bind(scopeType, scopeId, limit)
    .all<MessageRow & { display_name: string; avatar_color: string }>();
  return (result.results ?? [])
    .map((row) => ({
      id: row.id,
      scopeType,
      scopeId,
      authorId: row.author_id,
      authorName: row.display_name,
      authorAvatarColor: row.avatar_color,
      body: row.body,
      createdAt: row.created_at,
    }))
    .reverse();
}

interface SearchRow {
  message_id: string;
  scope_type: string;
  scope_id: string;
  author_id: string;
  author_name: string;
  avatar_color: string;
  body: string;
  created_at: number;
  rank: number;
  snippet: string | null;
}

/**
 * Persistent search over the D1 FTS5 index. Membership is enforced in SQL
 * before any row is returned, exactly as on the Bun adapter.
 */
export async function searchMessages(
  db: D1Database,
  userId: string,
  raw: string,
  limit: number,
): Promise<MessageSearchView> {
  const match = ftsQueryFor(raw);
  if (!match) return { engine: 'fts5', hits: [] };

  const result = await db
    .prepare(
      `SELECT messages_fts.message_id, messages_fts.scope_type, messages_fts.scope_id,
              messages_fts.author_id, users.display_name AS author_name,
              users.avatar_color, messages_fts.body, messages_fts.created_at,
              bm25(messages_fts) AS rank,
              snippet(messages_fts, 5, '', '', '…', 18) AS snippet
       FROM messages_fts
       JOIN users ON users.id = messages_fts.author_id
       WHERE messages_fts MATCH ?
         AND ${AUTHORIZED_SEARCH_SCOPE_SQL}
       ORDER BY rank ASC, messages_fts.created_at DESC
       LIMIT ?`,
    )
    .bind(match, userId, userId, userId, userId, userId, limit)
    .all<SearchRow>();

  const hits: MessageSearchHitView[] = (result.results ?? []).map((row) => ({
    message: {
      id: row.message_id,
      scopeType: row.scope_type as MessageScope,
      scopeId: row.scope_id,
      authorId: row.author_id,
      authorName: row.author_name,
      authorAvatarColor: row.avatar_color,
      body: row.body,
      createdAt: row.created_at,
    },
    snippet: row.snippet || row.body.slice(0, SEARCH_SNIPPET_LENGTH),
    rank: row.rank,
  }));
  return { engine: 'fts5', hits };
}

export async function insertMessage(
  db: D1Database,
  message: MessageRow,
  touchRoom: boolean,
): Promise<void> {
  if (touchRoom) {
    await db.batch([
      db
        .prepare(
          `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          message.id,
          message.scope_type,
          message.scope_id,
          message.author_id,
          message.body,
          message.created_at,
        ),
      db
        .prepare('UPDATE rooms SET last_active_at = ? WHERE id = ?')
        .bind(message.created_at, message.scope_id),
    ]);
    return;
  }
  await db
    .prepare(
      `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      message.id,
      message.scope_type,
      message.scope_id,
      message.author_id,
      message.body,
      message.created_at,
    )
    .run();
}

/* ---- Friends and DMs ---------------------------------------------------- */

export async function friendship(
  db: D1Database,
  a: string,
  b: string,
): Promise<{ status: string; requested_by: string } | null> {
  return db
    .prepare('SELECT status, requested_by FROM friend_links WHERE user_a = ? AND user_b = ?')
    .bind(a, b)
    .first<{ status: string; requested_by: string }>();
}

export async function friendViewFor(
  db: D1Database,
  userId: string,
  friendId: string,
): Promise<FriendView | null> {
  const row = await db
    .prepare(
      `SELECT users.id, users.username, users.display_name, users.avatar_color,
              friend_links.created_at
       FROM friend_links JOIN users ON users.id = ?
       WHERE ((friend_links.user_a = ? AND friend_links.user_b = ?)
           OR (friend_links.user_a = ? AND friend_links.user_b = ?))
         AND friend_links.status = 'accepted'`,
    )
    .bind(friendId, userId, friendId, friendId, userId)
    .first<{
      id: string;
      username: string;
      display_name: string;
      avatar_color: string;
      created_at: number;
    }>();
  if (!row) return null;
  return {
    userId: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    presence: 'offline',
    since: row.created_at,
  };
}

export async function requestFriend(
  db: D1Database,
  a: string,
  b: string,
  requestedBy: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO friend_links (user_a, user_b, status, requested_by, created_at)
       VALUES (?, ?, 'pending', ?, ?)`,
    )
    .bind(a, b, requestedBy, Date.now())
    .run();
}

export async function acceptFriendPair(db: D1Database, a: string, b: string): Promise<void> {
  await db
    .prepare("UPDATE friend_links SET status = 'accepted' WHERE user_a = ? AND user_b = ?")
    .bind(a, b)
    .run();
}

export async function removeFriend(db: D1Database, a: string, b: string): Promise<void> {
  await db.prepare('DELETE FROM friend_links WHERE user_a = ? AND user_b = ?').bind(a, b).run();
}

export async function isConversationMember(
  db: D1Database,
  conversationId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT 1 AS ok FROM dm_conversations WHERE id = ? AND (member_a = ? OR member_b = ?)',
    )
    .bind(conversationId, userId, userId)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function conversationAudience(
  db: D1Database,
  conversationId: string,
): Promise<string[]> {
  const row = await db
    .prepare('SELECT member_a, member_b FROM dm_conversations WHERE id = ?')
    .bind(conversationId)
    .first<{ member_a: string; member_b: string }>();
  return row ? [row.member_a, row.member_b] : [];
}

export async function openConversation(
  db: D1Database,
  a: string,
  b: string,
): Promise<string> {
  const existing = await db
    .prepare('SELECT id FROM dm_conversations WHERE member_a = ? AND member_b = ?')
    .bind(a, b)
    .first<{ id: string }>();
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  await db
    .prepare(
      'INSERT INTO dm_conversations (id, member_a, member_b, created_at) VALUES (?, ?, ?, ?)',
    )
    .bind(id, a, b, Date.now())
    .run()
    .catch(() => undefined);
  const created = await db
    .prepare('SELECT id FROM dm_conversations WHERE member_a = ? AND member_b = ?')
    .bind(a, b)
    .first<{ id: string }>();
  if (!created) throw new Error('conversation could not be created');
  return created.id;
}

/** Friends plus everyone sharing a room: the only people a client may see. */
export async function presenceAudience(db: D1Database, userId: string): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT DISTINCT id FROM (
         SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END AS id
           FROM friend_links WHERE (user_a = ?1 OR user_b = ?1) AND status = 'accepted'
         UNION
         SELECT other.user_id AS id
           FROM group_members mine
           JOIN group_members other ON other.group_id = mine.group_id
           WHERE mine.user_id = ?1
         UNION
         SELECT other.user_id AS id
           FROM room_members mine
           JOIN room_members other ON other.room_id = mine.room_id
           WHERE mine.user_id = ?1
         UNION
         SELECT other.user_id AS id
           FROM server_members mine
           JOIN server_members other ON other.server_id = mine.server_id
           WHERE mine.user_id = ?1
       )`,
    )
    .bind(userId)
    .all<{ id: string }>();
  const ids = new Set((result.results ?? []).map((row) => row.id));
  ids.add(userId);
  return [...ids];
}

/* ---- Abuse limits and TURN accounting ---------------------------------- */

/**
 * Fixed-window counter in D1. One write per auth attempt is affordable on the
 * free plan and works across Worker isolates, which an in-memory map cannot.
 */
export async function rateLimited(
  db: D1Database,
  key: string,
  burst: number,
  windowMs: number,
  now = Date.now(),
): Promise<boolean> {
  const resetAt = now + windowMs;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
       RETURNING count`,
    )
    .bind(key, resetAt, now, now)
    .first<{ count: number }>();
  if (Math.random() < 0.01) {
    await db.prepare('DELETE FROM rate_limits WHERE reset_at < ?').bind(now).run().catch(() => undefined);
  }
  return (row?.count ?? 1) > burst;
}

export function dayKey(now = Date.now()): string {
  return `d:${new Date(now).toISOString().slice(0, 10)}`;
}

export function monthKey(now = Date.now()): string {
  return `m:${new Date(now).toISOString().slice(0, 7)}`;
}

export interface TurnUsage {
  dailyCredentials: number;
  monthlyCredentials: number;
  /** Last value recorded for the month; zero when nothing was ever measured. */
  monthlyGbUsed: number;
  /**
   * When the month's bandwidth was last *measured*, or null if it never was.
   * Deliberately not `updated_at`: minting a credential also writes that
   * column, and letting issuance refresh the reading's age would make an
   * understated total look current.
   */
  monthlyGbUpdatedAt: number | null;
  /** Who wrote it: an operator or a GraphQL analytics read. */
  monthlyGbSource: 'manual' | 'analytics' | null;
}

export async function readTurnUsage(db: D1Database, now = Date.now()): Promise<TurnUsage> {
  const result = await db
    .prepare(
      `SELECT period, credentials, gb_used, updated_at, measured_at, source
       FROM turn_usage WHERE period IN (?, ?)`,
    )
    .bind(dayKey(now), monthKey(now))
    .all<{
      period: string;
      credentials: number;
      gb_used: number;
      updated_at: number;
      measured_at: number;
      source: string | null;
    }>();
  let dailyCredentials = 0;
  let monthlyCredentials = 0;
  let monthlyGbUsed = 0;
  let monthlyGbUpdatedAt: number | null = null;
  let monthlyGbSource: 'manual' | 'analytics' | null = null;
  for (const row of result.results ?? []) {
    if (row.period.startsWith('d:')) {
      dailyCredentials = row.credentials;
      continue;
    }
    monthlyCredentials = row.credentials;
    monthlyGbUsed = row.gb_used;
    // A measured zero is still a measurement: report its time so the gate can
    // trust "no relay traffic yet" instead of re-querying on every request.
    if (row.measured_at > 0) {
      monthlyGbUpdatedAt = row.measured_at;
      monthlyGbSource = row.source === 'analytics' ? 'analytics' : 'manual';
    }
  }
  return {
    dailyCredentials,
    monthlyCredentials,
    monthlyGbUsed,
    monthlyGbUpdatedAt,
    monthlyGbSource,
  };
}

/**
 * Writes a bandwidth measurement for the month. Analytics values are real
 * bytes-to-GB conversions; the month's stored value never goes backwards, so a
 * late or partial read cannot hand budget back to the gate.
 */
export async function recordTurnMeasurement(
  db: D1Database,
  gbUsed: number,
  source: 'manual' | 'analytics',
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO turn_usage (period, credentials, credential_seconds, gb_used, updated_at, source, measured_at)
       VALUES (?, 0, 0, ?, ?, ?, ?)
       ON CONFLICT(period) DO UPDATE SET
         gb_used = MAX(turn_usage.gb_used, excluded.gb_used),
         updated_at = excluded.updated_at,
         source = excluded.source,
         measured_at = excluded.measured_at`,
    )
    .bind(monthKey(now), Math.max(0, gbUsed), now, source, now)
    .run();
}

export async function recordTurnIssue(
  db: D1Database,
  ttlSeconds: number,
  now = Date.now(),
): Promise<void> {
  const statement = db
    .prepare(
      `INSERT INTO turn_usage (period, credentials, credential_seconds, gb_used, updated_at)
       VALUES (?, 1, ?, 0, ?)
       ON CONFLICT(period) DO UPDATE SET
         credentials = credentials + 1,
         credential_seconds = credential_seconds + excluded.credential_seconds,
         updated_at = excluded.updated_at`,
    );
  await db.batch([
    statement.bind(dayKey(now), ttlSeconds, now),
    statement.bind(monthKey(now), ttlSeconds, now),
  ]);
}
