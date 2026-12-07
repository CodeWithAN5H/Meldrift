import { PROTOCOL_VERSION } from '@shared/protocol';
import type { ServerCapabilitiesView } from '@shared/contract';
import type {
  AuthResponse,
  BootstrapView,
  FriendRequestView,
  FriendView,
  LoginBody,
  MessageScope,
  MessageSearchView,
  MessageView,
  PublicUser,
  RegisterBody,
  RoomView,
  ChannelView,
  ChannelKind,
  GroupInviteView,
  GroupView,
  ServerView,
  VoiceConfigView,
} from '@shared/protocol';

/* --------------------------------------------------------------------------
   Typed HTTP client for the Meldrift signaling service.

   Nothing here touches app state: the network store owns credentials and
   decides what to do with the results. Every failure surfaces as an ApiError
   with a status of 0 for transport problems, so screens can distinguish
   "server said no" from "server could not be reached".
   -------------------------------------------------------------------------- */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const REQUEST_TIMEOUT_MS = 10_000;

export interface StoredSession {
  serverUrl: string;
  token: string;
  user: PublicUser;
}

/** Accepts "host:port", "http://host", trailing slashes and paths. */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new ApiError('Enter your server address', 0);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new ApiError('That does not look like a server address', 0);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ApiError('Use an http:// or https:// address', 0);
  }
  if (!url.hostname) throw new ApiError('Enter your server address', 0);
  url.search = '';
  url.hash = '';
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** Loopback and private LAN addresses may use plain http during setup. */
export function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
  const match = /^172\.(\d{1,3})\./.exec(host);
  return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
}

/**
 * Remote production traffic must be encrypted. Plain http stays available for
 * loopback and private-LAN setup so a self-hosted test server is usable.
 */
export function assertSecureTransport(serverUrl: string): void {
  const url = new URL(serverUrl);
  if (url.protocol === 'http:' && !isLocalOrPrivateHost(url.hostname)) {
    throw new ApiError(
      'Use an https:// address for an internet-reachable server. Plain http is only allowed for localhost and private LAN addresses.',
      0,
    );
  }
}

export function websocketUrl(
  serverUrl: string,
  token: string,
  protocol: number = PROTOCOL_VERSION,
): string {
  const url = new URL(serverUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/ws`;
  url.searchParams.set('token', token);
  // A server that speaks a different protocol version refuses the upgrade
  // with an explicit message instead of dropping frames later.
  url.searchParams.set('protocol', String(protocol));
  return url.toString();
}

async function request<T>(
  serverUrl: string,
  path: string,
  init: { method?: string; token?: string | null; body?: unknown } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.token) headers.authorization = `Bearer ${init.token}`;

    const response = await fetch(`${serverUrl}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const message =
        data && typeof data === 'object' && 'error' in data
          ? String((data as { error: unknown }).error)
          : `The server answered ${response.status}`;
      throw new ApiError(message, response.status);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The server took too long to answer', 0);
    }
    throw new ApiError(
      `Cannot reach ${serverUrl}. Check the address and that the service is running.`,
      0,
    );
  } finally {
    clearTimeout(timer);
  }
}

export const signalingApi = {
  health: (serverUrl: string) =>
    request<{
      ok: boolean;
      protocol: number;
      contract?: number;
      provider?: string;
      name: string;
      version?: string;
      uptimeMs?: number;
    }>(serverUrl, '/api/health'),

  /** Contract handshake: provider, limits and feature flags, before sign-in. */
  capabilities: (serverUrl: string) =>
    request<ServerCapabilitiesView>(serverUrl, '/api/capabilities'),

  register: (serverUrl: string, body: RegisterBody) =>
    request<AuthResponse>(serverUrl, '/api/auth/register', { method: 'POST', body }),

  login: (serverUrl: string, body: LoginBody) =>
    request<AuthResponse>(serverUrl, '/api/auth/login', { method: 'POST', body }),

  logout: (serverUrl: string, token: string) =>
    request<{ ok: boolean }>(serverUrl, '/api/auth/logout', { method: 'POST', token }),

  bootstrap: (serverUrl: string, token: string) =>
    request<BootstrapView>(serverUrl, '/api/bootstrap', { token }),

  voiceConfig: (serverUrl: string, token: string) =>
    request<VoiceConfigView>(serverUrl, '/api/voice/ice', { token }),

  createRoom: (
    serverUrl: string,
    token: string,
    body: { name: string; kind: 'game' | 'voice'; gameTitle?: string | null },
  ) => request<RoomView>(serverUrl, '/api/rooms', { method: 'POST', token, body }),

  createServer: (serverUrl: string, token: string, name: string) =>
    request<ServerView>(serverUrl, '/api/servers', { method: 'POST', token, body: { name } }),

  joinServer: (serverUrl: string, token: string, code: string) =>
    request<ServerView>(serverUrl, '/api/servers/join', {
      method: 'POST',
      token,
      body: { code },
    }),

  leaveServer: (serverUrl: string, token: string, serverId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/servers/${encodeURIComponent(serverId)}/leave`, {
      method: 'POST',
      token,
    }),

  deleteServer: (serverUrl: string, token: string, serverId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/servers/${encodeURIComponent(serverId)}`, {
      method: 'DELETE',
      token,
    }),

  createChannel: (
    serverUrl: string,
    token: string,
    serverId: string,
    body: { name: string; kind: ChannelKind },
  ) =>
    request<ChannelView>(serverUrl, `/api/servers/${encodeURIComponent(serverId)}/channels`, {
      method: 'POST',
      token,
      body,
    }),

  deleteChannel: (serverUrl: string, token: string, serverId: string, channelId: string) =>
    request<{ ok: boolean }>(
      serverUrl,
      `/api/servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}`,
      { method: 'DELETE', token },
    ),

  markChannelRead: (serverUrl: string, token: string, channelId: string) =>
    request<{ ok: boolean; lastReadAt: number }>(
      serverUrl,
      `/api/channels/${encodeURIComponent(channelId)}/read`,
      { method: 'POST', token },
    ),

  createGroup: (serverUrl: string, token: string, name: string) =>
    request<GroupView>(serverUrl, '/api/groups', { method: 'POST', token, body: { name } }),

  joinGroup: (serverUrl: string, token: string, inviteToken: string) =>
    request<GroupView>(serverUrl, '/api/groups/invite', {
      method: 'POST',
      token,
      body: { token: inviteToken },
    }),

  createGroupInvite: (serverUrl: string, token: string, groupId: string) =>
    request<GroupInviteView>(serverUrl, `/api/groups/${encodeURIComponent(groupId)}/invites`, {
      method: 'POST',
      token,
    }),

  leaveGroup: (serverUrl: string, token: string, groupId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/groups/${encodeURIComponent(groupId)}/leave`, {
      method: 'POST',
      token,
    }),

  deleteGroup: (serverUrl: string, token: string, groupId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/groups/${encodeURIComponent(groupId)}`, {
      method: 'DELETE',
      token,
    }),

  joinRoom: (serverUrl: string, token: string, code: string) =>
    request<RoomView>(serverUrl, '/api/rooms/join', { method: 'POST', token, body: { code } }),

  deleteRoom: (serverUrl: string, token: string, roomId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
      token,
    }),

  listMessages: (
    serverUrl: string,
    token: string,
    scopeType: MessageScope,
    scopeId: string,
    limit = 100,
  ) =>
    request<MessageView[]>(
      serverUrl,
      `/api/messages?scopeType=${scopeType}&scopeId=${encodeURIComponent(scopeId)}&limit=${limit}`,
      { token },
    ),

  searchMessages: (serverUrl: string, token: string, query: string, limit = 200) =>
    request<MessageSearchView>(
      serverUrl,
      `/api/search?q=${encodeURIComponent(query)}&limit=${limit}`,
      { token },
    ),

  requestFriend: (serverUrl: string, token: string, username: string) =>
    request<{ pending?: boolean; friend?: FriendView }>(serverUrl, '/api/friends', {
      method: 'POST',
      token,
      body: { username },
    }),

  acceptFriend: (serverUrl: string, token: string, userId: string) =>
    request<{ friend: FriendView | null }>(serverUrl, '/api/friends/accept', {
      method: 'POST',
      token,
      body: { userId },
    }),

  removeFriend: (serverUrl: string, token: string, userId: string) =>
    request<{ ok: boolean }>(serverUrl, `/api/friends/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      token,
    }),

  openConversation: (serverUrl: string, token: string, peerId: string) =>
    request<{ conversationId: string }>(serverUrl, `/api/dm/${encodeURIComponent(peerId)}`, {
      token,
    }),
};

export type PendingRequest = FriendRequestView;
