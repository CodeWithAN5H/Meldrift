import {
  GROUP_INVITE_TTL_MS,
  type GroupInviteView,
  type GroupMemberView,
  type GroupView,
} from '../../shared/protocol';

/* --------------------------------------------------------------------------
   D1 persistence for private Groups (M5c).

   A Group is an invitation-only conversation with no channels and no role
   table. Ownership is `groups.owner_id`. Invitations are stored as SHA-256
   hashes, expire, and are consumed atomically with the membership insert.
   -------------------------------------------------------------------------- */

export interface GroupRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
  updated_at: number;
}

interface GroupMemberJoinRow {
  user_id: string;
  joined_at: number;
  username: string;
  display_name: string;
  avatar_color: string;
}

export function makeGroupToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashGroupToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function groupById(db: D1Database, id: string): Promise<GroupRow | null> {
  return db.prepare('SELECT * FROM groups WHERE id = ?').bind(id).first<GroupRow>();
}

export async function isGroupMember(
  db: D1Database,
  groupId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?')
    .bind(groupId, userId)
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function groupAudience(db: D1Database, groupId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT user_id FROM group_members WHERE group_id = ?')
    .bind(groupId)
    .all<{ user_id: string }>();
  return (result.results ?? []).map((row) => row.user_id);
}

export async function groupsOfUser(db: D1Database, userId: string): Promise<string[]> {
  const result = await db
    .prepare('SELECT group_id FROM group_members WHERE user_id = ?')
    .bind(userId)
    .all<{ group_id: string }>();
  return (result.results ?? []).map((row) => row.group_id);
}

export async function groupMembers(
  db: D1Database,
  groupId: string,
): Promise<GroupMemberView[]> {
  const result = await db
    .prepare(
      `SELECT group_members.user_id, group_members.joined_at,
              users.username, users.display_name, users.avatar_color
       FROM group_members JOIN users ON users.id = group_members.user_id
       WHERE group_members.group_id = ?
       ORDER BY group_members.joined_at ASC`,
    )
    .bind(groupId)
    .all<GroupMemberJoinRow>();
  return (result.results ?? []).map((row) => ({
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    presence: 'offline',
    joinedAt: row.joined_at,
  }));
}

export async function groupView(db: D1Database, row: GroupRow): Promise<GroupView> {
  const last = await db
    .prepare(
      `SELECT MAX(created_at) AS at FROM messages
       WHERE scope_type = 'group' AND scope_id = ?`,
    )
    .bind(row.id)
    .first<{ at: number | null }>();
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    lastMessageAt: last?.at ?? null,
    members: await groupMembers(db, row.id),
  };
}

export async function groupsFor(db: D1Database, userId: string): Promise<GroupView[]> {
  const result = await db
    .prepare(
      `SELECT groups.* FROM groups
       JOIN group_members ON group_members.group_id = groups.id
       WHERE group_members.user_id = ?
       ORDER BY groups.updated_at DESC, groups.created_at ASC`,
    )
    .bind(userId)
    .all<GroupRow>();
  return Promise.all((result.results ?? []).map((row) => groupView(db, row)));
}

export async function createGroup(
  db: D1Database,
  input: { id: string; name: string; ownerId: string; now: number },
): Promise<GroupRow> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO groups (id, name, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(input.id, input.name, input.ownerId, input.now, input.now),
    db
      .prepare('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)')
      .bind(input.id, input.ownerId, input.now),
  ]);
  return {
    id: input.id,
    name: input.name,
    owner_id: input.ownerId,
    created_at: input.now,
    updated_at: input.now,
  };
}

export type GroupJoinResult =
  | { status: 'joined' | 'already'; group: GroupRow }
  | { status: 'invalid' | 'used' | 'full' };

/**
 * Resolve an invitation without revealing the Group. The consume-and-insert
 * batch is atomic; a concurrent redemption of the same token loses the update
 * and is reported as used.
 */
export async function joinGroup(
  db: D1Database,
  token: string,
  userId: string,
  maxMembers: number,
): Promise<GroupJoinResult> {
  if (token.length < 20 || token.length > 128) return { status: 'invalid' };
  const hash = await hashGroupToken(token);
  const invite = await db
    .prepare('SELECT * FROM group_invites WHERE token_hash = ?')
    .bind(hash)
    .first<{ group_id: string; expires_at: number; used_at: number | null }>();
  const now = Date.now();
  if (!invite || invite.used_at !== null || invite.expires_at <= now) {
    return { status: 'invalid' };
  }
  const group = await groupById(db, invite.group_id);
  if (!group) return { status: 'invalid' };
  if (await isGroupMember(db, group.id, userId)) {
    return { status: 'already', group };
  }

  const count = await db
    .prepare('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?')
    .bind(group.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= maxMembers) return { status: 'full' };

  const statements = [
    db
      .prepare(
        `UPDATE group_invites SET used_by = ?, used_at = ?
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .bind(userId, now, hash, now),
    // The insert is conditional on this exact redemption having won. D1 runs
    // the batch atomically; a losing concurrent request inserts no member.
    db
      .prepare(
        `INSERT INTO group_members (group_id, user_id, joined_at)
         SELECT ?, ?, ? WHERE EXISTS (
           SELECT 1 FROM group_invites
           WHERE token_hash = ? AND used_by = ? AND used_at = ?
         )`,
      )
      .bind(group.id, userId, now, hash, userId, now),
    db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').bind(now, group.id),
  ];
  await db.batch(statements);
  if (!(await isGroupMember(db, group.id, userId))) return { status: 'used' };
  return { status: 'joined', group };
}

export async function createGroupInvite(
  db: D1Database,
  groupId: string,
  ownerId: string,
): Promise<GroupInviteView> {
  const token = makeGroupToken();
  const now = Date.now();
  const expiresAt = now + GROUP_INVITE_TTL_MS;
  const hash = await hashGroupToken(token);
  await db.batch([
    db.prepare('DELETE FROM group_invites WHERE group_id = ? AND used_at IS NULL').bind(groupId),
    db
      .prepare(
        `INSERT INTO group_invites (token_hash, group_id, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(hash, groupId, ownerId, now, expiresAt),
  ]);
  return { token, expiresAt };
}

export async function leaveGroup(
  db: D1Database,
  groupId: string,
  userId: string,
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId),
    db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').bind(Date.now(), groupId),
  ]);
}

export async function deleteGroup(db: D1Database, groupId: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM messages WHERE scope_type = 'group' AND scope_id = ?").bind(groupId),
    db.prepare('DELETE FROM groups WHERE id = ?').bind(groupId),
  ]);
}
