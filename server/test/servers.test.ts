import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  migrateDownFromM5b,
  migrateDownFromM5c,
  migrateDownFromM5d,
  migrateToM5b,
  migrateToM5c,
  migrateToM5d,
  openDatabase,
  schemaVersion,
} from '../src/db';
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

let harness: Harness;
let api: ReturnType<typeof apiOn>;
let owner: Registered;
let member: Registered;
let ownerSocket: Socket;
let memberSocket: Socket;
let serverId = '';
let textId = '';
let voiceId = '';

beforeAll(async () => {
  harness = startServer({ authBurst: 500 });
  api = apiOn(harness.base);
  owner = await registerUserOn(harness.base, 'Owner');
  member = await registerUserOn(harness.base, 'Member');
  ownerSocket = await connectTo(harness.wsBase, owner.token);
  memberSocket = await connectTo(harness.wsBase, member.token);
  await waitFor(ownerSocket.events, (event) => event.t === 'ready');
  await waitFor(memberSocket.events, (event) => event.t === 'ready');
});

afterAll(() => {
  ownerSocket?.close();
  memberSocket?.close();
  harness?.stop();
});

describe('server lifecycle and persistence', () => {
  it('creates an owner-backed server with general text and Lounge voice', async () => {
    const created = await api(
      '/api/servers',
      { method: 'POST', body: JSON.stringify({ name: 'Night Shift' }) },
      owner.token,
    );
    expect(created.status).toBe(201);
    serverId = created.data.id;
    expect(created.data.ownerId).toBe(owner.user.id);
    expect(created.data.members).toHaveLength(1);
    expect(created.data.members[0].role).toBe('owner');
    expect(created.data.channels).toHaveLength(2);
    expect(created.data.channels[0]).toMatchObject({ name: 'general', kind: 'text' });
    textId = created.data.channels[0].id;
    const voice = created.data.channels.find((channel: any) => channel.kind === 'voice');
    expect(voice.name).toBe('Lounge');
    voiceId = voice.id;
    expect(created.data.inviteCode).toHaveLength(7);

    const boot = await api('/api/bootstrap', {}, owner.token);
    expect(boot.status).toBe(200);
    expect(boot.data.servers.some((server: any) => server.id === serverId)).toBe(true);
  });

  it('joins by invite code at member role and rejects duplicate joining', async () => {
    const created = (await api('/api/bootstrap', {}, owner.token)).data.servers.find(
      (server: any) => server.id === serverId,
    );
    const joined = await api(
      '/api/servers/join',
      { method: 'POST', body: JSON.stringify({ code: created.inviteCode }) },
      member.token,
    );
    expect(joined.status).toBe(200);
    expect(joined.data.members.map((entry: any) => entry.userId)).toContain(member.user.id);
    expect(joined.data.members.find((entry: any) => entry.userId === member.user.id).role).toBe(
      'member',
    );

    const again = await api(
      '/api/servers/join',
      { method: 'POST', body: JSON.stringify({ code: created.inviteCode }) },
      member.token,
    );
    expect(again.status).toBe(200);
    expect(again.data.members).toHaveLength(2);
  });

  it('keeps channel management owner-only', async () => {
    const denied = await api(
      `/api/servers/${serverId}/channels`,
      { method: 'POST', body: JSON.stringify({ name: 'members-cannot', kind: 'text' }) },
      member.token,
    );
    expect(denied.status).toBe(403);

    const created = await api(
      `/api/servers/${serverId}/channels`,
      { method: 'POST', body: JSON.stringify({ name: 'clips-and-screenshots', kind: 'text' }) },
      owner.token,
    );
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ kind: 'text', name: 'clips-and-screenshots' });
    expect(created.data.unreadCount).toBe(0);

    const duplicate = await api(
      `/api/servers/${serverId}/channels`,
      { method: 'POST', body: JSON.stringify({ name: 'CLIPS-AND-SCREENSHOTS', kind: 'text' }) },
      owner.token,
    );
    expect(duplicate.status).toBe(409);
  });

  it('persists text messages and broadcasts them to every member', async () => {
    memberSocket.send({
      t: 'message.send',
      clientId: 'persist-1',
      scopeType: 'channel',
      scopeId: textId,
      body: 'Anyone up for a round at nine?',
    });
    const ack = await waitFor(
      memberSocket.events,
      (event) => event.t === 'message.ack' && event.clientId === 'persist-1',
    );
    expect(ack.t === 'message.ack' && ack.message.scopeType).toBe('channel');

    const received = await waitFor(
      ownerSocket.events,
      (event) => event.t === 'message.new' && event.message.scopeId === textId,
    );
    expect(received.t === 'message.new' && received.message.body).toContain('round at nine');

    const list = await api(
      `/api/messages?scopeType=channel&scopeId=${encodeURIComponent(textId)}`,
      {},
      owner.token,
    );
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(1);
    expect(list.data[0].scopeType).toBe('channel');

    const boot = await api('/api/bootstrap', {}, owner.token);
    const channel = boot.data.servers
      .find((server: any) => server.id === serverId)
      .channels.find((item: any) => item.id === textId);
    expect(channel.unreadCount).toBe(1);
  });

  it('marks a channel read and refuses read markers from non-members', async () => {
    const read = await api(`/api/channels/${textId}/read`, { method: 'POST' }, owner.token);
    expect(read.status).toBe(200);
    const boot = await api('/api/bootstrap', {}, owner.token);
    const channel = boot.data.servers
      .find((server: any) => server.id === serverId)
      .channels.find((item: any) => item.id === textId);
    expect(channel.unreadCount).toBe(0);

    const outsider = await registerUserOn(harness.base, 'Outsider');
    const denied = await api(`/api/channels/${textId}/read`, { method: 'POST' }, outsider.token);
    expect(denied.status).toBe(403);
    const send = await api(
      `/api/messages?scopeType=channel&scopeId=${encodeURIComponent(textId)}`,
      {},
      outsider.token,
    );
    expect(send.status).toBe(403);
  });

  it('accepts server voice channels for members and rejects outsiders', async () => {
    memberSocket.send({ t: 'voice.join', roomId: voiceId });
    const joined = await waitFor(
      memberSocket.events,
      (event) => event.t === 'voice.joined' && event.roomId === voiceId,
    );
    expect(joined.t === 'voice.joined' && joined.participants).toEqual([]);

    ownerSocket.send({ t: 'voice.join', roomId: voiceId });
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'voice.joined' && event.roomId === voiceId,
    );
    await waitFor(
      memberSocket.events,
      (event) =>
        event.t === 'voice.participant.joined' &&
        event.roomId === voiceId &&
        event.participant.userId === owner.user.id,
    );

    const outsider = await registerUserOn(harness.base, 'Voice outsider');
    const outsiderSocket = await connectTo(harness.wsBase, outsider.token);
    await waitFor(outsiderSocket.events, (event) => event.t === 'ready');
    outsiderSocket.send({ t: 'voice.join', roomId: voiceId });
    const error = await waitFor(
      outsiderSocket.events,
      (event) => event.t === 'voice.error' && event.roomId === voiceId,
    );
    expect(error.t === 'voice.error' && error.error).toContain('not a member');
    outsiderSocket.close();
  });

  it('refuses to delete the final text channel', async () => {
    const boot = await api('/api/bootstrap', {}, owner.token);
    const channels = boot.data.servers
      .find((server: any) => server.id === serverId)
      .channels.filter((item: any) => item.kind === 'text');
    expect(channels).toHaveLength(2);

    const first = await api(
      `/api/servers/${serverId}/channels/${channels[0].id}`,
      { method: 'DELETE' },
      owner.token,
    );
    expect(first.status).toBe(200);

    const final = await api(
      `/api/servers/${serverId}/channels/${channels[1].id}`,
      { method: 'DELETE' },
      owner.token,
    );
    expect(final.status).toBe(409);
  });

  it('lets members leave but not owners, and broadcasts the new roster', async () => {
    const ownerLeave = await api(
      `/api/servers/${serverId}/leave`,
      { method: 'POST' },
      owner.token,
    );
    expect(ownerLeave.status).toBe(403);

    const left = await api(
      `/api/servers/${serverId}/leave`,
      { method: 'POST' },
      member.token,
    );
    expect(left.status).toBe(200);
    const roster = await waitFor(
      ownerSocket.events,
      (event) =>
        event.t === 'server.members' &&
        event.serverId === serverId &&
        event.members.every((entry) => entry.userId !== member.user.id),
    );
    expect(roster.t).toBe('server.members');

    const boot = await api('/api/bootstrap', {}, member.token);
    expect(boot.data.servers.some((server: any) => server.id === serverId)).toBe(false);
  });

  it('deletes the server for every member and clears channel persistence', async () => {
    await api(
      `/api/servers/join`,
      {
        method: 'POST',
        body: JSON.stringify({
          code: (await api('/api/bootstrap', {}, owner.token)).data.servers[0].inviteCode,
        }),
      },
      member.token,
    );

    const del = await api(`/api/servers/${serverId}`, { method: 'DELETE' }, owner.token);
    expect(del.status).toBe(200);
    const event = await waitFor(
      memberSocket.events,
      (event) => event.t === 'server.deleted' && event.serverId === serverId,
    );
    expect(event.t === 'server.deleted' && event.name).toBe('Night Shift');

    const boot = await api('/api/bootstrap', {}, owner.token);
    expect(boot.data.servers.some((server: any) => server.id === serverId)).toBe(false);
    const rows = harness.service.db
      .query("SELECT COUNT(*) AS n FROM messages WHERE scope_type = 'channel'")
      .get() as { n: number };
    expect(rows.n).toBe(0);
  });
});

describe('M5d migrations', () => {
  it('backs up and preserves existing room and DM messages through up/down/up', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meldrift-m5d-'));
    const path = join(dir, 'meldrift.sqlite');
    const db = openDatabase(path);
    try {
      expect(schemaVersion(db)).toBe(3);
      const userId = crypto.randomUUID();
      const roomId = crypto.randomUUID();
      db.query(
        'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(userId, 'migration-user', 'Migration User', '#abc', 'hash', Date.now());
      db.query(
        `INSERT INTO rooms (id, name, kind, game_title, invite_code, owner_id, created_at, last_active_at)
         VALUES (?, ?, 'game', 'Test', 'MIGRATE', ?, ?, ?)`,
      ).run(roomId, 'Migration room', userId, Date.now(), Date.now());
      db.query(
        'INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(crypto.randomUUID(), 'room', roomId, userId, 'room survives', 1);
      db.query(
        'INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(crypto.randomUUID(), 'dm', 'conversation-1', userId, 'dm survives', 2);

      migrateDownFromM5b(db);
      expect(schemaVersion(db)).toBe(2);
      migrateDownFromM5c(db);
      expect(schemaVersion(db)).toBe(1);
      migrateDownFromM5d(db);
      expect(schemaVersion(db)).toBe(0);
      const oldDefinition = db
        .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
        .get() as { sql: string };
      expect(oldDefinition.sql).not.toContain("'channel'");
      expect(
        (db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n,
      ).toBe(2);

      migrateToM5d(db);
      expect(schemaVersion(db)).toBe(1);
      migrateToM5c(db);
      expect(schemaVersion(db)).toBe(2);
      migrateToM5b(db);
      expect(schemaVersion(db)).toBe(3);
      const bodies = (db.query('SELECT body FROM messages ORDER BY created_at').all() as Array<{
        body: string;
      }>).map((row) => row.body);
      expect(bodies).toEqual(['room survives', 'dm survives']);
      expect(
        (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'servers'").get() as
          | { name: string }
          | null)?.name,
      ).toBe('servers');
      const backups = readdirSync(dir).filter((name) => name.includes('.pre-m5d-'));
      expect(backups.length).toBeGreaterThan(0);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls back channel-only rows while preserving room and DM rows', () => {
    const db = new Database(':memory:', { create: true });
    try {
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
          avatar_color TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE TABLE rooms (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, game_title TEXT,
          invite_code TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL,
          created_at INTEGER NOT NULL, last_active_at INTEGER NOT NULL
        );
        CREATE TABLE messages (
          id TEXT PRIMARY KEY, scope_type TEXT NOT NULL CHECK (scope_type IN ('room','dm')),
          scope_id TEXT NOT NULL, author_id TEXT NOT NULL, body TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      const userId = crypto.randomUUID();
      db.query(
        'INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(userId, 'rollback-user', 'Rollback User', '#abc', 'hash', 1);
      migrateToM5d(db);
      const serverId = crypto.randomUUID();
      const channelId = crypto.randomUUID();
      db.query(
        'INSERT INTO servers (id, name, owner_id, invite_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(serverId, 'Rollback server', userId, 'ROLLBCK', 1, 1);
      db.query(
        'INSERT INTO channels (id, server_id, name, kind, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(channelId, serverId, 'general', 'text', 0, 1);
      db.query(
        'INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(crypto.randomUUID(), 'channel', channelId, userId, 'channel goes away', 3);
      db.query(
        'INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(crypto.randomUUID(), 'room', 'room-1', userId, 'room stays', 4);

      migrateDownFromM5d(db);
      const rows = db.query('SELECT scope_type, body FROM messages').all() as Array<{
        scope_type: string;
        body: string;
      }>;
      expect(rows).toEqual([{ scope_type: 'room', body: 'room stays' }]);
      const tables = db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('servers','channels')")
        .all();
      expect(tables).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
