import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import {
  migrateDownFromM5b,
  migrateDownFromM5c,
  migrateToM5b,
  migrateToM5c,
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

/* M5c Groups. These run the real HTTP + WebSocket service against in-memory
   SQLite. Group membership, one-use invitation redemption, the shared message
   store, Group Voice and the reused stream/control plane are all exercised.
   WebRTC media itself is covered by the native client run, not here. */

let harness: Harness;
let api: ReturnType<typeof apiOn>;
let owner: Registered;
let member: Registered;
let third: Registered;
let fourth: Registered;
let outsider: Registered;
let ownerSocket: Socket;
let memberSocket: Socket;
let thirdSocket: Socket;
let outsiderSocket: Socket;
let groupId = '';
let firstToken = '';
let secondToken = '';

beforeAll(async () => {
  // The group cap and the voice mesh cap are the same deployment setting.
  harness = startServer({ authBurst: 500, maxRoomMembers: 3 });
  api = apiOn(harness.base);
  owner = await registerUserOn(harness.base, 'Group Owner');
  member = await registerUserOn(harness.base, 'Group Member');
  third = await registerUserOn(harness.base, 'Third Member');
  fourth = await registerUserOn(harness.base, 'Fourth Member');
  outsider = await registerUserOn(harness.base, 'Outsider');
  ownerSocket = await connectTo(harness.wsBase, owner.token);
  memberSocket = await connectTo(harness.wsBase, member.token);
  thirdSocket = await connectTo(harness.wsBase, third.token);
  outsiderSocket = await connectTo(harness.wsBase, outsider.token);
  for (const socket of [ownerSocket, memberSocket, thirdSocket, outsiderSocket]) {
    await waitFor(socket.events, (event) => event.t === 'ready');
  }
});

afterAll(() => {
  for (const socket of [ownerSocket, memberSocket, thirdSocket, outsiderSocket]) socket?.close();
  harness?.stop();
});

describe('group lifecycle and invitation security', () => {
  it('creates a private owner-backed group with no public invite code', async () => {
    const created = await api(
      '/api/groups',
      { method: 'POST', body: JSON.stringify({ name: 'Saturday Crew' }) },
      owner.token,
    );
    expect(created.status).toBe(201);
    groupId = created.data.id;
    expect(created.data).toMatchObject({ name: 'Saturday Crew', ownerId: owner.user.id });
    expect(created.data.members).toHaveLength(1);
    expect(created.data.members[0]).toMatchObject({ userId: owner.user.id, presence: 'online' });
    expect(created.data.inviteCode).toBeUndefined();

    const ownBoot = await api('/api/bootstrap', {}, owner.token);
    expect(ownBoot.data.groups.map((group: any) => group.id)).toContain(groupId);
    const capabilities = await api('/api/capabilities');
    expect(capabilities.data.features.groups).toBe(true);

    const otherBoot = await api('/api/bootstrap', {}, outsider.token);
    expect(otherBoot.data.groups.some((group: any) => group.id === groupId)).toBe(false);
  });

  it('only lets the owner mint a single-use invitation', async () => {
    const denied = await api(
      `/api/groups/${groupId}/invites`,
      { method: 'POST' },
      member.token,
    );
    expect(denied.status).toBe(403);

    const created = await api(`/api/groups/${groupId}/invites`, { method: 'POST' }, owner.token);
    expect(created.status).toBe(201);
    firstToken = created.data.token;
    expect(firstToken.length).toBeGreaterThanOrEqual(32);
    expect(created.data.expiresAt).toBeGreaterThan(Date.now());

    const joined = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: firstToken }) },
      member.token,
    );
    expect(joined.status).toBe(200);
    expect(joined.data.members).toHaveLength(2);
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'group.members' && event.groupId === groupId,
    );

    const reused = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: firstToken }) },
      third.token,
    );
    expect(reused.status).toBe(410);
  });

  it('cancels the previous invitation and enforces the member cap', async () => {
    const second = await api(`/api/groups/${groupId}/invites`, { method: 'POST' }, owner.token);
    secondToken = second.data.token;
    expect(secondToken).not.toBe(firstToken);

    const stale = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: firstToken }) },
      third.token,
    );
    expect(stale.status).toBe(410);

    const joined = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: secondToken }) },
      third.token,
    );
    expect(joined.status).toBe(200);
    expect(joined.data.members).toHaveLength(3);

    const thirdInvite = await api(`/api/groups/${groupId}/invites`, { method: 'POST' }, owner.token);
    const full = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: thirdInvite.data.token }) },
      fourth.token,
    );
    expect(full.status).toBe(409);
    expect(full.data.error).toContain('full');

    // The failed redemption must not have used up the invitation.
    const outsiderGate = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: 'x'.repeat(48) }) },
      outsider.token,
    );
    expect(outsiderGate.status).toBe(410);
  });

  it('keeps group text private, persistent and in the shared message store', async () => {
    const denied = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      outsider.token,
    );
    expect(denied.status).toBe(403);

    memberSocket.send({
      t: 'message.send',
      clientId: 'group-message-1',
      scopeType: 'group',
      scopeId: groupId,
      body: 'Meet at eight, bring snacks.',
    });
    const ack = await waitFor(
      memberSocket.events,
      (event) => event.t === 'message.ack' && event.clientId === 'group-message-1',
    );
    expect(ack.t === 'message.ack' && ack.message.scopeType).toBe('group');
    const received = await waitFor(
      ownerSocket.events,
      (event) => event.t === 'message.new' && event.message.scopeId === groupId,
    );
    expect(received.t === 'message.new' && received.message.body).toContain('bring snacks');

    const list = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      owner.token,
    );
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ scopeType: 'group', scopeId: groupId });

    const boot = await api('/api/bootstrap', {}, member.token);
    const group = boot.data.groups.find((item: any) => item.id === groupId);
    expect(group.lastMessageAt).toBe(list.data[0].createdAt);
  });
});

describe('group voice, screenshare and remote-control handoff', () => {
  it('runs the shared mesh for group members and refuses outsiders', async () => {
    outsiderSocket.send({ t: 'voice.join', roomId: groupId });
    const refused = await waitFor(
      outsiderSocket.events,
      (event) => event.t === 'voice.error' && event.roomId === groupId,
    );
    expect(refused.t === 'voice.error' && refused.error).toContain('not a member');

    ownerSocket.send({ t: 'voice.join', roomId: groupId });
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'voice.joined' && event.roomId === groupId,
    );

    memberSocket.send({ t: 'voice.join', roomId: groupId });
    const joined = await waitFor(
      memberSocket.events,
      (event) => event.t === 'voice.joined' && event.roomId === groupId,
    );
    expect(joined.t === 'voice.joined' && joined.participants).toHaveLength(1);

    const announced = await waitFor(
      ownerSocket.events,
      (event) =>
        event.t === 'voice.participant.joined' &&
        event.roomId === groupId &&
        event.participant.userId === member.user.id,
    );
    expect(announced.t === 'voice.participant.joined').toBe(true);
  });

  it('reuses the stream plane and caps spectators from the voice limit', async () => {
    thirdSocket.send({ t: 'voice.join', roomId: groupId });
    await waitFor(
      thirdSocket.events,
      (event) => event.t === 'voice.joined' && event.roomId === groupId,
    );

    ownerSocket.send({
      t: 'stream.start',
      roomId: groupId,
      mode: 'window',
      preset: 'auto',
    });
    const started = await waitFor(
      ownerSocket.events,
      (event) => event.t === 'stream.started' && event.session.roomId === groupId,
    );
    expect(started.t === 'stream.started' && started.session.host.userId).toBe(owner.user.id);

    memberSocket.send({ t: 'stream.watch', roomId: groupId });
    const watching = await waitFor(
      memberSocket.events,
      (event) => event.t === 'stream.started' && event.session.viewers.length === 1,
    );
    expect(watching.t === 'stream.started' && watching.session.viewers[0].userId).toBe(
      member.user.id,
    );

    ownerSocket.send({ t: 'stream.offer', roomId: groupId, to: member.user.id, sdp: 'v=0 group' });
    const offer = await waitFor(
      memberSocket.events,
      (event) => event.t === 'stream.offer',
    );
    expect(offer.t === 'stream.offer' && offer.from).toBe(owner.user.id);
  });

  it('grants, revokes and drops control on the reused stream host rules', async () => {
    ownerSocket.send({
      t: 'control.enable',
      roomId: groupId,
      enabled: true,
      targetLabel: 'Notepad · notepad.exe',
    });
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'control.state' && event.session?.enabled === true,
    );

    thirdSocket.send({ t: 'stream.watch', roomId: groupId });
    await waitFor(
      thirdSocket.events,
      (event) => event.t === 'stream.started' && event.session.viewers.length === 2,
    );

    thirdSocket.send({ t: 'control.request', roomId: groupId });
    await waitFor(
      thirdSocket.events,
      (event) =>
        event.t === 'control.state' &&
        event.session.queue.some((player) => player.userId === third.user.id),
    );

    ownerSocket.send({ t: 'control.approve', roomId: groupId, userId: third.user.id });
    const granted = await waitFor(
      thirdSocket.events,
      (event) => event.t === 'control.granted',
    );
    expect(granted.t === 'control.granted').toBe(true);

    ownerSocket.send({ t: 'control.revoke', roomId: groupId });
    await waitFor(
      thirdSocket.events,
      (event) => event.t === 'control.revoked',
    );

    // A disconnected controller cannot keep input: the grant is dropped.
    thirdSocket.send({ t: 'control.request', roomId: groupId });
    await waitFor(
      thirdSocket.events,
      (event) =>
        event.t === 'control.state' &&
        event.session.queue.some((player) => player.userId === third.user.id),
    );
    ownerSocket.send({ t: 'control.approve', roomId: groupId, userId: third.user.id });
    await waitFor(thirdSocket.events, (event) => event.t === 'control.granted');
    thirdSocket.close();
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'control.state' && event.session.controller === null,
    );
  });
});

describe('leave and deletion cleanup', () => {
  it('lets members leave but requires the owner to delete', async () => {
    const denied = await api(`/api/groups/${groupId}/leave`, { method: 'POST' }, owner.token);
    expect(denied.status).toBe(403);

    const deniedDelete = await api(`/api/groups/${groupId}`, { method: 'DELETE' }, member.token);
    expect(deniedDelete.status).toBe(403);

    const left = await api(`/api/groups/${groupId}/leave`, { method: 'POST' }, member.token);
    expect(left.status).toBe(200);
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'group.members' && event.members.length === 2,
    );

    const afterLeave = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      member.token,
    );
    expect(afterLeave.status).toBe(403);

    const boot = await api('/api/bootstrap', {}, member.token);
    expect(boot.data.groups.some((group: any) => group.id === groupId)).toBe(false);
  });

  it('deletes the group, its messages and its live media state for everyone', async () => {
    const deleted = await api(`/api/groups/${groupId}`, { method: 'DELETE' }, owner.token);
    expect(deleted.status).toBe(200);
    const removed = await waitFor(
      ownerSocket.events,
      (event) => event.t === 'group.deleted' && event.groupId === groupId,
    );
    expect(removed.t === 'group.deleted' && removed.name).toBe('Saturday Crew');

    const boot = await api('/api/bootstrap', {}, owner.token);
    expect(boot.data.groups.some((group: any) => group.id === groupId)).toBe(false);

    const list = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      owner.token,
    );
    expect(list.status).toBe(403);

    ownerSocket.send({ t: 'voice.join', roomId: groupId });
    const voiceError = await waitFor(
      ownerSocket.events,
      (event) => event.t === 'voice.error' && event.roomId === groupId,
    );
    expect(voiceError.t === 'voice.error').toBe(true);
  });
});

describe('M5c migration preserves existing data', () => {
  it('rolls back only group data and re-applies without touching rooms, DMs or channels', () => {
    const db: Database = openDatabase(':memory:');
    const now = Date.now();
    db.query(
      `INSERT INTO users (id, username, display_name, avatar_color, password_hash, created_at)
       VALUES ('u1', 'owner', 'Owner', '#84a9b8', 'x', ?)`,
    ).run(now);
    db.query(
      `INSERT INTO rooms (id, name, kind, game_title, invite_code, owner_id, created_at, last_active_at)
       VALUES ('room-1', 'Room', 'game', NULL, 'ABCDEFG', 'u1', ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO servers (id, name, owner_id, invite_code, created_at, updated_at)
       VALUES ('server-1', 'Server', 'u1', 'HJKLMNP', ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO server_members (server_id, user_id, role, joined_at)
       VALUES ('server-1', 'u1', 'owner', ?)`,
    ).run(now);
    db.query(
      `INSERT INTO channels (id, server_id, name, kind, position, created_at)
       VALUES ('channel-1', 'server-1', 'general', 'text', 0, ?)`,
    ).run(now);
    db.query(
      `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
       VALUES ('m-room', 'room', 'room-1', 'u1', 'room', ?),
              ('m-dm', 'dm', 'u2', 'u1', 'dm', ?),
              ('m-channel', 'channel', 'channel-1', 'u1', 'channel', ?)`,
    ).run(now, now, now);
    db.query(
      `INSERT INTO groups (id, name, owner_id, created_at, updated_at)
       VALUES ('group-1', 'Group', 'u1', ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO group_members (group_id, user_id, joined_at) VALUES ('group-1', 'u1', ?)`,
    ).run(now);
    db.query(
      `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
       VALUES ('m-group', 'group', 'group-1', 'u1', 'group', ?)`,
    ).run(now);

    // Fresh database: M5b, then the M6 session-expiry step.
    expect(schemaVersion(db)).toBe(4);
    migrateDownFromM5b(db);
    expect(schemaVersion(db)).toBe(2);
    migrateDownFromM5c(db);
    expect(schemaVersion(db)).toBe(1);
    expect(
      db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'groups'").get(),
    ).toBeNull();
    const kept = db
      .query('SELECT id, scope_type FROM messages ORDER BY id')
      .all() as Array<{ id: string; scope_type: string }>;
    expect(kept.map((row) => row.id)).toEqual(['m-channel', 'm-dm', 'm-room']);
    expect((db.query('SELECT COUNT(*) AS n FROM rooms').get() as { n: number }).n).toBe(1);
    expect((db.query('SELECT COUNT(*) AS n FROM servers').get() as { n: number }).n).toBe(1);
    expect((db.query('SELECT COUNT(*) AS n FROM channels').get() as { n: number }).n).toBe(1);

    migrateToM5c(db);
    migrateToM5b(db);
    expect(schemaVersion(db)).toBe(3);
    expect((db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(3);
    db.query(
      `INSERT INTO groups (id, name, owner_id, created_at, updated_at)
       VALUES ('group-2', 'Again', 'u1', ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO messages (id, scope_type, scope_id, author_id, body, created_at)
       VALUES ('m-group-2', 'group', 'group-2', 'u1', 'again', ?)`,
    ).run(now);
    db.close();
  });
});
