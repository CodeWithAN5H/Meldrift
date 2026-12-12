import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { StreamPreset } from '@shared/protocol';
import { clampSidebarWidth } from './stream/presentation';

/* --------------------------------------------------------------------------
   Shared model types. These cross the Rust <-> React boundary; every field is
   camelCase on both sides because the Rust structs use serde rename_all.
   -------------------------------------------------------------------------- */

export type Presence = 'online' | 'idle' | 'offline';
export type RoomKind = 'game' | 'voice';
export type ControlMode = 'single' | 'multi';
export type ServerMode = 'local' | 'remote';

export interface Profile {
  id: string;
  displayName: string;
  handle: string;
  avatarColor: string;
  bio: string;
  createdAt: number;
}

export interface Room {
  id: string;
  name: string;
  kind: RoomKind;
  gameTitle: string | null;
  inviteCode: string;
  isOwned: boolean;
  createdAt: number;
  lastActiveAt: number;
}

export interface ServerMember {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  role: ServerRole;
  presence: Presence;
  joinedAt: number;
}

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  kind: ChannelKind;
  position: number;
  createdAt: number;
  unreadCount: number;
  lastMessageAt: number | null;
}

export interface MeldriftServer {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  createdAt: number;
  isOwner: boolean;
  members: ServerMember[];
  channels: Channel[];
}

export interface GroupMember {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  presence: Presence;
  joinedAt: number;
}

export interface Group {
  id: string;
  name: string;
  ownerId: string;
  createdAt: number;
  lastMessageAt: number | null;
  members: GroupMember[];
}

export interface Friend {
  id: string;
  displayName: string;
  handle: string;
  presence: Presence;
  note: string;
  createdAt: number;
}

export type MessageScope = 'room' | 'dm' | 'channel' | 'group';
export type ChannelKind = 'text' | 'voice';
export type ServerRole = 'owner' | 'member';

export interface Message {
  id: string;
  scopeType: MessageScope;
  scopeId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
}

export interface Game {
  id: string;
  title: string;
  exePath: string;
  accent: string;
  lastPlayedAt: number | null;
  createdAt: number;
}

export interface Settings {
  micDeviceId: string;
  speakerDeviceId: string;
  inputVolume: number;
  outputVolume: number;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  pushToTalk: boolean;
  pushToTalkKey: string;
  streamFps: number;
  streamHeight: number;
  /** Default quality preset for the next stream this host starts. */
  streamPreset: StreamPreset;
  controlMode: ControlMode;
  /** Optional user-supplied ICE infrastructure. Empty means "use the server's". */
  voiceStunUrl: string;
  voiceTurnUrl: string;
  voiceTurnUsername: string;
  voiceTurnCredential: string;
  reduceMotion: boolean;
  compactDensity: boolean;
  /** Dark is the default; light re-values the same tokens. */
  theme: 'dark' | 'light';
  /** Subtle synthesised UI cues; never routed through voice or stream audio. */
  uiSounds: boolean;
  /** 0.0 - 1.0. Stored as a percentage integer so it survives sanitising. */
  uiSoundVolume: number;
  desktopNotifications: boolean;
  /** Pauses in-app toasts; the inbox still records events. */
  dnd: boolean;
  /** Room panel state, so the workspace opens the way the player left it. */
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  /** Server channel panel width, separate from the temporary Room sidebar. */
  serverSidebarWidth: number;
  serverSidebarCollapsed: boolean;
  /** Server members panel width, separate from the channel panel. */
  serverMembersWidth: number;
  serverMembersCollapsed: boolean;
  /** Capture the host's system audio alongside the video, when Windows allows. */
  shareSystemAudio: boolean;
  /** Local mode starts the bundled signaling sidecar; remote uses a URL. */
  serverMode: ServerMode;
  /** Persisted address for remote mode. Never used as a localhost fallback. */
  remoteServerUrl: string;
}

export interface Bootstrap {
  profile: Profile | null;
  settings: Settings;
  rooms: Room[];
  friends: Friend[];
  games: Game[];
  messages: Message[];
  /** Connected mode only; local mode has no account-backed Groups. */
  groups?: Group[];
}

export interface AppInfo {
  version: string;
  dataDir: string;
  runtime: 'desktop' | 'web';
}

export const MAX_MESSAGE_LENGTH = 2000;

export const AVATAR_COLORS = [
  '#2ee6c5',
  '#7b61ff',
  '#ff7a96',
  '#34d399',
  '#5b9bd5',
  '#f5b759',
  '#9a86ff',
  '#4fb3d9',
] as const;

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Invite codes are 7 characters, ambiguity-free (no O/0, I/1). */
export function makeInviteCode(): string {
  let out = '';
  for (let i = 0; i < 7; i += 1) {
    out += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
  }
  return out;
}

export function isValidInviteCode(code: string): boolean {
  return /^[A-HJ-NP-Z2-9]{7}$/.test(code.trim().toUpperCase());
}

export function normalizeInviteCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 7);
}

export function defaultSettings(): Settings {
  return {
    micDeviceId: 'default',
    speakerDeviceId: 'default',
    inputVolume: 100,
    outputVolume: 100,
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
    pushToTalk: false,
    pushToTalkKey: 'V',
    streamFps: 30,
    streamHeight: 720,
    streamPreset: 'auto',
    controlMode: 'single',
    voiceStunUrl: '',
    voiceTurnUrl: '',
    voiceTurnUsername: '',
    voiceTurnCredential: '',
    reduceMotion: false,
    compactDensity: false,
    theme: 'dark',
    uiSounds: true,
    uiSoundVolume: 35,
    desktopNotifications: true,
    dnd: false,
    sidebarCollapsed: false,
    sidebarWidth: 232,
    serverSidebarWidth: 232,
    serverSidebarCollapsed: false,
    serverMembersWidth: 232,
    serverMembersCollapsed: false,
    shareSystemAudio: true,
    serverMode: 'local',
    remoteServerUrl: '',
  };
}

/** Clamp persisted settings so a corrupt value can never break the UI. */
export function sanitizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const base = defaultSettings();
  if (!raw) return base;
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.round(v)))
      : fallback;
  const bool = (v: unknown, fallback: boolean) =>
    typeof v === 'boolean' ? v : fallback;
  const text = (v: unknown, max: number, fallback: string) =>
    typeof v === 'string' ? v.slice(0, max) : fallback;
  return {
    micDeviceId: typeof raw.micDeviceId === 'string' ? raw.micDeviceId : base.micDeviceId,
    speakerDeviceId:
      typeof raw.speakerDeviceId === 'string' ? raw.speakerDeviceId : base.speakerDeviceId,
    inputVolume: num(raw.inputVolume, 0, 200, base.inputVolume),
    outputVolume: num(raw.outputVolume, 0, 200, base.outputVolume),
    noiseSuppression: bool(raw.noiseSuppression, base.noiseSuppression),
    echoCancellation: bool(raw.echoCancellation, base.echoCancellation),
    autoGainControl: bool(raw.autoGainControl, base.autoGainControl),
    pushToTalk: bool(raw.pushToTalk, base.pushToTalk),
    pushToTalkKey:
      typeof raw.pushToTalkKey === 'string' && raw.pushToTalkKey.length <= 16
        ? raw.pushToTalkKey
        : base.pushToTalkKey,
    streamFps: num(raw.streamFps, 15, 60, base.streamFps),
    streamHeight: num(raw.streamHeight, 360, 1080, base.streamHeight),
    streamPreset:
      raw.streamPreset === 'smooth' ||
      raw.streamPreset === 'balanced' ||
      raw.streamPreset === 'quality'
        ? raw.streamPreset
        : 'auto',
    controlMode: raw.controlMode === 'multi' ? 'multi' : 'single',
    voiceStunUrl: text(raw.voiceStunUrl, 512, base.voiceStunUrl),
    voiceTurnUrl: text(raw.voiceTurnUrl, 512, base.voiceTurnUrl),
    voiceTurnUsername: text(raw.voiceTurnUsername, 128, base.voiceTurnUsername),
    voiceTurnCredential: text(raw.voiceTurnCredential, 256, base.voiceTurnCredential),
    reduceMotion: bool(raw.reduceMotion, base.reduceMotion),
    compactDensity: bool(raw.compactDensity, base.compactDensity),
    theme: raw.theme === 'light' ? 'light' : 'dark',
    // A saved settings object that predates the sound engine gets silence, so
    // an update does not start playing cues the player never asked for.
    uiSounds:
      typeof raw.uiSounds === 'boolean'
        ? raw.uiSounds
        : Object.keys(raw).length === 0
          ? base.uiSounds
          : false,
    uiSoundVolume: num(raw.uiSoundVolume, 0, 100, base.uiSoundVolume),
    desktopNotifications: bool(raw.desktopNotifications, base.desktopNotifications),
    dnd: bool(raw.dnd, base.dnd),
    sidebarCollapsed: bool(raw.sidebarCollapsed, base.sidebarCollapsed),
    sidebarWidth: clampSidebarWidth(
      typeof raw.sidebarWidth === 'number' ? raw.sidebarWidth : base.sidebarWidth,
    ),
    serverSidebarWidth: clampSidebarWidth(
      typeof raw.serverSidebarWidth === 'number'
        ? raw.serverSidebarWidth
        : base.serverSidebarWidth,
    ),
    serverSidebarCollapsed: bool(
      raw.serverSidebarCollapsed,
      base.serverSidebarCollapsed,
    ),
    serverMembersWidth: clampSidebarWidth(
      typeof raw.serverMembersWidth === 'number'
        ? raw.serverMembersWidth
        : base.serverMembersWidth,
    ),
    serverMembersCollapsed: bool(
      raw.serverMembersCollapsed,
      base.serverMembersCollapsed,
    ),
    shareSystemAudio: bool(raw.shareSystemAudio, base.shareSystemAudio),
    serverMode: raw.serverMode === 'remote' ? 'remote' : 'local',
    remoteServerUrl: text(raw.remoteServerUrl, 512, base.remoteServerUrl),
  };
}

export function sanitizeMessageBody(body: string): string {
  const trimmed = body.replace(/\r\n/g, '\n').trim();
  return trimmed.slice(0, MAX_MESSAGE_LENGTH);
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** Deterministic avatar colour so the same person always looks the same. */
export function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function makeProfile(displayName: string, avatarColor?: string): Profile {
  const name = displayName.trim().slice(0, 32) || 'Player';
  return {
    id: newId(),
    displayName: name,
    handle: name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'player',
    avatarColor: avatarColor ?? colorFor(name),
    bio: '',
    createdAt: Date.now(),
  };
}

/* ---- Small hooks shared by screens ------------------------------------- */

/** Subscribe to a CSS media query without re-rendering the whole tree. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query, setMatches]);
  return matches;
}

/** Closes a floating surface on outside click or Escape. */
export function useDismiss(
  open: boolean,
  onClose: () => void,
): { ref: React.RefObject<HTMLDivElement | null> } {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  return { ref };
}

export type StyleVars = CSSProperties & Record<`--${string}`, string | number>;

export function vars(record: Record<string, string | number>): StyleVars {
  return record as StyleVars;
}

export type WithChildren = { children: ReactNode };
