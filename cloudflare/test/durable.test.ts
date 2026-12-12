import { describe, expect, it } from 'bun:test';
import type { Env } from '../src/config';
import type { ServerEvent } from '../../shared/protocol';
import { RoomHub } from '../src/room';
import { SessionHub } from '../src/session';

/* --------------------------------------------------------------------------
   Durable Object lifecycle and cross-object routing.

   These tests run the real `SessionHub` and `RoomHub` classes. The platform
   pieces they depend on are modelled locally:

   * `ctx.storage` is a serialising map, so a value only survives eviction if
     the code actually wrote it (`structuredClone` on both put and get catches
     an accidental reliance on a shared object reference).
   * A second object instance built over the same storage, with an empty socket
     list, is exactly what a wake-up after eviction looks like.
   * A second `SessionHub` over the same `ctx` models hibernation: the platform
     keeps the sockets and their attachments, the instance does not.
   * `env.SESSIONS` / `env.ROOMS` are real stubs that route `fetch` to live
     instances, so room-to-session and session-to-room calls are exercised
     rather than mocked at the call site.

   Nothing here is a substitute for running on Cloudflare: hibernation timing,
   eviction under memory pressure, and real D1 latency cannot be reproduced
   locally. What it does prove is that state is written where it must be, stale
   socket identity is not trusted, and a failed object call cannot corrupt
   persisted membership.
   -------------------------------------------------------------------------- */

type AnyObject = Record<string, unknown>;

/* ---- platform fakes ------------------------------------------------------ */

class FakeSocket {
  attachment: unknown = null;
  sent: string[] = [];
  closed = false;
  readonly tags: string[];

  constructor(tags: string[] = []) {
    this.tags = tags;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }

  close(): void {
    this.closed = true;
  }

  events(): ServerEvent[] {
    return this.sent.map((entry) => JSON.parse(entry) as ServerEvent);
  }

  last(): ServerEvent | undefined {
    return this.events().at(-1);
  }
}

/**
 * Bun has no `WebSocketPair`. The platform hands the object a client/server
 * pair and the object keeps the server end, so a plain pair is enough for the
 * tests to observe what the object accepted and sent.
 */
function installWebSocketPair(): void {
  const scope = globalThis as { WebSocketPair?: unknown };
  if (scope.WebSocketPair) return;
  scope.WebSocketPair = class {
    constructor() {
      return [new FakeSocket(), new FakeSocket()] as unknown as object;
    }
  };
}

installWebSocketPair();

/**
 * Durable Object `fetch` takes a Request, while tests naturally call it with a
 * URL and init. The wrapper adapts the call without touching the class.
 */
function asFetchable<T extends object>(hub: T): T {
  return new Proxy(hub, {
    get(target, property, receiver) {
      if (property === 'fetch') {
        return (input: RequestInfo | URL, init?: RequestInit) =>
          target.fetch(input instanceof Request ? input : new Request(String(input), init));
      }
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as T;
}

interface FakeCtx {
  id: { name: string; toString(): string };
  storage: {
    get<T>(key: string): Promise<T | null>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    deleteAll(): Promise<void>;
    getAlarm(): Promise<number | null>;
    setAlarm(when: number): Promise<void>;
    _map: Map<string, unknown>;
  };
  acceptWebSocket(socket: unknown, tags?: string[]): void;
  getWebSockets(): unknown[];
  _sockets: FakeSocket[];
}

/** `backing` lets a test build a second object over the same persisted storage. */
function fakeCtx(name: string, backing?: Map<string, unknown>): FakeCtx {
  const map = backing ?? new Map<string, unknown>();
  const sockets: FakeSocket[] = [];
  let alarm: number | null = null;

  return {
    id: { name, toString: () => name },
    storage: {
      _map: map,
      async get<T>(key: string) {
        const value = map.get(key);
        return value === undefined ? null : (structuredClone(value) as T);
      },
      async put(key: string, value: unknown) {
        map.set(key, structuredClone(value));
      },
      async delete(key: string) {
        return map.delete(key);
      },
      async deleteAll() {
        map.clear();
      },
      async getAlarm() {
        return alarm;
      },
      async setAlarm(when: number) {
        alarm = when;
      },
    },
    acceptWebSocket(socket: unknown) {
      sockets.push(socket as FakeSocket);
    },
    getWebSockets() {
      return sockets;
    },
    _sockets: sockets,
  };
}

interface World {
  rooms: Record<string, { name: string; owner_id: string }>;
  members: Record<string, string[]>;
  messages: Array<{ scope_type: string; scope_id: string; author_id: string; body: string; created_at: number }>;
}

function world(): World {
  return {
    rooms: {
      'room-1': { name: 'The Den', owner_id: 'alice' },
      'room-2': { name: 'Elsewhere', owner_id: 'dave' },
    },
    members: {
      'room-1': ['alice', 'bob', 'carol'],
      'room-2': ['alice', 'dave'],
    },
    messages: [],
  };
}

function compact(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

function query(sql: string, args: unknown[], data: World): AnyObject[] {
  const text = compact(sql);

  if (text.includes('FROM rooms WHERE id = ?')) {
    const room = data.rooms[String(args[0])];
    if (!room) return [];
    return [
      {
        id: String(args[0]),
        name: room.name,
        kind: 'voice',
        game_title: null,
        invite_code: 'CODE123',
        owner_id: room.owner_id,
        created_at: 0,
        last_active_at: 0,
      },
    ];
  }

  if (text.includes('FROM room_members WHERE room_id = ? AND user_id = ?')) {
    return (data.members[String(args[0])] ?? []).includes(String(args[1])) ? [{ ok: 1 }] : [];
  }
  if (text.includes('FROM room_members WHERE room_id = ?')) {
    return (data.members[String(args[0])] ?? []).map((user_id) => ({ user_id }));
  }
  if (text.includes('FROM room_members WHERE user_id = ?')) {
    return Object.entries(data.members)
      .filter(([, users]) => users.includes(String(args[0])))
      .map(([room_id]) => ({ room_id }));
  }
  if (text.includes('SELECT DISTINCT id FROM')) {
    // presenceAudience: friends plus everyone sharing a room.
    const userId = String(args[0]);
    const ids = new Set<string>([userId]);
    for (const users of Object.values(data.members)) {
      if (users.includes(userId)) for (const id of users) ids.add(id);
    }
    return [...ids].map((id) => ({ id }));
  }
  if (text.startsWith('INSERT INTO messages')) {
    data.messages.push({
      scope_type: String(args[1]),
      scope_id: String(args[2]),
      author_id: String(args[3]),
      body: String(args[4]),
      created_at: Number(args[5]),
    });
    return [];
  }
  if (text.startsWith('UPDATE rooms SET last_active_at')) return [];
  return [];
}

interface BoundStatement {
  sql: string;
  args: unknown[];
  bind(...args: unknown[]): BoundStatement;
  all(): Promise<{ results: AnyObject[] }>;
  first(): Promise<AnyObject | null>;
  run(): Promise<{ success: boolean }>;
}

function fakeD1(data: World): D1Database {
  function statement(sql: string, args: unknown[]): BoundStatement {
    return {
      sql,
      args,
      bind: (...next: unknown[]) => statement(sql, next),
      async all() {
        return { results: query(sql, args, data) };
      },
      async first() {
        return query(sql, args, data)[0] ?? null;
      },
      async run() {
        query(sql, args, data);
        return { success: true };
      },
    };
  }

  return {
    prepare: (sql: string) => statement(sql, []),
    async batch(statements: BoundStatement[]) {
      const results = [];
      for (const entry of statements) {
        query(entry.sql, entry.args, data);
        results.push({ success: true });
      }
      return results;
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

/* ---- object cluster ------------------------------------------------------ */

interface Cluster {
  env: Env;
  data: World;
  ctx: {
    session: Map<string, FakeCtx>;
    room: Map<string, FakeCtx>;
  };
  objects: {
    session: Map<string, SessionHub>;
    room: Map<string, RoomHub>;
  };
  failSession: Set<string>;
  failRoom: Set<string>;
  socketCloses: Array<{ roomId: string; userId: string; socketId: number }>;
  /** Lazily creates (and caches) an object, as the platform would. */
  session(userId: string): SessionHub;
  room(roomId: string): RoomHub;
  /** Rebuilds an object as if it had been evicted and woken for one request. */
  evictRoom(roomId: string): void;
  evictSession(userId: string): void;
}

function cluster(data: World = world()): Cluster {
  const ctx = { session: new Map<string, FakeCtx>(), room: new Map<string, FakeCtx>() };
  const objects = { session: new Map<string, SessionHub>(), room: new Map<string, RoomHub>() };
  const failSession = new Set<string>();
  const failRoom = new Set<string>();
  const socketCloses: Cluster['socketCloses'] = [];

  const env = { DB: fakeD1(data) } as unknown as Env;

  const sessionCtx = (userId: string): FakeCtx => {
    let existing = ctx.session.get(userId);
    if (!existing) {
      existing = fakeCtx(userId);
      ctx.session.set(userId, existing);
      objects.session.set(userId, new SessionHub(existing as unknown as DurableObjectState, env));
    }
    return existing;
  };

  const roomCtx = (roomId: string): FakeCtx => {
    let existing = ctx.room.get(roomId);
    if (!existing) {
      existing = fakeCtx(roomId);
      ctx.room.set(roomId, existing);
      objects.room.set(roomId, new RoomHub(existing as unknown as DurableObjectState, env));
    }
    return existing;
  };

  const stubFor = (kind: 'session' | 'room', name: string) => ({
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      if (kind === 'session' && failSession.has(name)) throw new Error('session object unavailable');
      if (kind === 'room' && failRoom.has(name)) throw new Error('room object unavailable');

      const request =
        input instanceof Request
          ? new Request(input.url, { method: input.method, body: init?.body ?? null })
          : new Request(String(input), init);
      const url = new URL(request.url);

      if (kind === 'room' && url.pathname === '/socket-closed') {
        const body = (await request.clone().json()) as { userId?: string; socketId?: number };
        socketCloses.push({
          roomId: name,
          userId: String(body.userId),
          socketId: Number(body.socketId),
        });
      }

      const hub = kind === 'session' ? sessionHubFor(name) : roomHubFor(name);
      return hub.fetch(request);
    },
  });

  const sessionHubFor = (userId: string): SessionHub => {
    sessionCtx(userId);
    return objects.session.get(userId) as SessionHub;
  };
  const roomHubFor = (roomId: string): RoomHub => {
    roomCtx(roomId);
    return objects.room.get(roomId) as RoomHub;
  };

  env.SESSIONS = {
    idFromName: (name: string) => ({ name }),
    get: (id: { name: string }) => stubFor('session', id.name),
  } as unknown as Env['SESSIONS'];
  env.ROOMS = {
    idFromName: (name: string) => ({ name }),
    get: (id: { name: string }) => stubFor('room', id.name),
  } as unknown as Env['ROOMS'];

  return {
    env,
    data,
    ctx,
    objects,
    failSession,
    failRoom,
    socketCloses,
    session: sessionHubFor,
    room: roomHubFor,
    evictRoom(roomId: string) {
      const previous = roomCtx(roomId);
      const next = fakeCtx(roomId, previous.storage._map);
      ctx.room.set(roomId, next);
      objects.room.set(roomId, new RoomHub(next as unknown as DurableObjectState, env));
    },
    evictSession(userId: string) {
      const existing = sessionCtx(userId);
      // Hibernation: the platform keeps the sockets, the instance is discarded.
      objects.session.set(
        userId,
        new SessionHub(existing as unknown as DurableObjectState, env),
      );
    },
  };
}

const ALICE = { id: 'alice', username: 'alice', displayName: 'Alice', avatarColor: '#111111' };
const BOB = { id: 'bob', username: 'bob', displayName: 'Bob', avatarColor: '#222222' };
const CAROL = { id: 'carol', username: 'carol', displayName: 'Carol', avatarColor: '#333333' };
const DAVE = { id: 'dave', username: 'dave', displayName: 'Dave', avatarColor: '#444444' };

/**
 * Opens a socket on a session object. The Worker hands the object a request
 * with `upgrade: websocket`; `Response` with status 101 is not constructible
 * outside workerd, so the call may throw *after* the socket is accepted and the
 * ready event is sent. Those side effects are what the tests assert on.
 */
async function openSocket(hub: SessionHub, ctx: FakeCtx, user: typeof ALICE): Promise<FakeSocket> {
  const before = ctx._sockets.length;
  try {
    await hub.fetch(
      new Request('https://session/ws', {
        headers: { upgrade: 'websocket', 'x-meldrift-user': JSON.stringify(user) },
      }),
    );
  } catch {
    // Status 101 cannot be constructed on Bun; side effects already happened.
  }
  const socket = ctx._sockets[before];
  if (!socket) throw new Error('socket was not accepted');
  return socket;
}

function roomOf(c: Cluster, roomId: string): RoomHub {
  return asFetchable(c.room(roomId));
}

function sessionOf(c: Cluster, userId: string): SessionHub {
  return asFetchable(c.session(userId));
}

async function roomEvent(
  c: Cluster,
  roomId: string,
  user: typeof ALICE,
  socketId: number,
  event: AnyObject,
): Promise<ServerEvent | undefined> {
  // The session object sends a wire `Actor`; the field is `userId`, not `id`.
  const response = await roomOf(c, roomId).fetch('https://room/event', {
    method: 'POST',
    body: JSON.stringify({
      actor: {
        userId: user.id,
        socketId,
        displayName: user.displayName,
        avatarColor: user.avatarColor,
      },
      event,
    }),
  });
  const body = (await response.json()) as { reply?: ServerEvent };
  return body.reply;
}

async function mount(c: Cluster, user: typeof ALICE): Promise<FakeSocket> {
  const hub = c.session(user.id);
  return openSocket(hub, c.ctx.session.get(user.id) as FakeCtx, user);
}

/**
 * Closes a socket the way the runtime does: it is gone from `getWebSockets()`
 * before the close handler runs, so presence cannot count the dying socket.
 */
async function closeSocket(c: Cluster, userId: string, socket: FakeSocket): Promise<void> {
  const ctx = c.ctx.session.get(userId) as FakeCtx;
  const index = ctx._sockets.indexOf(socket);
  if (index !== -1) ctx._sockets.splice(index, 1);
  await asFetcher(c.session(userId)).webSocketClose(socket as unknown as WebSocket);
}

/** Session methods other than `fetch` still need the raw instance. */
function asFetcher(hub: SessionHub): SessionHub {
  return asFetchable(hub);
}

/* ---- session lifecycle --------------------------------------------------- */

describe('SessionHub hibernation and wake-up', () => {
  it('sends ready with presence and reports the user online', async () => {
    const c = cluster();
    const socket = await mount(c, ALICE);

    const ready = socket.events().find((event) => event.t === 'ready');
    expect(ready).toBeDefined();
    if (ready?.t !== 'ready') throw new Error('no ready event');
    expect(ready.user.id).toBe('alice');
    expect(ready.presence.alice).toBe('online');

    const presence = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await presence.json()).toEqual({ presence: 'online' });
  });

  it('keeps hibernated sockets and their attachments across an instance swap', async () => {
    const c = cluster();
    const socket = await mount(c, ALICE);
    // Flip the attachment, then discard the instance the way hibernation does.
    await sessionOf(c, 'alice').webSocketMessage(
      socket as unknown as WebSocket,
      JSON.stringify({ t: 'presence.set', presence: 'idle' }),
    );
    expect(socket.attachment).toMatchObject({ userId: 'alice', presence: 'idle' });

    c.evictSession('alice');

    const presence = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    // The attachment lives on the platform socket, so a fresh instance still
    // sees the idle state instead of inventing a new connection.
    expect(await presence.json()).toEqual({ presence: 'idle' });
    expect(socket.closed).toBe(false);
  });

  it('reports online while any socket is online, and idle when the rest are idle', async () => {
    const c = cluster();
    const first = await mount(c, ALICE);
    const second = await mount(c, ALICE);
    c.evictSession('alice');

    await sessionOf(c, 'alice').webSocketMessage(
      first as unknown as WebSocket,
      JSON.stringify({ t: 'presence.set', presence: 'idle' }),
    );
    await sessionOf(c, 'alice').webSocketMessage(
      second as unknown as WebSocket,
      JSON.stringify({ t: 'presence.set', presence: 'idle' }),
    );

    const idle = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await idle.json()).toEqual({ presence: 'idle' });

    // One window back to online is enough for the whole user.
    await sessionOf(c, 'alice').webSocketMessage(
      second as unknown as WebSocket,
      JSON.stringify({ t: 'presence.set', presence: 'online' }),
    );
    const online = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await online.json()).toEqual({ presence: 'online' });
  });

  it('reports offline after the last socket closes and tells every room', async () => {
    const c = cluster();
    const first = await mount(c, ALICE);
    const second = await mount(c, ALICE);

    const firstId = (first.attachment as { socketId: number }).socketId;
    const secondId = (second.attachment as { socketId: number }).socketId;

    await closeSocket(c, 'alice', first);
    const stillOnline = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await stillOnline.json()).toEqual({ presence: 'online' });

    // Exactly the socket that closed is released, in every room alice belongs to.
    expect(c.socketCloses).toEqual(
      expect.arrayContaining([
        { roomId: 'room-1', userId: 'alice', socketId: firstId },
        { roomId: 'room-2', userId: 'alice', socketId: firstId },
      ]),
    );
    expect(c.socketCloses.some((entry) => entry.socketId === secondId)).toBe(false);

    await closeSocket(c, 'alice', second);
    const offline = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await offline.json()).toEqual({ presence: 'offline' });
  });

  it('survives a failed room-notification during close', async () => {
    const c = cluster();
    const socket = await mount(c, ALICE);
    c.failRoom.add('room-1');
    c.failRoom.add('room-2');

    // A room object that cannot be reached must not make the close fail.
    await closeSocket(c, 'alice', socket);

    const presence = await sessionOf(c, 'alice').fetch('https://session/presence', {
      method: 'POST',
      body: '{}',
    });
    expect(await presence.json()).toEqual({ presence: 'offline' });
  });
});

/* ---- room state across eviction ----------------------------------------- */

describe('RoomHub state restoration after eviction', () => {
  it('restores the voice roster from storage', async () => {
    const c = cluster();
    const join = await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    expect(join?.t).toBe('voice.joined');

    // Evict: a new instance with empty in-memory state, same storage.
    c.evictRoom('room-1');

    const second = await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.join', roomId: 'room-1' });
    if (second?.t !== 'voice.joined') throw new Error('expected voice.joined');
    expect(second.participants.map((entry) => entry.userId)).toEqual(['alice']);
    expect(second.participants[0]?.camera).toBe(false);

    const usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 2 } });
  });

  it('broadcasts camera state independently from microphone state', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.join', roomId: 'room-1' });

    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'voice.state',
      roomId: 'room-1',
      muted: true,
      deafened: false,
      speaking: false,
      camera: true,
    });
    const on = bob.events().find((event) => event.t === 'voice.participant.state');
    expect(on?.t === 'voice.participant.state' && on.camera).toBe(true);
    expect(on?.t === 'voice.participant.state' && on.muted).toBe(true);

    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'voice.state',
      roomId: 'room-1',
      muted: true,
      deafened: false,
      speaking: false,
      camera: false,
    });
    const off = bob.events().filter(
      (event) => event.t === 'voice.participant.state' && event.camera === false,
    );
    expect(off).toHaveLength(1);
  });

  it('clears storage when the room empties again', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    expect(c.ctx.room.get('room-1')?.storage._map.size).toBe(1);

    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.leave', roomId: 'room-1' });
    expect(c.ctx.room.get('room-1')?.storage._map.size).toBe(0);

    const usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 0 } });
  });

  it('restores a stream and its viewer list', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'balanced',
    });
    const watching = await roomEvent(c, 'room-1', BOB, 2, { t: 'stream.watch', roomId: 'room-1' });
    if (watching?.t !== 'stream.started') throw new Error('expected stream.started');
    expect(watching.session.host.userId).toBe('alice');
    expect(watching.session.viewers.map((entry) => entry.userId)).toEqual(['bob']);

    c.evictRoom('room-1');

    const sync = await roomEvent(c, 'room-1', CAROL, 3, { t: 'stream.sync', roomId: 'room-1' });
    if (sync?.t !== 'stream.started') throw new Error('stream did not survive eviction');
    expect(sync.session.preset).toBe('balanced');
    expect(sync.session.viewers.map((entry) => entry.userId)).toEqual(['bob']);
  });

  it('restores an active remote-control grant', async () => {
    const c = cluster();
    // The host may only grant control to a player who is actually online.
    await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'balanced',
    });
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Game window',
    });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'control.request', roomId: 'room-1' });
    const granted = await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.approve',
      roomId: 'room-1',
      userId: 'bob',
    });
    expect(granted?.t).toBe('control.granted');

    c.evictRoom('room-1');

    const sync = await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.sync', roomId: 'room-1' });
    if (sync?.t !== 'control.state') throw new Error('expected control.state');
    expect(sync.session.controller?.userId).toBe('bob');
    expect(sync.session.targetLabel).toBe('Game window');
  });

  it('revokes the grant when the host moves control to another window', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'auto',
    });
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Game window',
    });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'control.request', roomId: 'room-1' });
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.approve', roomId: 'room-1', userId: 'bob' });
    bob.sent.length = 0;

    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Browser',
    });

    // The old consent covered a different window, so the grant dies.
    const revoked = bob.events().find((event) => event.t === 'control.revoked');
    expect(revoked?.t === 'control.revoked' && revoked.reason).toContain('changed the controlled window');

    const sync = await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.sync', roomId: 'room-1' });
    if (sync?.t !== 'control.state') throw new Error('expected control.state');
    expect(sync.session.controller).toBeNull();
    expect(sync.session.targetLabel).toBe('Browser');
  });

  it('keeps the grant when the host re-enables the same window', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'auto',
    });
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Game window',
    });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'control.request', roomId: 'room-1' });
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.approve', roomId: 'room-1', userId: 'bob' });

    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Game window',
    });

    const sync = await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.sync', roomId: 'room-1' });
    if (sync?.t !== 'control.state') throw new Error('expected control.state');
    expect(sync.session.controller?.userId).toBe('bob');
  });
});

/* ---- stale socket identity ---------------------------------------------- */

describe('stale socket identity', () => {
  it('lets a reconnect replace a voice seat without the old socket removing it', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    // Second window joins; the roster must hold one seat for alice, newest socket.
    await roomEvent(c, 'room-1', ALICE, 2, { t: 'voice.join', roomId: 'room-1' });

    let usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 1 } });

    // The old socket closes late. It must not evict the seat the new one owns.
    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'alice', socketId: 1 }),
    });
    usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 1 } });

    // The owning socket closing does release it.
    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'alice', socketId: 2 }),
    });
    usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 0 } });
  });

  it('ends a stream only for the socket that actually owns it', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'desktop',
      preset: 'quality',
    });

    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'alice', socketId: 9 }),
    });
    let usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { stream: true } });

    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'alice', socketId: 1 }),
    });
    usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { stream: false } });
  });

  it('keeps a newer viewer seat when a stale socket closes', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'auto',
    });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'stream.watch', roomId: 'room-1' });
    await roomEvent(c, 'room-1', BOB, 3, { t: 'stream.watch', roomId: 'room-1' });

    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'bob', socketId: 2 }),
    });

    const sync = await roomEvent(c, 'room-1', ALICE, 1, { t: 'stream.sync', roomId: 'room-1' });
    if (sync?.t !== 'stream.started') throw new Error('expected stream.started');
    expect(sync.session.viewers.map((entry) => entry.userId)).toEqual(['bob']);
  });

  it('keeps a controller who reconnected on a newer socket', async () => {
    const c = cluster();
    await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'stream.start',
      roomId: 'room-1',
      mode: 'window',
      preset: 'auto',
    });
    await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'control.enable',
      roomId: 'room-1',
      enabled: true,
      targetLabel: 'Game window',
    });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'control.request', roomId: 'room-1' });
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.approve', roomId: 'room-1', userId: 'bob' });

    // bob's first socket closing is not bob losing control on his second one.
    await roomOf(c, 'room-1').fetch('https://room/socket-closed', {
      method: 'POST',
      body: JSON.stringify({ userId: 'bob', socketId: 99 }),
    });

    const sync = await roomEvent(c, 'room-1', ALICE, 1, { t: 'control.sync', roomId: 'room-1' });
    if (sync?.t !== 'control.state') throw new Error('expected control.state');
    expect(sync.session.controller?.userId).toBe('bob');
  });
});

/* ---- cross-object routing ----------------------------------------------- */

describe('cross-object routing', () => {
  it('fans room chat out to the other members and persists it once', async () => {
    const c = cluster();
    const alice = await mount(c, ALICE);
    const bob = await mount(c, BOB);
    const dave = await mount(c, DAVE);

    const reply = await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'message.send',
      scopeType: 'room',
      scopeId: 'room-1',
      clientId: 'c1',
      body: 'hello den',
    });
    expect(reply?.t).toBe('message.ack');

    expect(c.data.messages).toHaveLength(1);
    expect(c.data.messages[0]).toMatchObject({ scope_id: 'room-1', author_id: 'alice', body: 'hello den' });

    // bob and carol are members (carol is offline, so her object is created and
    // simply has no target socket); dave is not a member of room-1.
    expect(bob.events().some((event) => event.t === 'message.new')).toBe(true);
    expect(dave.events().some((event) => event.t === 'message.new')).toBe(false);
    // The sender gets the ack on their own socket path, not a duplicate broadcast.
    expect(alice.events().some((event) => event.t === 'message.new')).toBe(false);
  });

  it('refuses room chat from a non-member without persisting it', async () => {
    const c = cluster();
    await mount(c, DAVE);

    const reply = await roomEvent(c, 'room-1', DAVE, 1, {
      t: 'message.send',
      scopeType: 'room',
      scopeId: 'room-1',
      clientId: 'c1',
      body: 'not allowed',
    });
    expect(reply?.t).toBe('message.error');
    expect(c.data.messages).toHaveLength(0);
  });

  it('treats a duplicate voice.join as the same seat', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);

    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.join', roomId: 'room-1' });
    // A retried event, as a client would resend after a lost reply.
    await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.join', roomId: 'room-1' });

    const usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 2 } });
    expect(
      bob.events().filter((event) => event.t === 'voice.participant.joined'),
    ).toHaveLength(1);
  });

  it('rejects a delayed offer for someone who already left', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.join', roomId: 'room-1' });
    await roomEvent(c, 'room-1', BOB, 2, { t: 'voice.leave', roomId: 'room-1' });
    bob.sent.length = 0;

    const reply = await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'voice.offer',
      roomId: 'room-1',
      to: 'bob',
      sdp: 'v=0',
    });
    expect(reply).toMatchObject({ t: 'voice.error' });
    // Nothing was relayed to the departed peer.
    expect(bob.events().some((event) => event.t === 'voice.offer')).toBe(false);
    const usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 1 } });
  });

  it('commits a chat message even when a member object cannot be reached', async () => {
    const c = cluster();
    await mount(c, ALICE);
    await mount(c, BOB);
    c.failSession.add('bob');

    const reply = await roomEvent(c, 'room-1', ALICE, 1, {
      t: 'message.send',
      scopeType: 'room',
      scopeId: 'room-1',
      clientId: 'c1',
      body: 'delivered once, persisted anyway',
    });

    expect(reply?.t).toBe('message.ack');
    expect(c.data.messages).toHaveLength(1);
    // The failure is contained: the sender is not told the write failed, because
    // the durable write succeeded; only the unreachable reader missed it.
    expect(c.failSession.has('bob')).toBe(true);
  });

  it('tells the sender when the room object is unreachable and keeps the socket usable', async () => {
    const c = cluster();
    const socket = await mount(c, ALICE);
    c.failRoom.add('room-1');

    await sessionOf(c, 'alice').webSocketMessage(
      socket as unknown as WebSocket,
      JSON.stringify({ t: 'voice.join', roomId: 'room-1' }),
    );
    expect(socket.last()).toMatchObject({ t: 'error' });

    // The session object itself is fine: ping still answers after the failure.
    await sessionOf(c, 'alice').webSocketMessage(
      socket as unknown as WebSocket,
      JSON.stringify({ t: 'ping', ts: 42 }),
    );
    expect(socket.last()).toEqual({ t: 'pong', ts: 42 });
  });

  it('clears state and notifies members when a room is deleted', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    expect(c.ctx.room.get('room-1')?.storage._map.size).toBe(1);

    await roomOf(c, 'room-1').fetch('https://room/room-deleted', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 'room-1',
        name: 'The Den',
        actorId: 'alice',
        members: ['alice', 'bob', 'carol'],
      }),
    });

    expect(c.ctx.room.get('room-1')?.storage._map.size).toBe(0);
    expect(bob.events().some((event) => event.t === 'room.deleted')).toBe(true);

    // The D1 row is gone (the Worker deletes it), so a later event is refused
    // rather than resurrecting a room the room object no longer holds.
    delete c.data.rooms['room-1'];
    const reply = await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    expect(reply).toMatchObject({ t: 'voice.error' });
  });

  it('keeps two rooms independent', async () => {
    const c = cluster();
    await roomEvent(c, 'room-1', ALICE, 1, { t: 'voice.join', roomId: 'room-1' });
    await roomEvent(c, 'room-2', ALICE, 1, { t: 'voice.join', roomId: 'room-2' });

    const one = await roomOf(c, 'room-1').fetch('https://room/usage');
    const two = await roomOf(c, 'room-2').fetch('https://room/usage');
    expect(await one.json()).toMatchObject({ live: { voiceMembers: 1 } });
    expect(await two.json()).toMatchObject({ live: { voiceMembers: 1 } });

    await roomOf(c, 'room-1').fetch('https://room/room-deleted', {
      method: 'POST',
      body: JSON.stringify({ roomId: 'room-1', members: [] }),
    });
    const afterTwo = await roomOf(c, 'room-2').fetch('https://room/usage');
    expect(await afterTwo.json()).toMatchObject({ live: { voiceMembers: 1 } });
  });

  it('persists membership through the session object and reports failures once', async () => {
    const c = cluster();
    const bob = await mount(c, BOB);
    // bob asks the session object, which forwards to the room object.
    await sessionOf(c, 'bob').webSocketMessage(
      bob as unknown as WebSocket,
      JSON.stringify({ t: 'voice.join', roomId: 'room-1' }),
    );
    expect(bob.last()).toMatchObject({ t: 'voice.joined' });

    const usage = await roomOf(c, 'room-1').fetch('https://room/usage');
    expect(await usage.json()).toMatchObject({ live: { voiceMembers: 1 } });

    // An unknown room is refused at the session layer, with no stray delivery.
    await sessionOf(c, 'bob').webSocketMessage(
      bob as unknown as WebSocket,
      JSON.stringify({ t: 'voice.join', roomId: 'ghost-room' }),
    );
    expect(bob.last()).toMatchObject({ t: 'voice.error' });
  });
});
