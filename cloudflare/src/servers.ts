import {
  type ChannelView,
  type ServerMemberView,
  type ServerRole,
  type ServerView,
} from '../../shared/protocol';
import type { UserRow } from './db';

/* --------------------------------------------------------------------------
   D1 persistence for M5d Servers and Channels.

   Servers are account-backed and independent of Rooms. Every read here is
   scoped by membership in SQL; route handlers never trust a client-supplied
   owner or member id. Writes that must not half-apply use D1 batches.
   -------------------------------------------------------------------------- */

export interface ServerRow {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  created_at: number;
  updated_at: number;
}

export interface ChannelRow {
  id: string;
  server_id: string;
  name: string;
  kind: string;
  position: number;
  created_at: number;
}

export function channelName(input: unknown, kind: 'text' | 'voice'): string {
  const raw = String(input ?? '').trim().replace(/^#/, '').slice(0, 32);
  const normalized = kind === 'text' ? raw.toLowerCase().replace(/\s+/g, '-') : raw;
  return /^[a-z0-9][a-z0-9 _-]*$/i.test(normalized) ? normalized : '';
}

export async function serverById(db: D1Database, id: string): Promise<ServerRow | null> {
  return db.prepare('SELECT * FROM servers WHERE id = ?').bind(id).first<ServerRow>();
}

export async function serverByInvite(db: D1Database, code: string): Promise<ServerRow | null> {
  return db.prepare('SELECT * FROM servers WHERE invite_code = ?').bind(code).first<ServerRow>();
}

export async function isServerMember(
  db: D1Database,
  serverId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM server_members WHERE server_id = ? AND user_id = ?')
    .bind(serverId, userId)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function isServerOwner(
  db: D1Database,
  serverId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT role FROM server_members WHERE server_id = ? AND user_id = ? AND role = 'owner'")
    .bind(serverId, userId)
    .first<{ role: string }>();
  return row?.role === 'owner';
}

export async function channelById(db: D1Database, channelId: string): Promise<ChannelRow | null> {
  return db.prepare('SELECT * FROM channels WHERE id = ?').bind(channelId).first<ChannelRow>();
}

/** True only when the channel belongs to a server this user is in. */
export async function isChannelMember(
  db: D1Database,
  channelId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM channels
       JOIN server_members ON server_members.server_id = channels.server_id
       WHERE channels.id = ? AND server_members.user_id = ?`,
    )
    .bind(channelId, userId)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function voiceChannelFor(db: D1Database, channelId: string): Promise<ChannelRow | null> {
  return db
    .prepare("SELECT * FROM channels WHERE id = ? AND kind = 'voice'")
    .bind(channelId)
    .first<ChannelRow>();
}

export async function serverAudience(db: D1Database, serverId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT user_id FROM server_members WHERE server_id = ?')
    .bind(serverId)
    .all<{ user_id: string }>();
  return (result.results ?? []).map((row) => row.user_id);
}

export async function serverMembers(
  db: D1Database,
  serverId: string,
): Promise<ServerMemberView[]> {
  const result = await db
    .prepare(
      `SELECT server_members.user_id, server_members.role, server_members.joined_at,
              users.username, users.display_name, users.avatar_color
       FROM server_members JOIN users ON users.id = server_members.user_id
       WHERE server_members.server_id = ?
       ORDER BY CASE server_members.role WHEN 'owner' THEN 0 ELSE 1 END,
                server_members.joined_at ASC`,
    )
    .bind(serverId)
    .all<{
      user_id: string;
      role: string;
      joined_at: number;
      username: string;
      display_name: string;
      avatar_color: string;
    }>();
  return (result.results ?? []).map((row) => ({
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    role: row.role === 'owner' ? 'owner' : ('member' as ServerRole),
    presence: 'offline',
    joinedAt: row.joined_at,
  }));
}

export async function serverChannels(
  db: D1Database,
  serverId: string,
  userId: string,
): Promise<ChannelView[]> {
  const result = await db
    .prepare(
      `SELECT channels.*,
              (SELECT MAX(created_at) FROM messages
                WHERE messages.scope_type = 'channel' AND messages.scope_id = channels.id) AS last_message_at,
              (SELECT COUNT(*) FROM messages
                WHERE messages.scope_type = 'channel' AND messages.scope_id = channels.id
                  AND messages.created_at > COALESCE(channel_reads.last_read_at, 0)) AS unread_count
       FROM channels
       LEFT JOIN channel_reads
         ON channel_reads.channel_id = channels.id AND channel_reads.user_id = ?
       WHERE channels.server_id = ?
       ORDER BY CASE channels.kind WHEN 'text' THEN 0 ELSE 1 END, channels.position, channels.created_at`,
    )
    .bind(userId, serverId)
    .all<ChannelRow & { last_message_at: number | null; unread_count: number }>();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    serverId: row.server_id,
    name: row.name,
    kind: row.kind === 'voice' ? 'voice' : 'text',
    position: row.position,
    createdAt: row.created_at,
    unreadCount: row.unread_count,
    lastMessageAt: row.last_message_at,
  }));
}

export async function serverView(
  db: D1Database,
  row: ServerRow,
  userId: string,
): Promise<ServerView> {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    inviteCode: row.invite_code,
    createdAt: row.created_at,
    members: await serverMembers(db, row.id),
    channels: await serverChannels(db, row.id, userId),
  };
}

export async function serversFor(db: D1Database, userId: string): Promise<ServerView[]> {
  const result = await db
    .prepare(
      `SELECT servers.* FROM servers
       JOIN server_members ON server_members.server_id = servers.id
       WHERE server_members.user_id = ?
       ORDER BY servers.updated_at DESC, servers.created_at ASC`,
    )
    .bind(userId)
    .all<ServerRow>();
  return Promise.all((result.results ?? []).map((row) => serverView(db, row, userId)));
}

export interface CreateServerInput {
  id: string;
  name: string;
  inviteCode: string;
  textChannelId: string;
  voiceChannelId: string;
  ownerId: string;
  now: number;
}

export async function createServer(db: D1Database, input: CreateServerInput): Promise<ServerRow> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO servers (id, name, owner_id, invite_code, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(input.id, input.name, input.ownerId, input.inviteCode, input.now, input.now),
    db
      .prepare('INSERT INTO server_members (server_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
      .bind(input.id, input.ownerId, 'owner', input.now),
    db
      .prepare(
        `INSERT INTO channels (id, server_id, name, kind, position, created_at)
         VALUES (?, ?, 'general', 'text', 0, ?)`,
      )
      .bind(input.textChannelId, input.id, input.now),
    db
      .prepare(
        `INSERT INTO channels (id, server_id, name, kind, position, created_at)
         VALUES (?, ?, 'Lounge', 'voice', 0, ?)`,
      )
      .bind(input.voiceChannelId, input.id, input.now),
  ]);
  return {
    id: input.id,
    name: input.name,
    owner_id: input.ownerId,
    invite_code: input.inviteCode,
    created_at: input.now,
    updated_at: input.now,
  };
}

export async function addServerMember(
  db: D1Database,
  serverId: string,
  userId: string,
): Promise<'joined' | 'member'> {
  if (await isServerMember(db, serverId, userId)) return 'member';
  await db
    .prepare('INSERT INTO server_members (server_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
    .bind(serverId, userId, 'member', Date.now())
    .run();
  await db.prepare('UPDATE servers SET updated_at = ? WHERE id = ?').bind(Date.now(), serverId).run();
  return 'joined';
}

export async function leaveServer(db: D1Database, serverId: string, userId: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `DELETE FROM channel_reads
         WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE server_id = ?)`,
      )
      .bind(userId, serverId),
    db
      .prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?')
      .bind(serverId, userId),
  ]);
  await db.prepare('UPDATE servers SET updated_at = ? WHERE id = ?').bind(Date.now(), serverId).run();
}

/** One batch, messages first because they have no foreign key to channels. */
export async function deleteServer(db: D1Database, serverId: string): Promise<void> {
  await db.batch([
    db
      .prepare(
        `DELETE FROM messages WHERE scope_type = 'channel'
         AND scope_id IN (SELECT id FROM channels WHERE server_id = ?)`,
      )
      .bind(serverId),
    db.prepare('DELETE FROM servers WHERE id = ?').bind(serverId),
  ]);
}

export async function createChannel(
  db: D1Database,
  row: ChannelRow,
): Promise<void> {
  await db.batch([
    db
      .prepare(
        'INSERT INTO channels (id, server_id, name, kind, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(row.id, row.server_id, row.name, row.kind, row.position, row.created_at),
    db.prepare('UPDATE servers SET updated_at = ? WHERE id = ?').bind(row.created_at, row.server_id),
  ]);
}

export async function nextChannelPosition(db: D1Database, serverId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COALESCE(MAX(position), -1) AS n FROM channels WHERE server_id = ?')
    .bind(serverId)
    .first<{ n: number }>();
  return (row?.n ?? -1) + 1;
}

export async function channelNameTaken(
  db: D1Database,
  serverId: string,
  name: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM channels WHERE server_id = ? AND name = ? COLLATE NOCASE')
    .bind(serverId, name)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function textChannelCount(db: D1Database, serverId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM channels WHERE server_id = ? AND kind = 'text'")
    .bind(serverId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function deleteChannel(
  db: D1Database,
  serverId: string,
  channelId: string,
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM messages WHERE scope_type = 'channel' AND scope_id = ?").bind(channelId),
    db.prepare('DELETE FROM channels WHERE id = ? AND server_id = ?').bind(channelId, serverId),
    db.prepare('UPDATE servers SET updated_at = ? WHERE id = ?').bind(Date.now(), serverId),
  ]);
}

export async function markChannelRead(
  db: D1Database,
  channelId: string,
  userId: string,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO channel_reads (user_id, channel_id, last_read_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
    )
    .bind(userId, channelId, now)
    .run();
}

export async function serverVoiceChannels(db: D1Database, serverId: string): Promise<string[]> {
  const result = await db
    .prepare("SELECT id FROM channels WHERE server_id = ? AND kind = 'voice'")
    .bind(serverId)
    .all<{ id: string }>();
  return (result.results ?? []).map((row) => row.id);
}

export async function serverVoiceChannelsOfUser(
  db: D1Database,
  userId: string,
): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT channels.id FROM channels
       JOIN server_members ON server_members.server_id = channels.server_id
       WHERE server_members.user_id = ? AND channels.kind = 'voice'`,
    )
    .bind(userId)
    .all<{ id: string }>();
  return (result.results ?? []).map((row) => row.id);
}

/** The account that owns a server, used to reject a stale owner action. */
export async function ownerOfChannel(db: D1Database, channelId: string): Promise<UserRow | null> {
  const row = await db
    .prepare(
      `SELECT users.* FROM channels
       JOIN servers ON servers.id = channels.server_id
       JOIN users ON users.id = servers.owner_id
       WHERE channels.id = ?`,
    )
    .bind(channelId)
    .first<UserRow>();
  return row ?? null;
}
