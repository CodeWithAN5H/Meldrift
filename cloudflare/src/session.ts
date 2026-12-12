import {
  CONTROL_SIGNAL_BURST,
  CONTROL_SIGNAL_WINDOW_MS,
  MAX_MESSAGE_LENGTH,
  STREAM_SIGNAL_BURST,
  STREAM_SIGNAL_WINDOW_MS,
  VOICE_SIGNAL_BURST,
  VOICE_SIGNAL_WINDOW_MS,
  isValidPresence,
  type ClientEvent,
  type MessageScope,
  type MessageView,
  type Presence,
  type PublicUser,
  type ServerEvent,
} from '../../shared/protocol';
import type { Env } from './config';
import {
  conversationAudience,
  friendViewFor,
  insertMessage,
  isConversationMember,
  presenceAudience,
  roomsOfUser,
  type MessageRow,
} from './db';
import { isChannelMember, serverAudience, serverVoiceChannelsOfUser } from './servers';
import { groupsOfUser } from './groups';
import {
  ROOM_SCOPED_EVENTS,
  roomIdOf,
  roomStub,
  sendToSession,
  type Actor,
  type RoomEventResult,
} from './live';

/* --------------------------------------------------------------------------
   SessionHub — one Durable Object per user.

   It owns that user's WebSocket connections (hibernation API) and everything
   that is about the person rather than a room: presence, direct messages,
   friend notifications and the acknowledgement of chat writes.

   Room-scoped traffic (chat in a room, voice, streaming, control) is forwarded
   to that room's `RoomHub`, which enforces membership and ownership and fans
   out to the other members' session objects. The client keeps its single
   socket and unchanged wire protocol.
   -------------------------------------------------------------------------- */

export interface Attachment {
  userId: string;
  displayName: string;
  avatarColor: string;
  socketId: number;
  presence: 'online' | 'idle';
}

const MESSAGE_BURST = 12;
const MESSAGE_WINDOW_MS = 5_000;

export class SessionHub implements DurableObject {
  private recent = {
    message: new Map<number, number[]>(),
    voice: new Map<number, number[]>(),
    stream: new Map<number, number[]>(),
    control: new Map<number, number[]>(),
  };
  private counters = { upgrades: 0, messages: 0, forwarded: 0 };

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/ws') return this.handleUpgrade(request);

    if (url.pathname === '/broadcast' || url.pathname === '/notify') {
      const body = (await request.json().catch(() => null)) as { event?: ServerEvent } | null;
      if (body?.event) this.broadcast(body.event);
      return Response.json({ ok: true });
    }

    if (url.pathname === '/presence') {
      const body = (await request.json().catch(() => null)) as { excludeSocketId?: number } | null;
      return Response.json({ presence: this.presenceOf(body?.excludeSocketId) });
    }

    if (url.pathname === '/usage') {
      return Response.json({
        sockets: this.ctx.getWebSockets().length,
        since: this.counters,
      });
    }

    return new Response('Not found', { status: 404 });
  }

  /* ---- sockets --------------------------------------------------------- */

  private async handleUpgrade(request: Request): Promise<Response> {
    const header = request.headers.get('x-meldrift-user');
    if (!header) return Response.json({ error: 'Sign in required' }, { status: 401 });
    let user: PublicUser;
    try {
      user = JSON.parse(header) as PublicUser;
    } catch {
      return Response.json({ error: 'Invalid user' }, { status: 400 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [user.id]);

    const attachment: Attachment = {
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      // Random, not a counter: this object hibernates between pings and a
      // counter restarts at 1, handing a new socket the id of one still
      // attached. The room keys voice, stream and control by (userId,
      // socketId), so the old socket's close tore down the new session.
      socketId: randomSocketId(),
      presence: 'online',
    };
    server.serializeAttachment(attachment);
    this.counters.upgrades += 1;

    this.send(server, {
      t: 'ready',
      user,
      presence: await this.presenceMapFor(user.id),
    });
    await this.broadcastPresence(user.id);
    await this.armAlarm();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment) return;

    let event: ClientEvent;
    try {
      event = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)) as ClientEvent;
    } catch {
      this.send(ws, { t: 'error', message: 'Malformed event' });
      return;
    }
    this.counters.messages += 1;
    await this.dispatch(ws, attachment, event);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    await this.releaseRoomState(attachment);
    await this.broadcastPresence(attachment.userId);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    await this.releaseRoomState(attachment);
    await this.broadcastPresence(attachment.userId);
  }

  /**
   * Room state is owned by room objects, which do not see socket closes. This
   * session tells every room the user belongs to that one specific socket has
   * gone, so a second window stays joined and only the closed one is removed.
   */
  private async releaseRoomState(attachment: Attachment): Promise<void> {
    const rooms = await roomsOfUser(this.env.DB, attachment.userId).catch(() => [] as string[]);
    const channels = await serverVoiceChannelsOfUser(this.env.DB, attachment.userId).catch(
      () => [] as string[],
    );
    const groups = await groupsOfUser(this.env.DB, attachment.userId).catch(() => [] as string[]);
    for (const roomId of [...rooms, ...channels, ...groups]) {
      await roomStub(this.env, roomId)
        .fetch('https://room/socket-closed', {
          method: 'POST',
          body: JSON.stringify({ userId: attachment.userId, socketId: attachment.socketId }),
        })
        .catch(() => undefined);
    }
  }

  private async armAlarm(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null) await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.put('usage', { ...this.counters, at: Date.now() });
    await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
  }

  /* ---- dispatch -------------------------------------------------------- */

  private async dispatch(ws: WebSocket, attachment: Attachment, event: ClientEvent): Promise<void> {
    switch (event.t) {
      case 'ping':
        this.send(ws, { t: 'pong', ts: event.ts });
        return;
      case 'presence.set': {
        if (!isValidPresence(event.presence)) {
          this.send(ws, { t: 'error', message: 'Unsupported presence value' });
          return;
        }
        ws.serializeAttachment({ ...attachment, presence: event.presence });
        await this.broadcastPresence(attachment.userId);
        return;
      }
      case 'message.send':
        if (event.scopeType === 'room') {
          await this.forward(ws, attachment, event, 'message', MESSAGE_BURST, MESSAGE_WINDOW_MS);
          return;
        }
        if (event.scopeType === 'channel') {
          await this.handleChannelMessage(ws, attachment, event);
          return;
        }
        if (event.scopeType === 'group') {
          await this.forward(ws, attachment, event, 'message', MESSAGE_BURST, MESSAGE_WINDOW_MS);
          return;
        }
        await this.handleDirectMessage(ws, attachment, event);
        return;
      default:
        if (ROOM_SCOPED_EVENTS.has(event.t)) {
          const budget =
            event.t.startsWith('voice.')
              ? (['voice', VOICE_SIGNAL_BURST, VOICE_SIGNAL_WINDOW_MS] as const)
              : event.t.startsWith('stream.')
                ? (['stream', STREAM_SIGNAL_BURST, STREAM_SIGNAL_WINDOW_MS] as const)
                : (['control', CONTROL_SIGNAL_BURST, CONTROL_SIGNAL_WINDOW_MS] as const);
          await this.forward(ws, attachment, event, budget[0], budget[1], budget[2]);
          return;
        }
        // Media frames, input frames and unknown events are refused here, not
        // silently dropped, so a client can never believe the server relayed
        // audio, video or keystrokes.
        this.send(ws, { t: 'error', message: 'Unknown event' });
    }
  }

  private rateLimited(
    kind: keyof typeof this.recent,
    socketId: number,
    burst: number,
    windowMs: number,
  ): boolean {
    const now = Date.now();
    const bucket = this.recent[kind];
    const recent = (bucket.get(socketId) ?? []).filter((stamp) => now - stamp < windowMs);
    if (recent.length >= burst) {
      bucket.set(socketId, recent);
      return true;
    }
    recent.push(now);
    bucket.set(socketId, recent);
    return false;
  }

  /** Sends a room-scoped event to that room's object and applies its reply. */
  private async forward(
    ws: WebSocket,
    attachment: Attachment,
    event: ClientEvent,
    kind: keyof typeof this.recent,
    burst: number,
    windowMs: number,
  ): Promise<void> {
    if (this.rateLimited(kind, attachment.socketId, burst, windowMs)) {
      const roomId = roomIdOf(event);
      if (event.t.startsWith('voice.')) {
        this.send(ws, { t: 'voice.error', roomId: roomId || undefined, error: 'Voice signalling is too fast; slow down' });
      } else if (event.t.startsWith('stream.')) {
        this.send(ws, { t: 'stream.error', roomId: roomId || undefined, error: 'Stream signalling is too fast; slow down' });
      } else if (event.t.startsWith('control.')) {
        this.send(ws, { t: 'control.error', roomId: roomId || undefined, error: 'Control signalling is too fast; slow down' });
      } else {
        this.send(ws, { t: 'message.error', clientId: String((event as { clientId?: string }).clientId ?? ''), error: 'Slow down a moment' });
      }
      return;
    }

    // Room chat names its destination `scopeId`; signalling names it `roomId`.
    const roomId =
      event.t === 'message.send' ? String(event.scopeId ?? '') : roomIdOf(event);
    if (!roomId) {
      if (event.t.startsWith('voice.')) this.send(ws, { t: 'voice.error', error: 'Unknown room' });
      else if (event.t.startsWith('stream.')) this.send(ws, { t: 'stream.error', error: 'Unknown room' });
      else if (event.t.startsWith('control.')) this.send(ws, { t: 'control.error', error: 'Unknown room' });
      return;
    }

    const actor: Actor = {
      userId: attachment.userId,
      socketId: attachment.socketId,
      displayName: attachment.displayName,
      avatarColor: attachment.avatarColor,
    };

    this.counters.forwarded += 1;
    let result: RoomEventResult = {};
    try {
      const response = await roomStub(this.env, roomId).fetch('https://room/event', {
        method: 'POST',
        body: JSON.stringify({ actor, event }),
      });
      if (response.ok) result = (await response.json()) as RoomEventResult;
    } catch {
      this.send(ws, { t: 'error', message: 'That room is unavailable right now' });
      return;
    }

    if (result.reply) this.send(ws, result.reply);
  }

  /* ---- direct messages ------------------------------------------------- */

  private async handleChannelMessage(
    ws: WebSocket,
    attachment: Attachment,
    event: Extract<ClientEvent, { t: 'message.send' }>,
  ): Promise<void> {
    const clientId = String(event.clientId ?? '');
    if (this.rateLimited('message', attachment.socketId, MESSAGE_BURST, MESSAGE_WINDOW_MS)) {
      this.send(ws, { t: 'message.error', clientId, error: 'Slow down a moment' });
      return;
    }
    const body = String(event.body ?? '').trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!body) {
      this.send(ws, { t: 'message.error', clientId, error: 'Message is empty' });
      return;
    }
    const scopeId = String(event.scopeId ?? '');
    if (!scopeId || !(await isChannelMember(this.env.DB, scopeId, attachment.userId))) {
      this.send(ws, { t: 'message.error', clientId, error: 'No access to this conversation' });
      return;
    }
    // Same rule as the Bun adapter: voice channels have no text surface.
    const kind = await this.env.DB.prepare('SELECT kind FROM channels WHERE id = ?')
      .bind(scopeId)
      .first<{ kind: string }>();
    if (kind?.kind !== 'text') {
      this.send(ws, { t: 'message.error', clientId, error: 'Messages can only be sent to text channels' });
      return;
    }

    const row: MessageRow = {
      id: crypto.randomUUID(),
      scope_type: 'channel',
      scope_id: scopeId,
      author_id: attachment.userId,
      body,
      created_at: Date.now(),
    };
    await insertMessage(this.env.DB, row, false);
    const message: MessageView = {
      id: row.id,
      scopeType: 'channel',
      scopeId,
      authorId: attachment.userId,
      authorName: attachment.displayName,
      authorAvatarColor: attachment.avatarColor,
      body,
      createdAt: row.created_at,
    };
    this.send(ws, { t: 'message.ack', clientId, message });

    const channel = await this.env.DB.prepare('SELECT server_id FROM channels WHERE id = ?')
      .bind(scopeId)
      .first<{ server_id: string }>();
    if (!channel) return;
    for (const userId of await serverAudience(this.env.DB, channel.server_id)) {
      if (userId === attachment.userId) continue;
      await sendToSession(this.env, userId, { t: 'message.new', message });
    }
  }

  private async handleDirectMessage(
    ws: WebSocket,
    attachment: Attachment,
    event: Extract<ClientEvent, { t: 'message.send' }>,
  ): Promise<void> {
    const clientId = String(event.clientId ?? '');
    if (this.rateLimited('message', attachment.socketId, MESSAGE_BURST, MESSAGE_WINDOW_MS)) {
      this.send(ws, { t: 'message.error', clientId, error: 'Slow down a moment' });
      return;
    }
    const body = String(event.body ?? '').trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!body) {
      this.send(ws, { t: 'message.error', clientId, error: 'Message is empty' });
      return;
    }
    const scopeType: MessageScope = 'dm';
    const scopeId = String(event.scopeId ?? '');
    if (!scopeId || !(await isConversationMember(this.env.DB, scopeId, attachment.userId))) {
      this.send(ws, { t: 'message.error', clientId, error: 'No access to this conversation' });
      return;
    }
    // History stays readable after an unfriend, but sending needs a current
    // friendship, matching `openConversation` and the Bun adapter.
    const peerId = (await conversationAudience(this.env.DB, scopeId)).find(
      (userId) => userId !== attachment.userId,
    );
    if (!peerId || !(await friendViewFor(this.env.DB, attachment.userId, peerId))) {
      this.send(ws, { t: 'message.error', clientId, error: 'You are no longer friends with that player' });
      return;
    }

    const now = Date.now();
    const row: MessageRow = {
      id: crypto.randomUUID(),
      scope_type: scopeType,
      scope_id: scopeId,
      author_id: attachment.userId,
      body,
      created_at: now,
    };
    await insertMessage(this.env.DB, row, false);

    const message: MessageView = {
      id: row.id,
      scopeType,
      scopeId,
      authorId: attachment.userId,
      authorName: attachment.displayName,
      authorAvatarColor: attachment.avatarColor,
      body,
      createdAt: now,
    };

    this.send(ws, { t: 'message.ack', clientId, message });

    for (const userId of await conversationAudience(this.env.DB, scopeId)) {
      if (userId === attachment.userId) continue;
      await sendToSession(this.env, userId, { t: 'message.new', message });
    }
  }

  /* ---- presence -------------------------------------------------------- */

  private sockets(excludeSocketId?: number): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (!attachment) return false;
      if (excludeSocketId !== undefined && attachment.socketId === excludeSocketId) return false;
      return true;
    });
  }

  private presenceOf(excludeSocketId?: number): Presence {
    const sockets = this.sockets(excludeSocketId);
    if (sockets.length === 0) return 'offline';
    for (const socket of sockets) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (attachment?.presence === 'online') return 'online';
    }
    return 'idle';
  }

  /** Presence of the people this user is allowed to see, one ask per person. */
  private async presenceMapFor(userId: string): Promise<Record<string, Presence>> {
    const ids = await presenceAudience(this.env.DB, userId);
    const map: Record<string, Presence> = {};
    await Promise.all(
      ids.map(async (id) => {
        if (id === userId) {
          map[id] = this.presenceOf();
          return;
        }
        try {
          const response = await this.env.SESSIONS.get(this.env.SESSIONS.idFromName(id)).fetch(
            'https://session/presence',
            { method: 'POST', body: '{}' },
          );
          const body = (await response.json()) as { presence?: Presence };
          map[id] = body.presence ?? 'offline';
        } catch {
          map[id] = 'offline';
        }
      }),
    );
    return map;
  }

  private async broadcastPresence(userId: string): Promise<void> {
    const presence = this.presenceOf();
    const ids = await presenceAudience(this.env.DB, userId);
    for (const id of ids) {
      await sendToSession(this.env, id, { t: 'presence.update', userId, presence });
    }
  }

  /* ---- sending --------------------------------------------------------- */

  private broadcast(event: ServerEvent): void {
    for (const socket of this.sockets()) this.send(socket, event);
  }

  private send(ws: WebSocket, event: ServerEvent): void {
    try {
      ws.send(JSON.stringify(event));
    } catch {
      // A socket that died mid-send is cleaned up by the close handler.
    }
  }
}

/** A socket id that stays unique across hibernation (safe-integer range). */
function randomSocketId(): number {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return (words[0] & 0x1fffff) * 0x100000000 + words[1] + 1;
}
