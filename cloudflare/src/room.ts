import {
  CONTROL_GRANT_TTL_MS,
  CONTROL_MAX_CANDIDATE_LENGTH,
  CONTROL_MAX_QUEUE,
  CONTROL_MAX_SDP_LENGTH,
  CONTROL_MAX_TARGET_LABEL,
  MAX_MESSAGE_LENGTH,
  STREAM_MAX_CANDIDATE_LENGTH,
  STREAM_MAX_SDP_LENGTH,
  VOICE_MAX_CANDIDATE_LENGTH,
  VOICE_MAX_SDP_LENGTH,
  type ClientEvent,
  type ControlGrantView,
  type ControlSessionView,
  type MessageView,
  type ServerEvent,
  type StreamParticipantView,
  type StreamPreset,
  type StreamSessionView,
  type VoiceParticipantView,
} from '../../shared/protocol';
import { limitsFor, type Env } from './config';
import {
  insertMessage,
  isRoomMember,
  roomAudience,
  roomById,
  type MessageRow,
} from './db';
import { isServerMember, serverAudience, voiceChannelFor } from './servers';
import { groupAudience, groupById, isGroupMember } from './groups';
import {
  emptyRoom,
  randomToken,
  roomIsIdle,
  sendToSession,
  sendToSessions,
  sessionStub,
  STREAM_PRESETS,
  validCandidate,
  type Actor,
  type ControlState,
  type LiveRoom,
  type RoomEventBody,
  type RoomEventResult,
  type StreamState,
  type VoiceMember,
} from './live';

/* --------------------------------------------------------------------------
   RoomHub — one Durable Object per room.

   It owns everything that belongs to a room: the voice roster, the single
   stream session and the single remote-control grant. It holds no sockets;
   every message is delivered to the members' `SessionHub` objects, which own
   the connections. That keeps the socket-count and fan-out cost proportional
   to one room rather than to the whole deployment, and it means a busy room
   can never slow down a different one.

   State is written through to storage only when the room changes (join, leave,
   stream start, control grant), never for SDP/ICE relay, which is stateless.
   -------------------------------------------------------------------------- */

interface Profile {
  displayName: string;
  avatarColor: string;
}

interface StoredState {
  live: LiveRoom;
  profiles: Record<string, Profile>;
}

/** Per-request slot for the single event a client gets back. */
class Reply {
  event: ServerEvent | null = null;
  set(event: ServerEvent): void {
    this.event = event;
  }
}

export class RoomHub implements DurableObject {
  private live: LiveRoom | null = null;
  private profiles = new Map<string, Profile>();
  private counters = { events: 0, signals: 0 };

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  private async ensureLoaded(): Promise<void> {
    if (this.live) return;
    const stored = await this.ctx.storage.get<StoredState>('state');
    this.live = stored?.live ?? emptyRoom();
    // State written before M5c has no socket-scoped control fields; default
    // them rather than treating a reconnected controller as authoritative.
    if (this.live.control) {
      this.live.control.controllerSocketId ??= null;
      this.live.control.queueSockets ??= {};
    }
    this.profiles = new Map(Object.entries(stored?.profiles ?? {}));
  }

  private async persist(): Promise<void> {
    if (!this.live) return;
    if (roomIsIdle(this.live)) {
      await this.ctx.storage.delete('state');
      this.live = emptyRoom();
      this.profiles.clear();
      return;
    }
    const state: StoredState = { live: this.live, profiles: Object.fromEntries(this.profiles) };
    await this.ctx.storage.put('state', state);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (url.pathname === '/event') {
      const body = (await request.json().catch(() => null)) as RoomEventBody | null;
      if (!body?.actor || !body.event) return Response.json({});
      const reply = new Reply();
      await this.dispatch(body.actor, body.event, reply);
      const result: RoomEventResult = reply.event ? { reply: reply.event } : {};
      return Response.json(result);
    }

    if (url.pathname === '/broadcast') {
      const body = (await request.json().catch(() => null)) as {
        event?: ServerEvent;
        excludeUserId?: string;
        members?: string[];
      } | null;
      if (body?.event) {
        const members = body.members ?? (await roomAudience(this.env.DB, this.roomId()));
        await sendToSessions(this.env, members, body.event, body.excludeUserId);
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/socket-closed') {
      const body = (await request.json().catch(() => null)) as {
        userId?: string;
        socketId?: number;
      } | null;
      if (body?.userId && typeof body.socketId === 'number') {
        await this.socketClosed(body.userId, body.socketId);
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/voice-scope-deleted') {
      const live = this.live ?? emptyRoom();
      const roster = live.voice.map((member) => member.participant.userId);
      live.voice = [];
      for (const userId of roster) {
        await this.sendTo(userId, { t: 'voice.left', roomId: this.roomId() });
      }
      await this.persist();
      return Response.json({ ok: true });
    }

    if (url.pathname === '/member-left') {
      const body = (await request.json().catch(() => null)) as {
        userId?: string;
        leaveScope?: boolean;
      } | null;
      const live = this.live;
      if (body?.userId && live) {
        const before = live.voice.length;
        live.voice = live.voice.filter((member) => member.participant.userId !== body.userId);
        if (live.voice.length !== before) {
          await this.sendTo(body.userId, { t: 'voice.left', roomId: this.roomId() });
          await this.broadcast(
            { t: 'voice.participant.left', roomId: this.roomId(), userId: body.userId },
          );
          await this.persist();
        }
        if (body.leaveScope) {
          if (live.stream?.hostUserId === body.userId) {
            await this.endStream('The host left the group');
          } else if (live.stream && live.stream.viewers[body.userId] !== undefined) {
            delete live.stream.viewers[body.userId];
            await this.broadcastViewers();
          }
          if (live.control?.controllerId === body.userId) {
            await this.dropGrant(live.control, 'The controller left the group.');
          }
          if (live.control) {
            const queued = live.control.queue.indexOf(body.userId);
            if (queued !== -1) {
              live.control.queue.splice(queued, 1);
              await this.broadcastControl(live.control);
            }
          }
          await this.persist();
        }
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/group-deleted') {
      const live = this.live ?? emptyRoom();
      const roster = live.voice.map((member) => member.participant.userId);
      live.voice = [];
      for (const userId of roster) {
        await this.sendTo(userId, { t: 'voice.left', roomId: this.roomId() });
      }
      if (live.stream) await this.endStream('The group was deleted');
      if (live.control) await this.endControl('The group was deleted');
      this.live = emptyRoom();
      this.profiles.clear();
      await this.ctx.storage.deleteAll();
      return Response.json({ ok: true });
    }

    if (url.pathname === '/room-deleted') {
      const body = (await request.json().catch(() => null)) as {
        roomId?: string;
        name?: string;
        actorId?: string;
        members?: string[];
      } | null;
      if (body?.roomId) {
        this.live = emptyRoom();
        this.profiles.clear();
        await this.ctx.storage.deleteAll();
        await sendToSessions(this.env, body.members ?? [], {
          t: 'room.deleted',
          roomId: body.roomId,
          name: body.name ?? '',
          actorId: body.actorId ?? '',
        });
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/usage') {
      const live = this.live ?? emptyRoom();
      return Response.json({
        live: {
          voiceMembers: live.voice.length,
          stream: Boolean(live.stream),
          control: Boolean(live.control),
        },
        since: this.counters,
      });
    }

    return new Response('Not found', { status: 404 });
  }

  private roomId(): string {
    // The object name is the room id, so every handler knows its room.
    return this.ctx.id.name ?? '';
  }

  /* ---- fan-out --------------------------------------------------------- */

  private sendTo(userId: string, event: ServerEvent): Promise<void> {
    return sendToSession(this.env, userId, event);
  }

  private async broadcast(event: ServerEvent, excludeUserId?: string): Promise<void> {
    const roomId = this.roomId();
    const channel = await voiceChannelFor(this.env.DB, roomId);
    const audience = channel
      ? await serverAudience(this.env.DB, channel.server_id)
      : (await groupById(this.env.DB, roomId))
        ? await groupAudience(this.env.DB, roomId)
        : await roomAudience(this.env.DB, roomId);
    await sendToSessions(this.env, audience, event, excludeUserId);
  }

  /**
   * True for a Room member, a Group member, or a member of the Server that owns
   * a voice channel. Hosting still requires presence in that voice channel.
   */
  private async isMediaMember(userId: string): Promise<boolean> {
    const id = this.roomId();
    if (await groupById(this.env.DB, id)) return isGroupMember(this.env.DB, id, userId);
    const channel = await voiceChannelFor(this.env.DB, id);
    if (channel) return isServerMember(this.env.DB, channel.server_id, userId);
    return isRoomMember(this.env.DB, id, userId);
  }

  private async isOnline(userId: string): Promise<boolean> {
    try {
      const response = await sessionStub(this.env, userId).fetch('https://session/presence', {
        method: 'POST',
        body: '{}',
      });
      const body = (await response.json()) as { presence?: string };
      return (body.presence ?? 'offline') !== 'offline';
    } catch {
      return false;
    }
  }

  private profileOf(userId: string): Profile {
    return this.profiles.get(userId) ?? { displayName: 'Player', avatarColor: '#7c4df2' };
  }

  private participantView(userId: string): StreamParticipantView {
    const profile = this.profileOf(userId);
    return { userId, displayName: profile.displayName, avatarColor: profile.avatarColor };
  }

  private remember(actor: Actor): void {
    this.profiles.set(actor.userId, {
      displayName: actor.displayName,
      avatarColor: actor.avatarColor,
    });
  }

  /* ---- disconnect ------------------------------------------------------ */

  /**
   * A socket is closed in its session object, which names the rooms to notify.
   * Only the closing socket's own membership is removed, matching the Bun
   * adapter's behaviour for a user with two windows open.
   */
  private async socketClosed(userId: string, socketId: number): Promise<void> {
    const live = this.live;
    if (!live) return;
    const roomId = this.roomId();
    let changed = false;

    if (live.stream && live.stream.hostSocketId === socketId) {
      await this.endStream('The host disconnected');
      changed = true;
    } else if (live.stream && live.stream.viewers[userId] === socketId) {
      delete live.stream.viewers[userId];
      await this.broadcastViewers();
      await this.sendTo(live.stream.hostUserId, {
        t: 'stream.viewer.left',
        roomId,
        userId,
      });
      changed = true;
    }

    const voice = live.voice.find((member) => member.socketId === socketId);
    if (voice) {
      live.voice = live.voice.filter((member) => member.socketId !== socketId);
      await this.broadcast({ t: 'voice.participant.left', roomId, userId });
      changed = true;
    }

    if (live.control) {
      if (live.control.controllerId === userId && live.control.controllerSocketId === socketId) {
        await this.dropGrant(live.control, 'The controller disconnected.');
      }
      if (live.control.queueSockets[userId] === socketId) {
        delete live.control.queueSockets[userId];
        const index = live.control.queue.indexOf(userId);
        if (index !== -1) {
          live.control.queue.splice(index, 1);
          await this.broadcastControl(live.control);
        }
      }
    }

    if (changed) await this.persist();
  }

  /* ---- dispatch -------------------------------------------------------- */

  private async dispatch(actor: Actor, event: ClientEvent, reply: Reply): Promise<void> {
    this.remember(actor);
    this.counters.events += 1;
    const roomId = this.roomId();

    // A grant ages out even when the controller never signals again: input
    // travels over the data channel, not through this object. This sweep keeps
    // the shared state honest; the host client enforces the deadline per frame.
    if (event.t.startsWith('control.')) await this.expireControlGrant();

    switch (event.t) {
      case 'message.send':
        await this.handleMessage(actor, event, reply);
        return;
      case 'voice.join':
        await this.handleVoiceJoin(actor, roomId, reply);
        return;
      case 'voice.leave':
        await this.handleVoiceLeave(actor, roomId, reply);
        return;
      case 'voice.state':
        await this.handleVoiceState(actor, roomId, event, reply);
        return;
      case 'voice.offer':
      case 'voice.answer':
      case 'voice.ice':
        await this.handleVoiceSignal(actor, event, reply);
        return;
      case 'stream.start':
        await this.handleStreamStart(actor, event, reply);
        return;
      case 'stream.stop':
        await this.handleStreamStop(actor, roomId, reply);
        return;
      case 'stream.watch':
        await this.handleStreamWatch(actor, roomId, reply);
        return;
      case 'stream.unwatch':
        await this.handleStreamUnwatch(actor, roomId);
        return;
      case 'stream.preset':
        await this.handleStreamPreset(actor, roomId, event.preset, reply);
        return;
      case 'stream.sync':
        await this.handleStreamSync(actor, roomId, reply);
        return;
      case 'stream.offer':
      case 'stream.answer':
      case 'stream.ice':
        await this.handleStreamSignal(actor, event, reply);
        return;
      case 'control.enable':
        await this.handleControlEnable(actor, event, reply);
        return;
      case 'control.request':
        await this.handleControlRequest(actor, roomId, reply);
        return;
      case 'control.cancel':
        await this.handleControlCancel(actor);
        return;
      case 'control.approve':
        await this.handleControlApprove(actor, event, reply);
        return;
      case 'control.reject':
        await this.handleControlReject(actor, event, reply);
        return;
      case 'control.revoke':
        await this.handleControlRevoke(actor, roomId, reply);
        return;
      case 'control.release':
        await this.handleControlRelease(actor, roomId, reply);
        return;
      case 'control.active':
        await this.handleControlActive(actor, event, reply);
        return;
      case 'control.sync':
        await this.handleControlSync(actor, roomId, reply);
        return;
      case 'control.offer':
      case 'control.answer':
      case 'control.ice':
        await this.handleControlSignal(actor, event, reply);
        return;
      default:
        reply.set({ t: 'error', message: 'Unknown event' });
    }
  }

  /* ---- chat ------------------------------------------------------------ */

  private async handleMessage(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'message.send' }>,
    reply: Reply,
  ): Promise<void> {
    const clientId = String(event.clientId ?? '');
    const body = String(event.body ?? '').trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!body) {
      reply.set({ t: 'message.error', clientId, error: 'Message is empty' });
      return;
    }
    const roomId = this.roomId();
    const isGroup = Boolean(await groupById(this.env.DB, roomId));
    if (event.scopeId !== roomId || event.scopeType !== (isGroup ? 'group' : 'room')) {
      reply.set({ t: 'message.error', clientId, error: 'Unknown scope' });
      return;
    }
    const allowed = isGroup
      ? await isGroupMember(this.env.DB, roomId, actor.userId)
      : await isRoomMember(this.env.DB, roomId, actor.userId);
    if (!allowed) {
      reply.set({ t: 'message.error', clientId, error: 'No access to this conversation' });
      return;
    }

    const now = Date.now();
    const row: MessageRow = {
      id: crypto.randomUUID(),
      scope_type: isGroup ? 'group' : 'room',
      scope_id: roomId,
      author_id: actor.userId,
      body,
      created_at: now,
    };
    await insertMessage(this.env.DB, row, true);
    if (isGroup) {
      await this.env.DB.prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
        .bind(now, roomId)
        .run();
    }

    const message: MessageView = {
      id: row.id,
      scopeType: isGroup ? 'group' : 'room',
      scopeId: roomId,
      authorId: actor.userId,
      authorName: actor.displayName,
      authorAvatarColor: actor.avatarColor,
      body,
      createdAt: now,
    };

    reply.set({ t: 'message.ack', clientId, message });
    await this.broadcast({ t: 'message.new', message }, actor.userId);
  }

  /* ---- voice ----------------------------------------------------------- */

  private async handleVoiceJoin(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const limits = limitsFor(this.env);
    const room = await roomById(this.env.DB, roomId);
    if (room) {
      if (!(await isRoomMember(this.env.DB, roomId, actor.userId))) {
        reply.set({ t: 'voice.error', roomId, error: 'You are not a member of this room' });
        return;
      }
    } else {
      const channel = await voiceChannelFor(this.env.DB, roomId);
      if (channel) {
        if (!(await isServerMember(this.env.DB, channel.server_id, actor.userId))) {
          reply.set({
            t: 'voice.error',
            roomId,
            error: 'You are not a member of this voice channel',
          });
          return;
        }
      } else if (await groupById(this.env.DB, roomId)) {
        if (!(await isGroupMember(this.env.DB, roomId, actor.userId))) {
          reply.set({ t: 'voice.error', roomId, error: 'You are not a member of this group' });
          return;
        }
      } else {
        reply.set({ t: 'voice.error', roomId, error: 'Room not found' });
        return;
      }
    }
    const live = (this.live ??= emptyRoom());

    const existingIndex = live.voice.findIndex(
      (member) => member.participant.userId === actor.userId,
    );
    const existing = existingIndex === -1 ? null : live.voice[existingIndex]!;
    if (!existing && live.voice.length >= limits.maxVoiceParticipants) {
      reply.set({
        t: 'voice.error',
        roomId,
        error: `Voice channels hold ${limits.maxVoiceParticipants} people in this build`,
      });
      return;
    }

    const participant: VoiceParticipantView = existing
      ? { ...existing.participant, camera: existing.participant.camera === true }
      : {
          userId: actor.userId,
          displayName: actor.displayName,
          avatarColor: actor.avatarColor,
          muted: false,
          deafened: false,
          speaking: false,
          camera: false,
          joinedAt: Date.now(),
        };

    const member: VoiceMember = { participant, socketId: actor.socketId };
    if (existingIndex === -1) live.voice.push(member);
    else live.voice[existingIndex] = member;

    const roster = live.voice
      .map((entry) => entry.participant)
      .filter((entry) => entry.userId !== actor.userId);
    reply.set({ t: 'voice.joined', roomId, selfId: actor.userId, participants: roster });

    if (!existing) {
      await this.broadcast({ t: 'voice.participant.joined', roomId, participant }, actor.userId);
    }
    await this.persist();
  }

  private async handleVoiceLeave(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const live = this.live;
    const index = live?.voice.findIndex((member) => member.socketId === actor.socketId) ?? -1;
    if (!live || index === -1) {
      reply.set({ t: 'voice.left', roomId });
      return;
    }
    const userId = live.voice[index]!.participant.userId;
    live.voice.splice(index, 1);
    reply.set({ t: 'voice.left', roomId });
    await this.broadcast({ t: 'voice.participant.left', roomId, userId });
    await this.persist();
  }

  private async handleVoiceState(
    actor: Actor,
    roomId: string,
    event: Extract<ClientEvent, { t: 'voice.state' }>,
    reply: Reply,
  ): Promise<void> {
    const live = this.live;
    const member = live?.voice.find((entry) => entry.socketId === actor.socketId);
    if (!live || !member) {
      reply.set({ t: 'voice.error', roomId, error: 'Join voice first' });
      return;
    }
    member.participant = {
      ...member.participant,
      muted: event.muted === true,
      deafened: event.deafened === true,
      speaking: event.speaking === true,
      camera: event.camera === true,
    };
    await this.broadcast({
      t: 'voice.participant.state',
      roomId,
      userId: member.participant.userId,
      muted: member.participant.muted,
      deafened: member.participant.deafened,
      speaking: member.participant.speaking,
      camera: member.participant.camera,
    });
    await this.persist();
  }

  private async handleVoiceSignal(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'voice.offer' | 'voice.answer' | 'voice.ice' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const to = String(event.to ?? '');
    if (!to || to.length > 64 || to === actor.userId) {
      reply.set({ t: 'voice.error', roomId, error: 'Invalid voice target' });
      return;
    }
    const live = this.live;
    const self = live?.voice.find((entry) => entry.socketId === actor.socketId);
    const target = live?.voice.find((entry) => entry.participant.userId === to);
    if (!self) {
      reply.set({ t: 'voice.error', roomId, error: 'Join voice first' });
      return;
    }
    if (!target) {
      reply.set({ t: 'voice.error', roomId, error: 'That player is not in this voice channel' });
      return;
    }
    this.counters.signals += 1;

    if (event.t === 'voice.ice') {
      if (!validCandidate(event.candidate, VOICE_MAX_CANDIDATE_LENGTH)) {
        reply.set({ t: 'voice.error', roomId, error: 'Invalid ICE candidate' });
        return;
      }
      await this.sendTo(to, {
        t: 'voice.ice',
        roomId,
        from: actor.userId,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
          usernameFragment: event.candidate.usernameFragment ?? null,
        },
      });
      return;
    }

    if (typeof event.sdp !== 'string' || event.sdp.length === 0 || event.sdp.length > VOICE_MAX_SDP_LENGTH) {
      reply.set({ t: 'voice.error', roomId, error: 'Invalid session description' });
      return;
    }
    await this.sendTo(to, { t: event.t, roomId, from: actor.userId, sdp: event.sdp });
  }

  /* ---- streaming ------------------------------------------------------- */

  private streamView(session: StreamState): StreamSessionView {
    return {
      roomId: session.roomId,
      host: this.participantView(session.hostUserId),
      mode: session.mode,
      preset: session.preset,
      startedAt: session.startedAt,
      viewers: Object.keys(session.viewers).map((userId) => this.participantView(userId)),
    };
  }

  private async broadcastViewers(): Promise<void> {
    const session = this.live?.stream;
    if (!session) return;
    const viewers = Object.keys(session.viewers).map((userId) => this.participantView(userId));
    this.rememberProfileFor(session.hostUserId);
    await this.broadcast({ t: 'stream.viewers', roomId: session.roomId, viewers });
  }

  private rememberProfileFor(userId: string): void {
    if (!this.profiles.has(userId)) {
      this.profiles.set(userId, { displayName: 'Player', avatarColor: '#7c4df2' });
    }
  }

  private async endStream(reason: string): Promise<void> {
    const live = this.live;
    if (!live?.stream) return;
    const roomId = live.stream.roomId;
    live.stream = null;
    await this.endControl('The stream stopped, so remote control ended.');
    await this.broadcast({ t: 'stream.stopped', roomId, reason });
    await this.persist();
  }

  private async handleStreamStart(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'stream.start' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const room = await roomById(this.env.DB, roomId);
    const group = room ? null : await groupById(this.env.DB, roomId);
    const channel = room || group ? null : await voiceChannelFor(this.env.DB, roomId);
    if (!room && !group && !channel) {
      reply.set({ t: 'stream.error', roomId, error: 'Room not found' });
      return;
    }
    if (channel) {
      if (!(await isServerMember(this.env.DB, channel.server_id, actor.userId))) {
        reply.set({ t: 'stream.error', roomId, error: 'You are not a member of this server' });
        return;
      }
      if (!this.live?.voice.some((member) => member.participant.userId === actor.userId)) {
        reply.set({ t: 'stream.error', roomId, error: 'Join Server Voice before sharing your screen' });
        return;
      }
    } else if (group) {
      if (!(await isGroupMember(this.env.DB, roomId, actor.userId))) {
        reply.set({ t: 'stream.error', roomId, error: 'You are not a member of this group' });
        return;
      }
      if (!this.live?.voice.some((member) => member.participant.userId === actor.userId)) {
        reply.set({
          t: 'stream.error',
          roomId,
          error: 'Join Group Voice before sharing your screen',
        });
        return;
      }
    } else {
      if (!(await isRoomMember(this.env.DB, roomId, actor.userId))) {
        reply.set({ t: 'stream.error', roomId, error: 'You are not a member of this room' });
        return;
      }
      if (room!.owner_id !== actor.userId) {
        reply.set({ t: 'stream.error', roomId, error: 'Only the host of this room can share a screen' });
        return;
      }
    }
    if (event.mode !== 'window' && event.mode !== 'desktop') {
      reply.set({ t: 'stream.error', roomId, error: 'Unknown capture mode' });
      return;
    }
    if (!STREAM_PRESETS.includes(event.preset)) {
      reply.set({ t: 'stream.error', roomId, error: 'Unknown quality preset' });
      return;
    }

    const live = (this.live ??= emptyRoom());
    if (live.stream) {
      if (live.stream.hostUserId !== actor.userId || live.stream.hostSocketId !== actor.socketId) {
        reply.set({ t: 'stream.error', roomId, error: 'This room is already streaming' });
        return;
      }
      live.stream.mode = event.mode;
      live.stream.preset = event.preset;
      await this.broadcast({ t: 'stream.started', session: this.streamView(live.stream) });
      await this.persist();
      return;
    }

    live.stream = {
      roomId,
      hostUserId: actor.userId,
      hostSocketId: actor.socketId,
      mode: event.mode,
      preset: event.preset,
      startedAt: Date.now(),
      viewers: {},
    };
    await this.broadcast({ t: 'stream.started', session: this.streamView(live.stream) });
    await this.persist();
  }

  private async handleStreamStop(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const session = this.live?.stream;
    if (!session) {
      reply.set({ t: 'stream.error', roomId, error: 'No stream is running in this room' });
      return;
    }
    if (session.hostUserId !== actor.userId || session.hostSocketId !== actor.socketId) {
      reply.set({ t: 'stream.error', roomId, error: 'Only the streaming host can stop this stream' });
      return;
    }
    await this.endStream('Host stopped the stream');
  }

  private async handleStreamWatch(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const limits = limitsFor(this.env);
    const session = this.live?.stream;
    if (!session) {
      reply.set({ t: 'stream.error', roomId, error: 'No stream is running in this room' });
      return;
    }
    if (session.hostUserId === actor.userId) {
      reply.set({ t: 'stream.error', roomId, error: 'You are hosting this stream' });
      return;
    }
    if (!(await this.isMediaMember(actor.userId))) {
      reply.set({ t: 'stream.error', roomId, error: 'You are not a member of this conversation' });
      return;
    }

    const existing = session.viewers[actor.userId];
    if (existing === actor.socketId) {
      reply.set({ t: 'stream.started', session: this.streamView(session) });
      await this.sendTo(session.hostUserId, {
        t: 'stream.viewer.joined',
        roomId,
        viewer: this.participantView(actor.userId),
      });
      return;
    }
    if (existing === undefined && Object.keys(session.viewers).length >= limits.maxStreamViewers) {
      reply.set({
        t: 'stream.error',
        roomId,
        error: `This stream is full (${limits.maxStreamViewers} viewers)`,
      });
      return;
    }

    session.viewers[actor.userId] = actor.socketId;
    reply.set({ t: 'stream.started', session: this.streamView(session) });
    await this.broadcastViewers();
    await this.sendTo(session.hostUserId, {
      t: 'stream.viewer.joined',
      roomId,
      viewer: this.participantView(actor.userId),
    });
    await this.persist();
  }

  private async handleStreamUnwatch(actor: Actor, roomId: string): Promise<void> {
    const session = this.live?.stream;
    if (!session) return;
    if (session.viewers[actor.userId] !== actor.socketId) return;
    delete session.viewers[actor.userId];
    await this.broadcastViewers();
    await this.sendTo(session.hostUserId, {
      t: 'stream.viewer.left',
      roomId,
      userId: actor.userId,
    });
    await this.persist();
  }

  private async handleStreamPreset(
    actor: Actor,
    roomId: string,
    preset: StreamPreset,
    reply: Reply,
  ): Promise<void> {
    const session = this.live?.stream;
    if (!session) {
      reply.set({ t: 'stream.error', roomId, error: 'No stream is running in this room' });
      return;
    }
    if (session.hostUserId !== actor.userId || session.hostSocketId !== actor.socketId) {
      reply.set({ t: 'stream.error', roomId, error: 'Only the streaming host can change quality' });
      return;
    }
    if (!STREAM_PRESETS.includes(preset)) {
      reply.set({ t: 'stream.error', roomId, error: 'Unknown quality preset' });
      return;
    }
    session.preset = preset;
    await this.broadcast({ t: 'stream.started', session: this.streamView(session) });
    await this.persist();
  }

  private async handleStreamSync(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    if (!(await this.isMediaMember(actor.userId))) {
      reply.set({ t: 'stream.error', roomId, error: 'You are not a member of this conversation' });
      return;
    }
    const session = this.live?.stream;
    if (session) reply.set({ t: 'stream.started', session: this.streamView(session) });
    else reply.set({ t: 'stream.stopped', roomId, reason: 'No stream is running' });
  }

  private async handleStreamSignal(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'stream.offer' | 'stream.answer' | 'stream.ice' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const to = String(event.to ?? '');
    if (!to || to.length > 64 || to === actor.userId) {
      reply.set({ t: 'stream.error', roomId, error: 'Invalid stream target' });
      return;
    }
    const session = this.live?.stream;
    if (!session) {
      reply.set({ t: 'stream.error', roomId, error: 'No stream is running in this room' });
      return;
    }
    const isHost = session.hostUserId === actor.userId && session.hostSocketId === actor.socketId;
    const isViewer = session.viewers[actor.userId] === actor.socketId;
    if (!isHost && !isViewer) {
      reply.set({ t: 'stream.error', roomId, error: 'You are not part of this stream' });
      return;
    }
    if (isHost) {
      if (session.viewers[to] === undefined) {
        reply.set({ t: 'stream.error', roomId, error: 'That player is not watching this stream' });
        return;
      }
      if (event.t === 'stream.answer') {
        reply.set({ t: 'stream.error', roomId, error: 'A host does not answer its own stream' });
        return;
      }
    } else {
      if (to !== session.hostUserId) {
        reply.set({ t: 'stream.error', roomId, error: 'Stream signalling must go to the host' });
        return;
      }
      if (event.t === 'stream.offer') {
        reply.set({ t: 'stream.error', roomId, error: 'Only the host can offer a stream' });
        return;
      }
    }
    this.counters.signals += 1;

    if (event.t === 'stream.ice') {
      if (!validCandidate(event.candidate, STREAM_MAX_CANDIDATE_LENGTH)) {
        reply.set({ t: 'stream.error', roomId, error: 'Invalid ICE candidate' });
        return;
      }
      await this.sendTo(to, {
        t: 'stream.ice',
        roomId,
        from: actor.userId,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
          usernameFragment: event.candidate.usernameFragment ?? null,
        },
      });
      return;
    }

    if (typeof event.sdp !== 'string' || event.sdp.length === 0 || event.sdp.length > STREAM_MAX_SDP_LENGTH) {
      reply.set({ t: 'stream.error', roomId, error: 'Invalid session description' });
      return;
    }
    await this.sendTo(to, { t: event.t, roomId, from: actor.userId, sdp: event.sdp });
  }

  /* ---- remote control -------------------------------------------------- */

  private controlView(roomId: string, fallbackHostId = ''): ControlSessionView {
    const session = this.live?.control ?? null;
    const hostId =
      session?.hostUserId ?? this.live?.stream?.hostUserId ?? fallbackHostId;
    return {
      roomId,
      host: this.participantView(hostId),
      enabled: session?.enabled ?? false,
      targetLabel: session?.targetLabel ?? null,
      queue: (session?.queue ?? []).map((userId) => this.participantView(userId)),
      controller: session?.controllerId ? this.participantView(session.controllerId) : null,
      controllerActive: session?.controllerActive ?? false,
      since: session?.since ?? 0,
    };
  }

  private async broadcastControl(session: ControlState): Promise<void> {
    await this.broadcast({
      t: 'control.state',
      session: this.controlView(session.roomId),
    });
  }

  private async dropGrant(session: ControlState, reason: string): Promise<void> {
    const previous = session.controllerId;
    if (previous) {
      await this.broadcast({
        t: 'control.revoked',
        roomId: session.roomId,
        controllerId: previous,
        reason,
      });
    }
    if (session.grantId) {
      session.revoked.push(session.grantId);
      if (session.revoked.length > 32) session.revoked.shift();
    }
    session.controllerId = null;
    session.controllerSocketId = null;
    session.grantId = null;
    session.token = null;
    session.grantExpiresAt = null;
    session.controllerActive = false;
    await this.broadcastControl(session);
  }

  private async endControl(reason: string): Promise<void> {
    const live = this.live;
    const session = live?.control ?? null;
    if (!live || !session) return;
    live.control = null;
    if (session.controllerId) {
      await this.broadcast({
        t: 'control.revoked',
        roomId: session.roomId,
        controllerId: session.controllerId,
        reason,
      });
    }
    await this.broadcast({
      t: 'control.state',
      session: this.controlView(session.roomId, session.hostUserId),
    });
  }

  private controlError(reply: Reply, roomId: string | undefined, error: string): void {
    reply.set({ t: 'control.error', roomId: roomId || undefined, error });
  }

  /** The caller must already be the room host and the streaming host socket. */
  private controlHost(actor: Actor, reply: Reply): ControlState | null {
    const roomId = this.roomId();
    const session = this.live?.control;
    if (!session) {
      this.controlError(reply, roomId, 'Remote control is not enabled in this room');
      return null;
    }
    if (session.hostUserId !== actor.userId || session.hostSocketId !== actor.socketId) {
      this.controlError(reply, roomId, 'Only the streaming host can manage remote control');
      return null;
    }
    return session;
  }

  /** Drops a grant whose deadline passed. Cheap when nothing is active. */
  private async expireControlGrant(): Promise<void> {
    const session = this.live?.control;
    if (!session || !session.grantId) return;
    if (session.grantExpiresAt === null || session.grantExpiresAt > Date.now()) return;
    await this.dropGrant(session, 'The control grant expired.');
    await this.persist();
  }

  private async handleControlEnable(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'control.enable' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const room = await roomById(this.env.DB, roomId);
    const group = room ? null : await groupById(this.env.DB, roomId);
    if (!room && !group && !(await voiceChannelFor(this.env.DB, roomId))) {
      this.controlError(reply, roomId, 'Room not found');
      return;
    }
    if (!(await this.isMediaMember(actor.userId))) {
      this.controlError(reply, roomId, 'You are not a member of this conversation');
      return;
    }
    const stream = this.live?.stream;
    if (!stream || stream.hostUserId !== actor.userId || stream.hostSocketId !== actor.socketId) {
      this.controlError(reply, roomId, 'Start sharing a stream before enabling remote control');
      return;
    }

    const live = (this.live ??= emptyRoom());
    const enabled = event.enabled === true;
    const label = String(event.targetLabel ?? '').trim().slice(0, CONTROL_MAX_TARGET_LABEL) || null;

    if (!enabled) {
      // Ending the session also clears the request queue, so turning control
      // back on never revives requests made before it was switched off.
      await this.endControl('The host turned remote control off.');
      await this.persist();
      return;
    }
    if (!label) {
      this.controlError(reply, roomId, 'Choose the window you are sharing before enabling control');
      return;
    }

    if (!live.control) {
      live.control = {
        roomId,
        hostUserId: actor.userId,
        hostSocketId: actor.socketId,
        enabled: true,
        targetLabel: label,
        queue: [],
        controllerId: null,
        controllerSocketId: null,
        queueSockets: {},
        grantId: null,
        token: null,
        grantExpiresAt: null,
        controllerActive: false,
        since: Date.now(),
        revoked: [],
      };
    } else {
      live.control.enabled = true;
      live.control.hostSocketId = actor.socketId;
      if (live.control.targetLabel !== label && live.control.controllerId) {
        // Moving the consent boundary to another window must not silently
        // extend the current controller's reach. Same rule as the Bun adapter.
        await this.dropGrant(live.control, 'The host changed the controlled window.');
      }
      live.control.targetLabel = label;
    }
    await this.broadcastControl(live.control);
    await this.persist();
  }

  private async handleControlRequest(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const session = this.live?.control;
    if (!session || !session.enabled) {
      this.controlError(reply, roomId, 'Remote control is not enabled in this room');
      return;
    }
    if (session.hostUserId === actor.userId) {
      this.controlError(reply, roomId, 'You are hosting this stream');
      return;
    }
    if (!(await this.isMediaMember(actor.userId))) {
      this.controlError(reply, roomId, 'You are not a member of this conversation');
      return;
    }
    if (session.controllerId === actor.userId) {
      this.controlError(reply, roomId, 'You already have control');
      return;
    }
    if (session.queue.includes(actor.userId)) {
      session.queueSockets[actor.userId] = actor.socketId;
      reply.set({ t: 'control.state', session: this.controlView(roomId) });
      return;
    }
    if (session.queue.length >= CONTROL_MAX_QUEUE) {
      this.controlError(reply, roomId, `The control queue is full (${CONTROL_MAX_QUEUE})`);
      return;
    }
    session.queue.push(actor.userId);
    session.queueSockets[actor.userId] = actor.socketId;
    await this.broadcastControl(session);
    await this.persist();
  }

  private async handleControlCancel(actor: Actor): Promise<void> {
    const session = this.live?.control;
    if (!session) {
      return;
    }
    const index = session.queue.indexOf(actor.userId);
    if (index === -1) return;
    session.queue.splice(index, 1);
    delete session.queueSockets[actor.userId];
    await this.broadcastControl(session);
    await this.persist();
  }

  private async handleControlApprove(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'control.approve' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const session = this.controlHost(actor, reply);
    if (!session) return;
    const targetId = String(event.userId ?? '');
    if (!session.queue.includes(targetId)) {
      this.controlError(reply, roomId, 'That player is not waiting for control');
      return;
    }
    if (!(await this.isMediaMember(targetId))) {
      this.controlError(reply, roomId, 'That player is not in this conversation');
      return;
    }
    if (!(await this.isOnline(targetId))) {
      this.controlError(reply, roomId, 'That player is offline');
      return;
    }

    const target = this.participantView(targetId);
    if (session.controllerId && session.controllerId !== targetId) {
      await this.dropGrant(session, `${target.displayName} was given control by the host.`);
    }
    session.queue = session.queue.filter((userId) => userId !== targetId);
    const controllerSocketId = session.queueSockets[targetId] ?? null;
    delete session.queueSockets[targetId];

    const grant: ControlGrantView = {
      roomId,
      grantId: crypto.randomUUID(),
      token: randomToken(),
      hostUserId: session.hostUserId,
      controller: target,
      targetLabel: session.targetLabel ?? 'The shared window',
      expiresAt: Date.now() + CONTROL_GRANT_TTL_MS,
    };
    session.controllerId = targetId;
    session.controllerSocketId = controllerSocketId;
    session.grantId = grant.grantId;
    session.token = grant.token;
    session.grantExpiresAt = grant.expiresAt;
    session.controllerActive = false;
    session.since = Date.now();

    reply.set({ t: 'control.granted', grant });
    await this.sendTo(targetId, { t: 'control.granted', grant });
    await this.broadcastControl(session);
    await this.persist();
  }

  private async handleControlReject(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'control.reject' }>,
    reply: Reply,
  ): Promise<void> {
    const session = this.controlHost(actor, reply);
    if (!session) return;
    const roomId = this.roomId();
    const targetId = String(event.userId ?? '');
    const index = session.queue.indexOf(targetId);
    if (index === -1) {
      this.controlError(reply, roomId, 'That player is not waiting for control');
      return;
    }
    session.queue.splice(index, 1);
    delete session.queueSockets[targetId];
    await this.broadcastControl(session);
    await this.persist();
  }

  private async handleControlRevoke(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const session = this.controlHost(actor, reply);
    if (!session) return;
    if (!session.controllerId) {
      this.controlError(reply, roomId, 'Nobody is controlling the game right now');
      return;
    }
    await this.dropGrant(session, 'The host revoked control.');
    await this.persist();
  }

  private async handleControlRelease(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    const session = this.live?.control;
    if (!session || session.controllerId !== actor.userId) {
      this.controlError(reply, roomId, 'You do not have control');
      return;
    }
    await this.dropGrant(session, 'The controller released control.');
    await this.persist();
  }

  private async handleControlActive(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'control.active' }>,
    reply: Reply,
  ): Promise<void> {
    const session = this.controlHost(actor, reply);
    if (!session) return;
    if (!session.grantId || !session.controllerId) return;
    if (String(event.grantId ?? '') !== session.grantId) {
      this.controlError(reply, this.roomId(), 'That control grant is no longer active');
      return;
    }
    session.controllerActive = event.active === true;
    await this.broadcastControl(session);
    await this.persist();
  }

  private async handleControlSync(actor: Actor, roomId: string, reply: Reply): Promise<void> {
    if (!(await this.isMediaMember(actor.userId))) {
      this.controlError(reply, roomId, 'You are not a member of this conversation');
      return;
    }
    reply.set({ t: 'control.state', session: this.controlView(roomId) });
  }

  private async handleControlSignal(
    actor: Actor,
    event: Extract<ClientEvent, { t: 'control.offer' | 'control.answer' | 'control.ice' }>,
    reply: Reply,
  ): Promise<void> {
    const roomId = this.roomId();
    const to = String(event.to ?? '');
    const grantId = String(event.grantId ?? '');
    if (!to || to.length > 64 || to === actor.userId || !grantId || grantId.length > 64) {
      this.controlError(reply, roomId, 'Invalid control target');
      return;
    }
    const session = this.live?.control;
    if (!session || !session.controllerId || !session.grantId) {
      this.controlError(reply, roomId, 'No control session is active');
      return;
    }
    if (session.revoked.includes(grantId) || grantId !== session.grantId) {
      this.controlError(reply, roomId, 'That control grant is stale');
      return;
    }
    if (session.grantExpiresAt !== null && session.grantExpiresAt < Date.now()) {
      await this.dropGrant(session, 'The control grant expired.');
      return;
    }

    const isHost = session.hostUserId === actor.userId && session.hostSocketId === actor.socketId;
    const isController = session.controllerId === actor.userId;
    if (!isHost && !isController) {
      this.controlError(reply, roomId, 'You are not part of this control session');
      return;
    }
    if (isHost) {
      if (to !== session.controllerId) {
        this.controlError(reply, roomId, 'Signalling must go to the current controller');
        return;
      }
      if (event.t === 'control.offer') {
        this.controlError(reply, roomId, 'The controller offers the input channel');
        return;
      }
    } else {
      if (to !== session.hostUserId) {
        this.controlError(reply, roomId, 'Signalling must go to the host');
        return;
      }
      if (event.t === 'control.answer') {
        this.controlError(reply, roomId, 'The host answers the input channel');
        return;
      }
    }
    this.counters.signals += 1;

    if (event.t === 'control.ice') {
      if (!validCandidate(event.candidate, CONTROL_MAX_CANDIDATE_LENGTH)) {
        this.controlError(reply, roomId, 'Invalid ICE candidate');
        return;
      }
      await this.sendTo(to, {
        t: 'control.ice',
        roomId,
        from: actor.userId,
        grantId,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
          usernameFragment: event.candidate.usernameFragment ?? null,
        },
      });
      return;
    }

    if (typeof event.sdp !== 'string' || event.sdp.length === 0 || event.sdp.length > CONTROL_MAX_SDP_LENGTH) {
      this.controlError(reply, roomId, 'Invalid session description');
      return;
    }
    await this.sendTo(to, { t: event.t, roomId, from: actor.userId, grantId, sdp: event.sdp });
  }
}
