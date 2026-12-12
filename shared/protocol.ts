/* --------------------------------------------------------------------------
   Wire protocol shared by the Meldrift desktop client and the signaling
   service. Both sides import this file, so a protocol change is a compile
   error on whichever side was not updated.
   -------------------------------------------------------------------------- */

export const PROTOCOL_VERSION = 1;

export type Presence = 'online' | 'idle' | 'offline';
export type RoomKind = 'game' | 'voice';
export type MessageScope = 'room' | 'dm' | 'channel' | 'group';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface RoomMemberView {
  userId: string;
  displayName: string;
  avatarColor: string;
  role: 'host' | 'member';
  presence: Presence;
  joinedAt: number;
}

export interface RoomView {
  id: string;
  name: string;
  kind: RoomKind;
  gameTitle: string | null;
  inviteCode: string;
  ownerId: string;
  createdAt: number;
  lastActiveAt: number;
  members: RoomMemberView[];
}

/* ---- Servers and channels (M5d) ---------------------------------------- */

export type ServerRole = 'owner' | 'member';
export type ChannelKind = 'text' | 'voice';

export interface ServerMemberView {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  role: ServerRole;
  presence: Presence;
  joinedAt: number;
}

export interface ChannelView {
  id: string;
  serverId: string;
  name: string;
  kind: ChannelKind;
  position: number;
  createdAt: number;
  /** Messages after this user's last read marker. */
  unreadCount: number;
  lastMessageAt: number | null;
}

export interface ServerView {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  createdAt: number;
  members: ServerMemberView[];
  channels: ChannelView[];
}

/* ---- Private Groups (M5c) ---------------------------------------------- */

export interface GroupMemberView {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  presence: Presence;
  joinedAt: number;
}

export interface GroupView {
  id: string;
  name: string;
  ownerId: string;
  createdAt: number;
  lastMessageAt: number | null;
  members: GroupMemberView[];
}

export interface GroupInviteView {
  /** Returned once to the owner; only a hash is stored server-side. */
  token: string;
  expiresAt: number;
}

/** Owner-created Group invitations expire after seven days and are single-use. */
export const GROUP_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface FriendView {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  presence: Presence;
  since: number;
}

export interface FriendRequestView {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  createdAt: number;
}

export interface ConversationView {
  id: string;
  peer: PublicUser;
  peerPresence: Presence;
  lastMessageAt: number | null;
}

export interface MessageView {
  id: string;
  scopeType: MessageScope;
  scopeId: string;
  authorId: string;
  authorName: string;
  authorAvatarColor: string;
  body: string;
  createdAt: number;
}

/** One persisted FTS hit. `rank` is FTS5 BM25; lower is more relevant. */
export interface MessageSearchHitView {
  message: MessageView;
  snippet: string;
  rank: number;
}

export interface MessageSearchView {
  engine: 'fts5';
  hits: MessageSearchHitView[];
}

export interface BootstrapView {
  protocol: number;
  user: PublicUser;
  rooms: RoomView[];
  friends: FriendView[];
  requests: FriendRequestView[];
  conversations: ConversationView[];
  servers: ServerView[];
  groups: GroupView[];
}

export interface RegisterBody {
  username: string;
  password: string;
  displayName: string;
  avatarColor?: string;
}

export interface LoginBody {
  username: string;
  password: string;
}

export interface CreateRoomBody {
  name: string;
  kind: RoomKind;
  gameTitle?: string | null;
}

export interface CreateServerBody {
  name: string;
}

export interface CreateChannelBody {
  name: string;
  kind: ChannelKind;
}

export type ClientEvent =
  | { t: 'ping'; ts: number }
  | { t: 'presence.set'; presence: 'online' | 'idle' }
  | { t: 'message.send'; clientId: string; scopeType: MessageScope; scopeId: string; body: string }
  | { t: 'voice.join'; roomId: string }
  | { t: 'voice.leave'; roomId: string }
  | {
      t: 'voice.state';
      roomId: string;
      muted: boolean;
      deafened: boolean;
      speaking: boolean;
      camera: boolean;
    }
  | VoiceSignalEvent
  | { t: 'stream.start'; roomId: string; mode: StreamMode; preset: StreamPreset }
  | { t: 'stream.stop'; roomId: string }
  | { t: 'stream.watch'; roomId: string }
  | { t: 'stream.unwatch'; roomId: string }
  | { t: 'stream.preset'; roomId: string; preset: StreamPreset }
  | { t: 'stream.sync'; roomId: string }
  | StreamSignalEvent
  | ControlClientEvent;

export type ServerEvent =
  | { t: 'ready'; user: PublicUser; presence: Record<string, Presence> }
  | { t: 'message.new'; message: MessageView }
  | { t: 'message.ack'; clientId: string; message: MessageView }
  | { t: 'message.error'; clientId: string; error: string }
  | { t: 'presence.update'; userId: string; presence: Presence }
  | { t: 'room.members'; roomId: string; members: RoomMemberView[] }
  /** Sent to every member after the host deleted the room on the server. */
  | { t: 'room.deleted'; roomId: string; name: string; actorId: string }
  | { t: 'server.members'; serverId: string; members: ServerMemberView[] }
  | { t: 'server.deleted'; serverId: string; name: string; actorId: string }
  | { t: 'channel.created'; serverId: string; channel: ChannelView }
  | { t: 'channel.deleted'; serverId: string; channelId: string; name: string; actorId: string }
  | { t: 'group.members'; groupId: string; members: GroupMemberView[] }
  | { t: 'group.deleted'; groupId: string; name: string; actorId: string }
  | { t: 'friend.update'; friend: FriendView }
  | { t: 'friend.request'; request: FriendRequestView }
  /** The friendship (or a pending request) with `userId` no longer exists. */
  | { t: 'friend.removed'; userId: string }
  | { t: 'pong'; ts: number }
  | { t: 'error'; message: string }
  | { t: 'voice.joined'; roomId: string; selfId: string; participants: VoiceParticipantView[] }
  | { t: 'voice.left'; roomId: string }
  | { t: 'voice.participant.joined'; roomId: string; participant: VoiceParticipantView }
  | { t: 'voice.participant.left'; roomId: string; userId: string }
  | {
      t: 'voice.participant.state';
      roomId: string;
      userId: string;
      muted: boolean;
      deafened: boolean;
      speaking: boolean;
      camera: boolean;
    }
  | { t: 'voice.error'; roomId?: string; error: string }
  | VoiceServerSignalEvent
  | { t: 'stream.started'; session: StreamSessionView }
  | { t: 'stream.stopped'; roomId: string; reason?: string }
  | { t: 'stream.viewers'; roomId: string; viewers: StreamParticipantView[] }
  | { t: 'stream.viewer.joined'; roomId: string; viewer: StreamParticipantView }
  | { t: 'stream.viewer.left'; roomId: string; userId: string }
  | { t: 'stream.error'; roomId?: string; error: string }
  | StreamServerSignalEvent
  | ControlServerEvent;

export interface ApiError {
  error: string;
  code?: string;
}

/* ---- Group size --------------------------------------------------------- */

/**
 * A Room is at most three people, host included. This is a product decision,
 * not a hint: every adapter enforces it on room membership, and voice,
 * spectators and control are bounded by it because they all require
 * membership. Private Groups use the same effective cap so their voice mesh and
 * stream viewer count stay within the tested bounds. Operators can raise the
 * cap in server configuration; `GET /api/capabilities` reports the effective
 * numbers, and those are authoritative over these defaults.
 */
export const ROOM_MAX_MEMBERS = 3;

/* ---- Voice (M3) -------------------------------------------------------- */

/**
 * Room voice is a peer-to-peer mesh: every participant encodes one Opus
 * stream per other participant. Three people is two upstream streams (~40
 * kbps each); a mesh past a handful is the wrong shape without an SFU. The
 * server enforces this cap so clients cannot exceed it.
 */
export const VOICE_MAX_PARTICIPANTS = ROOM_MAX_MEMBERS;
export const VOICE_MAX_SDP_LENGTH = 60_000;
export const VOICE_MAX_CANDIDATE_LENGTH = 2_000;
/** Signaling (SDP + ICE) is chattier than chat, but still bounded. */
export const VOICE_SIGNAL_BURST = 240;
export const VOICE_SIGNAL_WINDOW_MS = 10_000;

export interface VoiceParticipantView {
  userId: string;
  displayName: string;
  avatarColor: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  /** Camera video is opt-in; this is the authenticated participant state. */
  camera: boolean;
  joinedAt: number;
}

export interface VoiceIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface IceServerView {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Returned to signed-in clients only; TURN credentials never go public.
 * `expiresAt` is present when the server minted a short-lived TURN credential;
 * the client refetches before it lapses rather than reusing a dead credential.
 */
export interface VoiceConfigView {
  iceServers: IceServerView[];
  maxParticipants: number;
  expiresAt?: number;
}

export type VoiceSignalEvent =
  | { t: 'voice.offer'; roomId: string; to: string; sdp: string }
  | { t: 'voice.answer'; roomId: string; to: string; sdp: string }
  | { t: 'voice.ice'; roomId: string; to: string; candidate: VoiceIceCandidate };

export type VoiceServerSignalEvent =
  | { t: 'voice.offer'; roomId: string; from: string; sdp: string }
  | { t: 'voice.answer'; roomId: string; from: string; sdp: string }
  | { t: 'voice.ice'; roomId: string; from: string; candidate: VoiceIceCandidate };

/* ---- Game streaming (M4) ----------------------------------------------- */

/**
 * The host sends one video stream to each viewer (a host→viewer mesh), on the
 * same peer-to-peer path as voice but on a separate RTCPeerConnection per
 * viewer. In a three-person group the host has two potential viewers, so two
 * 1080p encodes is the worst case; beyond that an SFU is required.
 */
export const STREAM_MAX_VIEWERS = ROOM_MAX_MEMBERS - 1;
export const STREAM_MAX_SDP_LENGTH = 60_000;
export const STREAM_MAX_CANDIDATE_LENGTH = 2_000;
/** SDP + ICE for every viewer, bounded per socket. */
export const STREAM_SIGNAL_BURST = 300;
export const STREAM_SIGNAL_WINDOW_MS = 10_000;

export type StreamMode = 'window' | 'desktop';
export type StreamPreset = 'auto' | 'smooth' | 'balanced' | 'quality';

export interface StreamParticipantView {
  userId: string;
  displayName: string;
  avatarColor: string;
}

export interface StreamSessionView {
  roomId: string;
  host: StreamParticipantView;
  mode: StreamMode;
  preset: StreamPreset;
  startedAt: number;
  viewers: StreamParticipantView[];
}

export type StreamSignalEvent =
  | { t: 'stream.offer'; roomId: string; to: string; sdp: string }
  | { t: 'stream.answer'; roomId: string; to: string; sdp: string }
  | { t: 'stream.ice'; roomId: string; to: string; candidate: VoiceIceCandidate };

export type StreamServerSignalEvent =
  | { t: 'stream.offer'; roomId: string; from: string; sdp: string }
  | { t: 'stream.answer'; roomId: string; from: string; sdp: string }
  | { t: 'stream.ice'; roomId: string; from: string; candidate: VoiceIceCandidate };

/* ---- Remote control (M5) ----------------------------------------------- */

/**
 * One person can control the host's game at a time. Everyone else may queue;
 * the host approves each grant explicitly, so the queue is a request list,
 * not an automatic baton pass.
 */
export const CONTROL_MAX_QUEUE = ROOM_MAX_MEMBERS - 1;
export const CONTROL_MAX_TARGET_LABEL = 120;
export const CONTROL_MAX_SDP_LENGTH = 60_000;
export const CONTROL_MAX_CANDIDATE_LENGTH = 2_000;
/** Control SDP/ICE is relayed on the authenticated socket, bounded per socket. */
export const CONTROL_SIGNAL_BURST = 160;
export const CONTROL_SIGNAL_WINDOW_MS = 10_000;
/** A grant is only usable for this long; the host re-grants after that. */
export const CONTROL_GRANT_TTL_MS = 12 * 60 * 60 * 1000;

export interface ControlParticipantView {
  userId: string;
  displayName: string;
  avatarColor: string;
}

/**
 * Public control state for a room. It is broadcast to every member, but the
 * grant id and input token are only ever sent to the host and the controller.
 */
export interface ControlSessionView {
  roomId: string;
  host: ControlParticipantView;
  enabled: boolean;
  /** The window the host armed; shown to everyone so consent is explicit. */
  targetLabel: string | null;
  queue: ControlParticipantView[];
  controller: ControlParticipantView | null;
  /** True once the controller's input channel is open and input is flowing. */
  controllerActive: boolean;
  /** When the current grant was made, or when control was enabled. */
  since: number;
}

/** Sent only to the host and the controller. Never included in room state. */
export interface ControlGrantView {
  roomId: string;
  grantId: string;
  token: string;
  hostUserId: string;
  controller: ControlParticipantView;
  targetLabel: string;
  expiresAt: number;
}

export type ControlSignalEvent =
  | { t: 'control.offer'; roomId: string; to: string; grantId: string; sdp: string }
  | { t: 'control.answer'; roomId: string; to: string; grantId: string; sdp: string }
  | {
      t: 'control.ice';
      roomId: string;
      to: string;
      grantId: string;
      candidate: VoiceIceCandidate;
    };

export type ControlServerSignalEvent =
  | { t: 'control.offer'; roomId: string; from: string; grantId: string; sdp: string }
  | { t: 'control.answer'; roomId: string; from: string; grantId: string; sdp: string }
  | {
      t: 'control.ice';
      roomId: string;
      from: string;
      grantId: string;
      candidate: VoiceIceCandidate;
    };

export type ControlClientEvent =
  | { t: 'control.enable'; roomId: string; enabled: boolean; targetLabel?: string | null }
  | { t: 'control.request'; roomId: string }
  | { t: 'control.cancel'; roomId: string }
  | { t: 'control.approve'; roomId: string; userId: string }
  | { t: 'control.reject'; roomId: string; userId: string }
  | { t: 'control.revoke'; roomId: string }
  | { t: 'control.release'; roomId: string }
  | { t: 'control.active'; roomId: string; grantId: string; active: boolean }
  | { t: 'control.sync'; roomId: string }
  | ControlSignalEvent;

export type ControlServerEvent =
  | { t: 'control.state'; session: ControlSessionView }
  | { t: 'control.granted'; grant: ControlGrantView }
  | { t: 'control.revoked'; roomId: string; controllerId: string; reason: string }
  | { t: 'control.error'; roomId?: string; error: string }
  | ControlServerSignalEvent;

export const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_MESSAGE_LENGTH = 2000;
export const INVITE_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{7}$/;

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value);
}

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidPresence(value: unknown): value is Presence {
  return value === 'online' || value === 'idle' || value === 'offline';
}
