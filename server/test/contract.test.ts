import { afterAll, describe, expect, it } from 'bun:test';
import {
  apiOn,
  connectTo,
  registerUserOn,
  startServer,
  waitFor,
  type Harness,
} from './harness';

/* --------------------------------------------------------------------------
   Provider-independent contract conformance.

   These assertions describe every Meldrift backend, not the Bun internals:
   the same file runs against the in-process Bun service (default) and against
   any other adapter:

     MELDRIFT_CONTRACT_URL=https://your-worker.example.workers.dev \
       bun test server/test/contract.test.ts

   That is how the Cloudflare Worker/Durable Object adapter is held to the
   same behaviour as the bundled server.
   -------------------------------------------------------------------------- */

const external = process.env.MELDRIFT_CONTRACT_URL?.replace(/\/+$/, '') ?? null;
let harness: Harness | null = null;
if (!external) harness = startServer({ authBurst: 10_000 });

const base = external ?? harness!.base;
const wsBase = external ? base.replace(/^http/, 'ws') : harness!.wsBase;
const api = apiOn(base);
const register = (name?: string) => registerUserOn(base, name);

afterAll(() => {
  harness?.stop();
});

describe('contract: discovery', () => {
  it('publishes health and capabilities without authentication', async () => {
    const health = await api('/api/health');
    expect(health.status).toBe(200);
    expect(health.data.ok).toBe(true);
    expect(health.data.name).toBe('meldrift-signaling');
    expect(health.data.contract).toBe(1);
    expect(health.data.protocol).toBe(1);
    expect(['bun', 'cloudflare']).toContain(health.data.provider);

    const caps = await api('/api/capabilities');
    expect(caps.status).toBe(200);
    expect(caps.data.name).toBe('meldrift-signaling');
    expect(caps.data.contract).toBe(1);
    expect(caps.data.protocol).toBe(1);
    expect(['bun', 'cloudflare']).toContain(caps.data.provider);
    expect(typeof caps.data.version).toBe('string');
    for (const feature of [
      'chat',
      'directMessages',
      'friends',
      'presence',
      'voice',
      'streaming',
      'remoteControl',
      'servers',
      'groups',
      'search',
    ]) {
      expect(caps.data.features[feature]).toBe(true);
    }
    expect(caps.data.limits.maxRoomMembers).toBeGreaterThanOrEqual(2);
    expect(caps.data.limits.maxRoomMembers).toBeLessThanOrEqual(3);
    expect(caps.data.limits.maxVoiceParticipants).toBeLessThanOrEqual(
      caps.data.limits.maxRoomMembers,
    );
    expect(caps.data.limits.maxStreamViewers).toBeLessThanOrEqual(
      caps.data.limits.maxRoomMembers - 1,
    );
    expect(typeof caps.data.turn.enabled).toBe('boolean');
    expect(['none', 'static', 'short-lived']).toContain(caps.data.turn.mode);
    // Nothing secret may ride along on a public endpoint.
    expect(JSON.stringify(caps.data)).not.toMatch(/credential|secret|password/i);
  });

  it('answers CORS preflight for browser clients', async () => {
    const response = await fetch(`${base}/api/capabilities`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://app.example',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeTruthy();
  });

  it('returns a JSON error envelope for unknown routes', async () => {
    const user = await register('Route Probe');
    const missing = await api('/api/nope', {}, user.token);
    expect(missing.status).toBe(404);
    expect(typeof missing.data.error).toBe('string');
  });
});

describe('contract: accounts and sessions', () => {
  it('registers, logs in and revokes exactly one session on logout', async () => {
    const created = await register('Contract Player');
    expect(created.token).toBeString();

    const badPassword = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: created.username, password: 'wrong-password-1' }),
    });
    expect(badPassword.status).toBe(401);

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: created.username, password: 'correct-horse-1' }),
    });
    expect(login.status).toBe(200);
    const second = login.data.token as string;

    // Both sessions are independent.
    expect((await api('/api/bootstrap', {}, created.token)).status).toBe(200);
    expect((await api('/api/bootstrap', {}, second)).status).toBe(200);

    expect((await api('/api/auth/logout', { method: 'POST' }, second)).status).toBe(200);
    expect((await api('/api/bootstrap', {}, second)).status).toBe(401);
    expect((await api('/api/bootstrap', {}, created.token)).status).toBe(200);

    await api('/api/auth/logout', { method: 'POST' }, created.token);
  });

  it('rejects duplicate usernames and weak credentials', async () => {
    const existing = await register('Duplicate');
    const duplicate = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: existing.username,
        password: 'another-password-1',
        displayName: 'Copy',
      }),
    });
    expect(duplicate.status).toBe(409);

    const weak = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: `weak${Date.now().toString(36).slice(-6)}`,
        password: 'short',
        displayName: 'Weak',
      }),
    });
    expect(weak.status).toBe(400);

    const unauthenticated = await api('/api/bootstrap');
    expect(unauthenticated.status).toBe(401);
  });

  it('requires authentication for every private operation', async () => {
    for (const path of [
      '/api/messages?scopeType=room&scopeId=x',
      '/api/search?q=launch',
      '/api/voice/ice',
      '/api/dm/nobody',
    ]) {
      expect((await api(path)).status).toBe(401);
    }
    const ws = await fetch(`${base.replace(/^http/, 'ws').replace(/^ws/, 'http')}/ws?token=bogus`);
    expect(ws.status).toBe(401);
  });
});

describe('contract: rooms, membership and invitations', () => {
  it('enforces the group cap on join and keeps membership authoritative', async () => {
    const host = await register('Host');
    const second = await register('Second');
    const third = await register('Third');
    const fourth = await register('Fourth');

    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Trio', kind: 'game' }) },
      host.token,
    );
    expect(created.status).toBe(201);
    expect(created.data.members).toHaveLength(1);
    expect(created.data.members[0].role).toBe('host');
    expect(created.data.inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{7}$/);

    const code = created.data.inviteCode as string;
    const join = (token: string) =>
      api('/api/rooms/join', { method: 'POST', body: JSON.stringify({ code }) }, token);

    const joinedSecond = await join(second.token);
    expect(joinedSecond.status).toBe(200);
    const joinedThird = await join(third.token);
    expect(joinedThird.status).toBe(200);
    expect(joinedThird.data.members).toHaveLength(3);

    const rejected = await join(fourth.token);
    expect(rejected.status).toBe(409);
    expect(rejected.data.code).toBe('room_full');

    // Rejoining is idempotent for an existing member, even at the cap.
    const again = await join(third.token);
    expect(again.status).toBe(200);
    expect(again.data.members).toHaveLength(3);

    // The same cap holds over the socket, not just the REST path.
    const strangerSocket = await connectTo(wsBase, fourth.token);
    await waitFor(strangerSocket.events, (event) => event.t === 'ready');
    strangerSocket.send({
      t: 'message.send',
      clientId: 'cap-check',
      scopeType: 'room',
      scopeId: created.data.id,
      body: 'let me in',
    });
    const denied = await waitFor(
      strangerSocket.events,
      (event) => event.t === 'message.error' && event.clientId === 'cap-check',
    );
    expect(denied.t === 'message.error' && denied.error).toContain('No access');
    strangerSocket.close();

    const forbidden = await api(`/api/messages?scopeType=room&scopeId=${created.data.id}`, {}, fourth.token);
    expect(forbidden.status).toBe(403);

    // Only the host may delete, and the old code stops working.
    const guestDelete = await api(`/api/rooms/${created.data.id}`, { method: 'DELETE' }, second.token);
    expect(guestDelete.status).toBe(403);
    const hostDelete = await api(`/api/rooms/${created.data.id}`, { method: 'DELETE' }, host.token);
    expect(hostDelete.status).toBe(200);
    expect((await join(second.token)).status).toBe(404);
    expect((await api(`/api/rooms/${created.data.id}`, { method: 'DELETE' }, host.token)).status).toBe(404);
  });

  it('reports members changes to connected members over the socket', async () => {
    const host = await register('Host');
    const guest = await register('Guest');
    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Live members', kind: 'voice' }) },
      host.token,
    );

    const hostSocket = await connectTo(wsBase, host.token);
    await waitFor(hostSocket.events, (event) => event.t === 'ready');

    const joined = await api(
      '/api/rooms/join',
      { method: 'POST', body: JSON.stringify({ code: created.data.inviteCode }) },
      guest.token,
    );
    expect(joined.status).toBe(200);
    await waitFor(
      hostSocket.events,
      (event) => event.t === 'room.members' && event.members.length === 2,
    );

    hostSocket.close();
  });
});

describe('contract: chat persistence and ordering', () => {
  it('persists room messages in order and paginates history', async () => {
    const host = await register('Host');
    const guest = await register('Guest');
    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Chat', kind: 'game' }) },
      host.token,
    );
    await api(
      '/api/rooms/join',
      { method: 'POST', body: JSON.stringify({ code: created.data.inviteCode }) },
      guest.token,
    );

    const hostSocket = await connectTo(wsBase, host.token);
    const guestSocket = await connectTo(wsBase, guest.token);
    await waitFor(hostSocket.events, (event) => event.t === 'ready');

    for (const [index, body] of ['first', 'second', 'third'].entries()) {
      guestSocket.send({
        t: 'message.send',
        clientId: `m${index}`,
        scopeType: 'room',
        scopeId: created.data.id,
        body,
      });
      await waitFor(
        guestSocket.events,
        (event) => event.t === 'message.ack' && event.clientId === `m${index}`,
      );
    }

    await waitFor(
      hostSocket.events,
      (event) => event.t === 'message.new' && event.message.body === 'third',
    );

    const history = await api(
      `/api/messages?scopeType=room&scopeId=${created.data.id}&limit=2`,
      {},
      host.token,
    );
    expect(history.status).toBe(200);
    expect(history.data.map((message: { body: string }) => message.body)).toEqual([
      'second',
      'third',
    ]);

    // Media and input frames are not part of the protocol and must be rejected.
    hostSocket.send({ t: 'media.frame', roomId: created.data.id, data: 'video' });
    const rejected = await waitFor(hostSocket.events, (event) => event.t === 'error');
    expect(rejected.t === 'error' && rejected.message).toBe('Unknown event');

    const empty = await api(
      '/api/messages?scopeType=bogus&scopeId=x',
      {},
      host.token,
    );
    expect(empty.status).toBe(400);

    hostSocket.close();
    guestSocket.close();
  });
});

describe('contract: friends and direct messages', () => {
  it('requires an accepted friendship to open a conversation', async () => {
    const a = await register('Alpha');
    const b = await register('Beta');
    const stranger = await register('Stranger');

    expect((await api(`/api/dm/${b.user.id}`, {}, a.token)).status).toBe(403);

    const requested = await api(
      '/api/friends',
      { method: 'POST', body: JSON.stringify({ username: b.username }) },
      a.token,
    );
    expect(requested.status).toBe(201);

    const pending = await api('/api/bootstrap', {}, b.token);
    expect(pending.data.requests).toHaveLength(1);
    expect(pending.data.requests[0].userId).toBe(a.user.id);

    const accepted = await api(
      '/api/friends/accept',
      { method: 'POST', body: JSON.stringify({ userId: a.user.id }) },
      b.token,
    );
    expect(accepted.status).toBe(200);

    const conversation = await api(`/api/dm/${b.user.id}`, {}, a.token);
    expect(conversation.status).toBe(200);
    expect(conversation.data.conversationId).toBeString();

    // A third party cannot read that conversation.
    const injected = await api(
      `/api/messages?scopeType=dm&scopeId=${conversation.data.conversationId}`,
      {},
      stranger.token,
    );
    expect(injected.status).toBe(403);

    expect((await api(`/api/friends/${b.user.id}`, { method: 'DELETE' }, a.token)).status).toBe(200);
    // After removal the conversation is closed to both sides again.
    expect((await api(`/api/dm/${b.user.id}`, {}, a.token)).status).toBe(403);
  });
});

describe('contract: websocket presence and signaling', () => {
  it('delivers presence to friends and relays voice signaling between members', async () => {
    const host = await register('Host');
    const guest = await register('Guest');

    await api('/api/friends', { method: 'POST', body: JSON.stringify({ username: guest.username }) }, host.token);
    const guestBootstrap = await api('/api/bootstrap', {}, guest.token);
    await api(
      '/api/friends/accept',
      { method: 'POST', body: JSON.stringify({ userId: guestBootstrap.data.requests[0].userId }) },
      guest.token,
    );

    const hostSocket = await connectTo(wsBase, host.token);
    await waitFor(hostSocket.events, (event) => event.t === 'ready');

    const guestSocket = await connectTo(wsBase, guest.token);
    await waitFor(
      hostSocket.events,
      (event) =>
        event.t === 'presence.update' && event.userId === guest.user.id && event.presence === 'online',
    );

    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Voice', kind: 'voice' }) },
      host.token,
    );
    await api(
      '/api/rooms/join',
      { method: 'POST', body: JSON.stringify({ code: created.data.inviteCode }) },
      guest.token,
    );

    hostSocket.send({ t: 'voice.join', roomId: created.data.id });
    await waitFor(hostSocket.events, (event) => event.t === 'voice.joined');
    guestSocket.send({ t: 'voice.join', roomId: created.data.id });
    const roster = await waitFor(guestSocket.events, (event) => event.t === 'voice.joined');
    expect(roster.t === 'voice.joined' && roster.participants).toHaveLength(1);

    guestSocket.send({
      t: 'voice.offer',
      roomId: created.data.id,
      to: host.user.id,
      sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n',
    });
    const offer = await waitFor(hostSocket.events, (event) => event.t === 'voice.offer');
    expect(offer.t === 'voice.offer' && offer.from).toBe(guest.user.id);
    expect(offer.t === 'voice.offer' && offer.sdp).toContain('v=0');

    hostSocket.send({
      t: 'voice.answer',
      roomId: created.data.id,
      to: guest.user.id,
      sdp: 'v=0\r\nanswer',
    });
    const answer = await waitFor(guestSocket.events, (event) => event.t === 'voice.answer');
    expect(answer.t === 'voice.answer' && answer.from).toBe(host.user.id);

    // Voice configuration stays authenticated and reports the effective cap.
    const ice = await api('/api/voice/ice', {}, host.token);
    expect(ice.status).toBe(200);
    expect(ice.data.iceServers[0].urls[0]).toStartWith('stun:');
    expect(ice.data.maxParticipants).toBeLessThanOrEqual(3);

    hostSocket.close();
    guestSocket.close();
  });

  it('relays stream and control signaling without accepting media or input', async () => {
    const host = await register('Stream Host');
    const guest = await register('Stream Guest');
    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Stream', kind: 'game' }) },
      host.token,
    );
    await api(
      '/api/rooms/join',
      { method: 'POST', body: JSON.stringify({ code: created.data.inviteCode }) },
      guest.token,
    );

    const hostSocket = await connectTo(wsBase, host.token);
    const guestSocket = await connectTo(wsBase, guest.token);
    await waitFor(hostSocket.events, (event) => event.t === 'ready');

    hostSocket.send({ t: 'stream.start', roomId: created.data.id, mode: 'window', preset: 'auto' });
    const started = await waitFor(guestSocket.events, (event) => event.t === 'stream.started');
    expect(started.t === 'stream.started' && started.session.host.userId).toBe(host.user.id);

    guestSocket.send({ t: 'stream.watch', roomId: created.data.id });
    const joined = await waitFor(hostSocket.events, (event) => event.t === 'stream.viewer.joined');
    expect(joined.t === 'stream.viewer.joined' && joined.viewer.userId).toBe(guest.user.id);

    hostSocket.send({
      t: 'stream.offer',
      roomId: created.data.id,
      to: guest.user.id,
      sdp: 'v=0\r\nstream-offer',
    });
    const offer = await waitFor(guestSocket.events, (event) => event.t === 'stream.offer');
    expect(offer.t === 'stream.offer' && offer.from).toBe(host.user.id);

    guestSocket.send({
      t: 'stream.ice',
      roomId: created.data.id,
      to: host.user.id,
      candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    await waitFor(hostSocket.events, (event) => event.t === 'stream.ice');

    // Host consent is required before control exists at all.
    guestSocket.send({ t: 'control.request', roomId: created.data.id });
    const off = await waitFor(guestSocket.events, (event) => event.t === 'control.error');
    expect(off.t === 'control.error' && off.error).toContain('not enabled');

    hostSocket.send({
      t: 'control.enable',
      roomId: created.data.id,
      enabled: true,
      targetLabel: 'Game window',
    });
    const enabled = await waitFor(
      hostSocket.events,
      (event) => event.t === 'control.state' && event.session.enabled,
    );
    expect(enabled.t === 'control.state' && enabled.session.targetLabel).toBe('Game window');

    guestSocket.send({ t: 'control.request', roomId: created.data.id });
    await waitFor(
      hostSocket.events,
      (event) =>
        event.t === 'control.state' &&
        event.session.queue.some((player) => player.userId === guest.user.id),
    );

    hostSocket.send({ t: 'control.approve', roomId: created.data.id, userId: guest.user.id });
    const granted = await waitFor(guestSocket.events, (event) => event.t === 'control.granted');
    if (granted.t !== 'control.granted') throw new Error('expected a grant');
    expect(granted.grant.hostUserId).toBe(host.user.id);
    expect(granted.grant.token.length).toBeGreaterThan(20);

    guestSocket.send({
      t: 'control.offer',
      roomId: created.data.id,
      to: host.user.id,
      grantId: granted.grant.grantId,
      sdp: 'v=0\r\ninput-channel',
    });
    const controlOffer = await waitFor(hostSocket.events, (event) => event.t === 'control.offer');
    expect(controlOffer.t === 'control.offer' && controlOffer.grantId).toBe(granted.grant.grantId);

    // Neither video frames nor input payloads are part of the protocol.
    guestSocket.send({ t: 'input.frame', roomId: created.data.id, keys: [1, 2, 3] });
    const rejectedFrame = await waitFor(
      guestSocket.events,
      (event) => event.t === 'error' && event.message === 'Unknown event',
    );
    expect(rejectedFrame.t).toBe('error');

    hostSocket.send({ t: 'control.revoke', roomId: created.data.id });
    const revoked = await waitFor(guestSocket.events, (event) => event.t === 'control.revoked');
    expect(revoked.t === 'control.revoked' && revoked.controllerId).toBe(guest.user.id);

    hostSocket.send({ t: 'stream.stop', roomId: created.data.id });
    await waitFor(guestSocket.events, (event) => event.t === 'stream.stopped');

    hostSocket.close();
    guestSocket.close();
  });

  it('runs private groups with one-use invitations and persistent text', async () => {
    const owner = await register('Group Contract Owner');
    const member = await register('Group Contract Member');
    const outsider = await register('Group Contract Outsider');
    const ownerSocket = await connectTo(wsBase, owner.token);
    const memberSocket = await connectTo(wsBase, member.token);
    await waitFor(ownerSocket.events, (event) => event.t === 'ready');
    await waitFor(memberSocket.events, (event) => event.t === 'ready');

    const created = await api(
      '/api/groups',
      { method: 'POST', body: JSON.stringify({ name: 'Contract Group' }) },
      owner.token,
    );
    expect(created.status).toBe(201);
    expect(created.data.ownerId).toBe(owner.user.id);
    expect(created.data.inviteCode).toBeUndefined();
    const groupId = created.data.id as string;

    const outsiderBoot = await api('/api/bootstrap', {}, outsider.token);
    expect(outsiderBoot.data.groups.some((group: any) => group.id === groupId)).toBe(false);

    const deniedInvite = await api(
      `/api/groups/${groupId}/invites`,
      { method: 'POST' },
      outsider.token,
    );
    expect(deniedInvite.status).toBe(403);

    const invite = await api(`/api/groups/${groupId}/invites`, { method: 'POST' }, owner.token);
    expect(invite.status).toBe(201);
    const joined = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: invite.data.token }) },
      member.token,
    );
    expect(joined.status).toBe(200);
    expect(joined.data.members).toHaveLength(2);

    const reused = await api(
      '/api/groups/invite',
      { method: 'POST', body: JSON.stringify({ token: invite.data.token }) },
      outsider.token,
    );
    expect(reused.status).toBe(410);

    memberSocket.send({
      t: 'message.send',
      clientId: 'contract-group-1',
      scopeType: 'group',
      scopeId: groupId,
      body: 'Group text survives reconnects.',
    });
    const ack = await waitFor(
      memberSocket.events,
      (event) => event.t === 'message.ack' && event.clientId === 'contract-group-1',
    );
    expect(ack.t === 'message.ack' && ack.message.scopeType).toBe('group');
    await waitFor(
      ownerSocket.events,
      (event) => event.t === 'message.new' && event.message.scopeId === groupId,
    );

    const persisted = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      owner.token,
    );
    expect(persisted.status).toBe(200);
    expect(persisted.data).toHaveLength(1);

    const forbidden = await api(
      `/api/messages?scopeType=group&scopeId=${encodeURIComponent(groupId)}`,
      {},
      outsider.token,
    );
    expect(forbidden.status).toBe(403);

    const removed = await api(`/api/groups/${groupId}`, { method: 'DELETE' }, owner.token);
    expect(removed.status).toBe(200);
    const notified = await waitFor(
      memberSocket.events,
      (event) => event.t === 'group.deleted' && event.groupId === groupId,
    );
    expect(notified.t === 'group.deleted' && notified.name).toBe('Contract Group');

    const after = await api('/api/bootstrap', {}, member.token);
    expect(after.data.groups.some((group: any) => group.id === groupId)).toBe(false);

    ownerSocket.close();
    memberSocket.close();
  });

  it('rejects signaling targeted at someone outside the voice channel', async () => {
    const host = await register('Host');
    const outsider = await register('Outsider');
    const created = await api(
      '/api/rooms',
      { method: 'POST', body: JSON.stringify({ name: 'Voice', kind: 'voice' }) },
      host.token,
    );
    await api(
      '/api/rooms/join',
      { method: 'POST', body: JSON.stringify({ code: created.data.inviteCode }) },
      outsider.token,
    );

    const hostSocket = await connectTo(wsBase, host.token);
    await waitFor(hostSocket.events, (event) => event.t === 'ready');
    hostSocket.send({ t: 'voice.join', roomId: created.data.id });
    await waitFor(hostSocket.events, (event) => event.t === 'voice.joined');

    hostSocket.send({
      t: 'voice.offer',
      roomId: created.data.id,
      to: outsider.user.id,
      sdp: 'v=0',
    });
    const error = await waitFor(hostSocket.events, (event) => event.t === 'voice.error');
    expect(error.t === 'voice.error' && error.error).toContain('not in this voice channel');

    hostSocket.close();
  });
});
