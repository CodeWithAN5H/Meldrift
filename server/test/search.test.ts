import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  migrateDownFromM5b,
  migrateToM5b,
  openDatabase,
  schemaVersion,
} from '../src/db';
import { searchMessages } from '../src/search';
import {
  apiOn,
  connectTo,
  registerUserOn,
  startServer,
  waitFor,
  type Harness,
  type Registered,
  type Socket,
} from './harness';

/* M5b persistent search. The HTTP suite exercises real sockets and SQLite,
   including all four conversation types and membership revocation. The lower
   tests exercise the derived-index triggers and the v2→v3 backfill/rollback. */

let harness: Harness;
let api: ReturnType<typeof apiOn>;
let owner: Registered;
let member: Registered;
let outsider: Registered;
let ownerSocket: Socket;
let memberSocket: Socket;
let roomId = '';
let conversationId = '';
let serverId = '';
let channelId = '';
let groupId = '';
const messageIds: Record<string, string> = {};

function decode(value: string): string {
  return encodeURIComponent(value);
}

beforeAll(async () => {
  harness = startServer({ authBurst: 500 });
  api = apiOn(harness.base);
  owner = await registerUserOn(harness.base, 'Search Owner');
  member = await registerUserOn(harness.base, 'Search Member');
  outsider = await registerUserOn(harness.base, 'Search Outsider');
  ownerSocket = await connectTo(harness.wsBase, owner.token);
  memberSocket = await connectTo(harness.wsBase, member.token);
  await waitFor(ownerSocket.events, (event) => event.t === 'ready');
  await waitFor(memberSocket.events, (event) => event.t === 'ready');

  const room = await api(
    '/api/rooms',
    { method: 'POST', body: JSON.stringify({ name: 'Search Room', kind: 'game' }) },
    owner.token,
  );
  roomId = room.data.id;
  await api(
    '/api/rooms/join',
    { method: 'POST', body: JSON.stringify({ code: room.data.inviteCode }) },
    member.token,
  );

  const server = await api(
    '/api/servers',
    { method: 'POST', body: JSON.stringify({ name: 'Search Server' }) },
    owner.token,
  );
  serverId = server.data.id;
  channelId = server.data.channels.find((channel: any) => channel.kind === 'text').id;
  const serverBoot = await api('/api/bootstrap', {}, owner.token);
  const invite = serverBoot.data.servers.find((entry: any) => entry.id === serverId).inviteCode;
  await api(
    '/api/servers/join',
    { method: 'POST', body: JSON.stringify({ code: invite }) },
    member.token,
  );

  const group = await api(
    '/api/groups',
    { method: 'POST', body: JSON.stringify({ name: 'Search Group' }) },
    owner.token,
  );
  groupId = group.data.id;
  const inviteResult = await api(
    `/api/groups/${groupId}/invites`,
    { method: 'POST' },
    owner.token,
  );
  await api(
    '/api/groups/invite',
    { method: 'POST', body: JSON.stringify({ token: inviteResult.data.token }) },
    member.token,
  );

  await api(
    '/api/friends',
    { method: 'POST', body: JSON.stringify({ username: member.username }) },
    owner.token,
  );
  await api(
    '/api/friends/accept',
    { method: 'POST', body: JSON.stringify({ userId: owner.user.id }) },
    member.token,
  );
  const conversation = await api(`/api/dm/${member.user.id}`, {}, owner.token);
  conversationId = conversation.data.conversationId;

  const messages: Array<{ scopeType: string; scopeId: string; body: string }> = [
    { scopeType: 'room', scopeId: roomId, body: 'Room launch before the raid.' },
    { scopeType: 'dm', scopeId: conversationId, body: 'DM launch after the raid.' },
    { scopeType: 'channel', scopeId: channelId, body: 'Channel launch notes are pinned.' },
    { scopeType: 'group', scopeId: groupId, body: 'Group launch starts at eight.' },
  ];
  for (const [index, message] of messages.entries()) {
    const clientId = `m5b-${index}`;
    memberSocket.send({ t: 'message.send', clientId, ...message });
    const ack = await waitFor(
      memberSocket.events,
      (event) => event.t === 'message.ack' && event.clientId === clientId,
    );
    messageIds[message.scopeType] = ack.t === 'message.ack' ? ack.message.id : '';
  }
});

afterAll(() => {
  ownerSocket?.close();
  memberSocket?.close();
  harness?.stop();
});

describe('M5b persistent search over every conversation type', () => {
  it('returns ranked snippets for DMs, Groups, channels and Rooms', async () => {
    const result = await api('/api/search?q=launch', {}, owner.token);
    expect(result.status).toBe(200);
    expect(result.data.engine).toBe('fts5');
    expect(result.data.hits).toHaveLength(4);
    expect(new Set(result.data.hits.map((hit: any) => hit.message.scopeType))).toEqual(
      new Set(['room', 'dm', 'channel', 'group']),
    );
    for (const hit of result.data.hits) {
      expect(hit.message.authorName).toBe('Search Member');
      expect(hit.snippet.toLowerCase()).toContain('launch');
      expect(typeof hit.rank).toBe('number');
    }
  });

  it('matches sender names and prefix fragments without trusting query syntax', async () => {
    const byAuthor = await api('/api/search?q=search%20member', {}, owner.token);
    expect(byAuthor.status).toBe(200);
    expect(byAuthor.data.hits).toHaveLength(4);

    const prefix = await api('/api/search?q=launc', {}, owner.token);
    expect(prefix.data.hits).toHaveLength(4);

    const operator = await api('/api/search?q=launch%22%20OR%20%22secret', {}, owner.token);
    expect(operator.status).toBe(200);
    expect(operator.data.hits).toHaveLength(0);

    const blank = await api('/api/search?q=%20%20', {}, owner.token);
    expect(blank.status).toBe(400);
  });

  it('never returns a conversation the caller cannot currently read', async () => {
    const before = await api('/api/search?q=launch', {}, outsider.token);
    expect(before.status).toBe(200);
    expect(before.data.hits).toHaveLength(0);

    const memberBefore = await api('/api/search?q=launch', {}, member.token);
    expect(memberBefore.data.hits).toHaveLength(4);

    expect((await api(`/api/groups/${groupId}/leave`, { method: 'POST' }, member.token)).status).toBe(
      200,
    );
    expect((await api(`/api/servers/${serverId}/leave`, { method: 'POST' }, member.token)).status).toBe(
      200,
    );

    const memberAfter = await api('/api/search?q=launch', {}, member.token);
    expect(memberAfter.status).toBe(200);
    expect(new Set(memberAfter.data.hits.map((hit: any) => hit.message.scopeType))).toEqual(
      new Set(['room', 'dm']),
    );

    const ownerAfter = await api('/api/search?q=launch', {}, owner.token);
    expect(ownerAfter.data.hits).toHaveLength(4);
  });

  it('does not create a DM conversation as a search side effect', async () => {
    const friendless = await registerUserOn(harness.base, 'No Conversation');
    const before = await api('/api/bootstrap', {}, friendless.token);
    const search = await api('/api/search?q=launch', {}, friendless.token);
    expect(search.status).toBe(200);
    expect(search.data.hits).toHaveLength(0);
    const after = await api('/api/bootstrap', {}, friendless.token);
    expect(after.data.conversations).toHaveLength(before.data.conversations.length);
  });
});

describe('M5b index maintenance and restart persistence', () => {
  it('updates, deletes and renames without stale or duplicate hits', () => {
    const db = harness.service.db;
    const roomMessage = messageIds.room;
    db.query("UPDATE messages SET body = 'Room landing before the raid.' WHERE id = ?").run(roomMessage);
    expect(searchMessages(db, owner.user.id, 'launch', 200)).toHaveLength(3);
    const landing = searchMessages(db, owner.user.id, 'landing', 200);
    expect(landing).toHaveLength(1);
    expect(landing[0].message.id).toBe(roomMessage);

    db.query("UPDATE users SET display_name = 'Renamed Member' WHERE id = ?").run(member.user.id);
    expect(searchMessages(db, owner.user.id, 'renamed', 200)).toHaveLength(4);

    db.query('DELETE FROM messages WHERE id = ?').run(roomMessage);
    expect(searchMessages(db, owner.user.id, 'landing', 200)).toHaveLength(0);
    expect(searchMessages(db, owner.user.id, 'launch', 200)).toHaveLength(3);
  });

  it('survives a process restart using the same SQLite file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'meldrift-m5b-restart-'));
    const path = join(dir, 'meldrift.sqlite');
    let first: Harness | null = null;
    let second: Harness | null = null;
    try {
      first = startServer({ authBurst: 50 }, path);
      const firstApi = apiOn(first.base);
      const user = await registerUserOn(first.base, 'Restart Reader');
      const room = await firstApi(
        '/api/rooms',
        { method: 'POST', body: JSON.stringify({ name: 'Restart Room', kind: 'game' }) },
        user.token,
      );
      first.service.db
        .query(
          `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
           VALUES (?, 'room', ?, ?, ?, ?)`,
        )
        .run(crypto.randomUUID(), room.data.id, user.user.id, 'Persisted launch survives', Date.now());

      const before = await firstApi('/api/search?q=persisted', {}, user.token);
      expect(before.data.hits).toHaveLength(1);
      first.stop();
      first = null;

      second = startServer({ authBurst: 50 }, path);
      const after = await apiOn(second.base)('/api/search?q=persisted', {}, user.token);
      expect(after.status).toBe(200);
      expect(after.data.hits).toHaveLength(1);
      expect(after.data.hits[0].message.body).toContain('Persisted launch');
    } finally {
      first?.stop();
      second?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('M5b migration and backfill', () => {
  it('backs up a v2 file, backfills every row, and rolls down without losing messages', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meldrift-m5b-migration-'));
    const path = join(dir, 'meldrift.sqlite');
    let db: Database | null = null;
    try {
      db = openDatabase(path);
      const now = Date.now();
      db.query(
        'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('u1', 'migration-reader', 'Migration Reader', '#abc', 'hash', now);
      db.query(
        'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('u2', 'migration-peer', 'Migration Peer', '#def', 'hash', now);
      db.query(
        `INSERT INTO rooms (id, name, kind, game_title, invite_code, owner_id, created_at, last_active_at)
         VALUES ('r1', 'Migration Room', 'game', null, 'MIG1234', 'u1', ?, ?)`,
      ).run(now, now);
      db.query(
        "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ('r1', 'u1', 'host', ?)",
      ).run(now);
      db.query(
        "INSERT INTO dm_conversations (id, member_a, member_b, created_at) VALUES ('conversation-old', 'u1', 'u2', ?)",
      ).run(now);
      db.query(
        `INSERT INTO servers (id, name, owner_id, invite_code, created_at, updated_at)
         VALUES ('server-old', 'Old Server', 'u1', 'OLD1234', ?, ?)`,
      ).run(now, now);
      db.query(
        "INSERT INTO server_members (server_id, user_id, role, joined_at) VALUES ('server-old', 'u1', 'owner', ?)",
      ).run(now);
      db.query(
        `INSERT INTO channels (id, server_id, name, kind, position, created_at)
         VALUES ('channel-old', 'server-old', 'general', 'text', 0, ?)`,
      ).run(now);
      db.query(
        `INSERT INTO groups (id, name, owner_id, created_at, updated_at)
         VALUES ('group-old', 'Old Group', 'u1', ?, ?)`,
      ).run(now, now);
      db.query(
        "INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('group-old', 'u1', ?)",
      ).run(now);
      db.query(
        `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
         VALUES ('room-old', 'room', 'r1', 'u1', 'Old room launch', 1),
                ('dm-old', 'dm', 'conversation-old', 'u1', 'Old DM launch', 2),
                ('channel-old-message', 'channel', 'channel-old', 'u1', 'Old channel launch', 3),
                ('group-old-message', 'group', 'group-old', 'u1', 'Old group launch', 4)`,
      ).run();

      migrateDownFromM5b(db);
      expect(schemaVersion(db)).toBe(2);
      expect(
        db.query("SELECT name FROM sqlite_master WHERE name = 'messages_fts'").get(),
      ).toBeNull();
      db.close();
      db = null;

      db = openDatabase(path);
      expect(schemaVersion(db)).toBe(3);
      const backups = readdirSync(dir).filter((name) => name.includes('.pre-m5b-'));
      expect(backups.length).toBeGreaterThan(0);
      expect((db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(4);
      const hits = searchMessages(db, 'u1', 'old', 200);
      expect(hits).toHaveLength(4);
      expect(new Set(hits.map((hit) => hit.message.scopeType))).toEqual(
        new Set(['room', 'dm', 'channel', 'group']),
      );

      migrateDownFromM5b(db);
      expect(schemaVersion(db)).toBe(2);
      expect((db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(4);
      migrateToM5b(db);
      expect(searchMessages(db, 'u1', 'old', 200)).toHaveLength(4);
    } finally {
      db?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
