import {
  MAX_MESSAGE_LENGTH,
  type ClientEvent,
  type ServerEvent,
  type StreamMode,
  type StreamPreset,
  type VoiceIceCandidate,
  type VoiceParticipantView,
} from '../../shared/protocol';
import type { Env } from './config';

/* --------------------------------------------------------------------------
   Shared pieces of the Cloudflare real-time layer.

   There are two Durable Object classes and this file is the seam between them:

   - `RoomHub` (one per room) owns room-scoped live state: who is in voice, the
     single stream session and the single control grant.
   - `SessionHub` (one per user) owns that user's sockets, presence and direct
     messages. It forwards room-scoped events to the right `RoomHub`.

   A socket never lives in more than one object, and no object coordinates every
   room, which is the point of the split.
   -------------------------------------------------------------------------- */

export interface Actor {
  userId: string;
  /** Identifies the sending socket, so a stale one cannot own a newer membership. */
  socketId: number;
  displayName: string;
  avatarColor: string;
}

export interface VoiceMember {
  participant: VoiceParticipantView;
  socketId: number;
}

export interface StreamState {
  roomId: string;
  hostUserId: string;
  hostSocketId: number;
  mode: StreamMode;
  preset: StreamPreset;
  startedAt: number;
  viewers: Record<string, number>;
}

export interface ControlState {
  roomId: string;
  hostUserId: string;
  hostSocketId: number;
  enabled: boolean;
  targetLabel: string | null;
  queue: string[];
  controllerId: string | null;
  /** Which socket was given control; a stale window must not revoke it. */
  controllerSocketId: number | null;
  /** Socket that asked for each queued user, so a stale cancel is ignored. */
  queueSockets: Record<string, number>;
  grantId: string | null;
  token: string | null;
  grantExpiresAt: number | null;
  controllerActive: boolean;
  since: number;
  revoked: string[];
}

export interface LiveRoom {
  voice: VoiceMember[];
  stream: StreamState | null;
  control: ControlState | null;
}

export function emptyRoom(): LiveRoom {
  return { voice: [], stream: null, control: null };
}

export function roomIsIdle(live: LiveRoom): boolean {
  return live.voice.length === 0 && !live.stream && !live.control;
}

export const STREAM_PRESETS: readonly StreamPreset[] = ['auto', 'smooth', 'balanced', 'quality'];

/** 192 bits of CSPRNG output; the input channel checks this before injecting. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function validCandidate(candidate: unknown, maxLength: number): candidate is VoiceIceCandidate {
  if (!candidate || typeof candidate !== 'object') return false;
  const record = candidate as VoiceIceCandidate;
  if (typeof record.candidate !== 'string' || record.candidate.length > maxLength) return false;
  if (record.sdpMid != null && typeof record.sdpMid !== 'string') return false;
  if (record.sdpMLineIndex != null && typeof record.sdpMLineIndex !== 'number') return false;
  return true;
}

/** Everything a client may send that belongs to one room. */
export const ROOM_SCOPED_EVENTS: ReadonlySet<string> = new Set([
  'voice.join',
  'voice.leave',
  'voice.state',
  'voice.offer',
  'voice.answer',
  'voice.ice',
  'stream.start',
  'stream.stop',
  'stream.watch',
  'stream.unwatch',
  'stream.preset',
  'stream.sync',
  'stream.offer',
  'stream.answer',
  'stream.ice',
  'control.enable',
  'control.request',
  'control.cancel',
  'control.approve',
  'control.reject',
  'control.revoke',
  'control.release',
  'control.active',
  'control.sync',
  'control.offer',
  'control.answer',
  'control.ice',
]);

export function roomIdOf(event: ClientEvent): string {
  return String((event as { roomId?: unknown }).roomId ?? '');
}

/** A room event forwarded from a session object to the room's object. */
export interface RoomEventBody {
  actor: Actor;
  event: ClientEvent;
}

/** `RoomHub` answers with at most one event for the sender. */
export interface RoomEventResult {
  reply?: ServerEvent;
}

export function sessionStub(env: Env, userId: string): DurableObjectStub {
  return env.SESSIONS.get(env.SESSIONS.idFromName(userId));
}

export function roomStub(env: Env, roomId: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

/** Delivers one event to every socket of one user. */
export async function sendToSession(env: Env, userId: string, event: ServerEvent): Promise<void> {
  await sessionStub(env, userId)
    .fetch('https://session/broadcast', {
      method: 'POST',
      body: JSON.stringify({ event }),
    })
    .catch(() => undefined);
}

/**
 * Fan-out to a room's members. Sent in parallel because every delivery is one
 * object hop: with the three-person cap that is at most two concurrent calls,
 * and serialising them only adds latency to the sender's next event.
 */
export async function sendToSessions(
  env: Env,
  userIds: string[],
  event: ServerEvent,
  excludeUserId?: string,
): Promise<void> {
  await Promise.all(
    userIds
      .filter((userId) => userId !== excludeUserId)
      .map((userId) => sendToSession(env, userId, event)),
  );
}

export const MAX_CHAT_BODY = MAX_MESSAGE_LENGTH;
