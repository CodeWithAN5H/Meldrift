import { create } from 'zustand';
import type {
  BootstrapView,
  FriendRequestView,
  IceServerView,
  MessageView,
  Presence,
  PublicUser,
  RoomMemberView,
  ServerEvent,
} from '@shared/protocol';
import { isProtocolCompatible, protocolMismatchMessage, type ServerCapabilitiesView } from '@shared/contract';
import { port } from '@/lib/ipc';
import { useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { colorFor } from '@/lib/model';
import {
  ApiError,
  assertSecureTransport,
  normalizeServerUrl,
  signalingApi,
  websocketUrl,
  type StoredSession,
} from '@/lib/net/api';
import { resolveSessionServer } from '@/lib/signaling';
import { useSignaling } from './signaling';
import { RealtimeConnection, type SocketStatus } from '@/lib/net/realtime';
import { toChannel, toFriend, toGroup, toMessage, toProfile, toRoom, toServer, toServerMember } from '@/lib/net/map';
import { setRemoteAdapter, type RemoteAdapter } from '@/lib/net/hub';
import { setVoiceTransport } from '@/lib/voice/transport';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { useNotifications } from './notifications';

/* --------------------------------------------------------------------------
   Connected mode.

   Signed out, the app is local-only. Signed in, this store owns credentials,
   the socket and presence, and mirrors server rooms/friends/messages into the
   same workspace store the screens already read. Local data is never deleted
   when you sign in or out; it is simply not the source of truth while online.
   -------------------------------------------------------------------------- */

export type NetworkStatus = 'signed-out' | 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface AuthResult {
  ok: boolean;
  error?: string;
}

interface NetworkState {
  status: NetworkStatus;
  serverUrl: string;
  /** What the connected server promised; null until a contract handshake ran. */
  capabilities: ServerCapabilitiesView | null;
  user: PublicUser | null;
  error: string | null;
  busy: boolean;
  requests: FriendRequestView[];
  presence: Record<string, Presence>;
  members: Record<string, RoomMemberView[]>;
  initialize: () => Promise<void>;
  signIn: (input: { serverUrl: string; username: string; password: string }) => Promise<AuthResult>;
  signUp: (input: {
    serverUrl: string;
    username: string;
    password: string;
    displayName: string;
  }) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  retry: () => void;
  sendFriendRequest: (username: string) => Promise<AuthResult>;
  acceptRequest: (userId: string) => Promise<void>;
  declineRequest: (userId: string) => Promise<void>;
}

let socket: RealtimeConnection | null = null;
let token: string | null = null;
let initializing = false;
let activeServer = '';
let iceServers: IceServerView[] = [];
let iceTimer: ReturnType<typeof setTimeout> | null = null;
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probing = false;
/** peerId → conversationId, so DMs keep using the friend id as their scope. */
const conversations = new Map<string, string>();
const peersByConversation = new Map<string, string>();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}

function requireToken(): string {
  if (!token) throw new Error('Sign in first');
  return token;
}

export const useNetwork = create<NetworkState>((set, get) => ({
  status: 'signed-out',
  serverUrl: '',
  capabilities: null,
  user: null,
  error: null,
  busy: false,
  requests: [],
  presence: {},
  members: {},

  initialize: async () => {
    if (initializing || get().status !== 'signed-out' || token) return;
    initializing = true;
    try {
      let stored: StoredSession | null = null;
      try {
        stored = await port.loadSession();
      } catch {
        stored = null;
      }
      if (!stored) return;

      // A stored session may point at the old fixed loopback port. Local mode
      // rebinds it to the port the managed sidecar actually chose; remote mode
      // keeps the configured URL untouched.
      const signaling = useSignaling.getState().status;
      const serverUrl = resolveSessionServer(
        stored.serverUrl,
        useWorkspace.getState().settings.serverMode,
        signaling.state === 'ready' ? signaling.url : null,
      );
      stored = { ...stored, serverUrl };

      set({ serverUrl, user: stored.user, status: 'connecting' });
      await establish(serverUrl, stored.token, stored.user);
    } finally {
      initializing = false;
    }
  },

  signIn: async (input) => {
    set({ busy: true, error: null });
    try {
      const serverUrl = normalizeServerUrl(input.serverUrl);
      assertSecureTransport(serverUrl);
      const auth = await signalingApi.login(serverUrl, {
        username: input.username.trim(),
        password: input.password,
      });
      set({ serverUrl, user: auth.user });
      await establish(serverUrl, auth.token, auth.user);
      if (get().status === 'offline') {
        return { ok: false, error: get().error ?? 'Signed in, but the live channel did not open.' };
      }
      return { ok: true };
    } catch (error) {
      const message = messageOf(error);
      set({ error: message, status: 'signed-out' });
      return { ok: false, error: message };
    } finally {
      set({ busy: false });
    }
  },

  signUp: async (input) => {
    set({ busy: true, error: null });
    try {
      const serverUrl = normalizeServerUrl(input.serverUrl);
      assertSecureTransport(serverUrl);
      const localProfile = useWorkspace.getState().profile;
      const auth = await signalingApi.register(serverUrl, {
        username: input.username.trim(),
        password: input.password,
        displayName: input.displayName.trim() || input.username.trim(),
        avatarColor: localProfile?.avatarColor ?? colorFor(input.username.trim()),
      });
      set({ serverUrl, user: auth.user });
      await establish(serverUrl, auth.token, auth.user);
      if (get().status === 'offline') {
        return { ok: false, error: get().error ?? 'Account created, but the live channel did not open.' };
      }
      return { ok: true };
    } catch (error) {
      const message = messageOf(error);
      set({ error: message, status: 'signed-out' });
      return { ok: false, error: message };
    } finally {
      set({ busy: false });
    }
  },

  signOut: async () => {
    const currentToken = token;
    const currentServer = activeServer;
    // Voice, screen capture and remote control must stop before the session
    // goes away. Rust also releases every held key on sign-out.
    useVoiceRoom.getState().leave();
    useStreamRoom.getState().reset();
    useControlRoom.getState().reset();
    stopSocket();
    clearInternal();
    useNotifications.getState().clear();
    set({
      status: 'signed-out',
      user: null,
      capabilities: null,
      requests: [],
      presence: {},
      members: {},
      error: null,
      busy: false,
    });
    if (currentToken && currentServer) {
      void signalingApi.logout(currentServer, currentToken).catch(() => undefined);
    }
    try {
      await port.saveSession(null);
    } catch {
      // A failed session clear still leaves the in-memory session gone.
    }
    // Put the local workspace back on screen.
    await useWorkspace.getState().init();
  },

  retry: () => {
    if (token && activeServer) void establish(activeServer, token, get().user ?? undefined);
  },

  sendFriendRequest: async (username) => {
    if (!token) return { ok: false, error: 'Sign in to add friends online' };
    try {
      const result = await signalingApi.requestFriend(activeServer, requireToken(), username.trim());
      if (result.friend) {
        useWorkspace.getState().upsertFriend(toFriend(result.friend));
        return { ok: true };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  },

  acceptRequest: async (userId) => {
    try {
      const result = await signalingApi.acceptFriend(activeServer, requireToken(), userId);
      if (result.friend) useWorkspace.getState().upsertFriend(toFriend(result.friend));
      set((state) => ({ requests: state.requests.filter((request) => request.userId !== userId) }));
      useNotifications.getState().removeRequest(userId);
    } catch (error) {
      useUi.getState().pushToast(messageOf(error), 'error');
    }
  },

  declineRequest: async (userId) => {
    try {
      await signalingApi.removeFriend(activeServer, requireToken(), userId);
      set((state) => ({ requests: state.requests.filter((request) => request.userId !== userId) }));
      useNotifications.getState().removeRequest(userId);
    } catch (error) {
      useUi.getState().pushToast(messageOf(error), 'error');
    }
  },
}));

/* ---- Connection lifecycle ---------------------------------------------- */

function stopSocket(): void {
  stopSessionProbe();
  if (socket) socket.stop();
  socket = null;
}

/**
 * A rejected token cannot be repaired by reconnecting: the WebSocket handshake
 * simply returns 401 again. While the channel is retrying, ask the HTTP API on
 * a slow cadence whether this session still exists, so an expired or revoked
 * session ends in a sign-in prompt instead of an endless "Reconnecting…".
 */
function startSessionProbe(): void {
  if (probeTimer || probing || !token || !activeServer || !socket) return;
  probeTimer = setTimeout(async () => {
    probeTimer = null;
    if (!token || !activeServer || !socket) return;
    probing = true;
    try {
      await signalingApi.bootstrap(activeServer, token);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        probing = false;
        await expireSession();
        return;
      }
    } finally {
      probing = false;
    }
    if (token && socket && useNetwork.getState().status !== 'online') startSessionProbe();
  }, 15_000);
}

function stopSessionProbe(): void {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
}

async function expireSession(): Promise<void> {
  // Same teardown as signing out: live media and control must stop, and the
  // server's rooms and friends must not stay on screen backed by the local DB.
  useVoiceRoom.getState().leave();
  useStreamRoom.getState().reset();
  useControlRoom.getState().reset();
  stopSocket();
  clearInternal();
  useNotifications.getState().clear();
  useNetwork.setState({
    status: 'signed-out',
    user: null,
    capabilities: null,
    error: 'Your session expired. Sign in again.',
    requests: [],
    presence: {},
    members: {},
  });
  try {
    await port.saveSession(null);
  } catch {
    // Nothing else to clear.
  }
  await useWorkspace.getState().init();
}

function clearInternal(): void {
  setRemoteAdapter(null);
  setVoiceTransport(null);
  if (iceTimer) clearTimeout(iceTimer);
  iceTimer = null;
  token = null;
  activeServer = '';
  iceServers = [];
  conversations.clear();
  peersByConversation.clear();
}

/** Voice sends through the same socket as chat; it never opens its own. */
function installVoiceTransport(selfId: string): void {
  setVoiceTransport({
    selfId,
    iceServers,
    send: (event) => socket?.send(event) ?? false,
  });
}

/**
 * ICE configuration is fetched while signed in and refreshed before a
 * short-lived TURN credential expires. Peers that already exist keep the
 * configuration they were created with; the next connection (reconnect, new
 * participant) uses the fresh one, so an expired credential cannot be reused.
 */
async function loadIce(serverUrl: string, authToken: string, selfId: string): Promise<void> {
  try {
    const config = await signalingApi.voiceConfig(serverUrl, authToken);
    iceServers = config.iceServers;
    installVoiceTransport(selfId);
    if (iceTimer) clearTimeout(iceTimer);
    iceTimer = null;
    if (config.expiresAt) {
      const delay = Math.max(30_000, config.expiresAt - Date.now() - 120_000);
      iceTimer = setTimeout(() => {
        iceTimer = null;
        if (token && activeServer) void loadIce(activeServer, token, selfId);
      }, delay);
    }
  } catch {
    // A server without ICE configuration still works on a LAN.
    iceServers = [];
    installVoiceTransport(selfId);
  }
}

async function establish(serverUrl: string, authToken: string, hintUser?: PublicUser): Promise<void> {
  // Also covers a session stored by an older build: never send a bearer token
  // to a public plain-http server. Loopback and private LAN remain allowed.
  assertSecureTransport(serverUrl);
  token = authToken;
  activeServer = serverUrl;
  useNetwork.setState({ error: null, status: 'connecting', serverUrl, user: hintUser ?? null });

  try {
    // Contract handshake first: a server on another protocol version is
    // reported plainly instead of failing later in an obscure way.
    const capabilities = await signalingApi.capabilities(serverUrl);
    if (!isProtocolCompatible(capabilities.protocol)) {
      throw new ApiError(protocolMismatchMessage(capabilities.protocol), 0);
    }
    useNetwork.setState({ capabilities });

    const data = await signalingApi.bootstrap(serverUrl, authToken);
    applyBootstrap(data);
    connectSocket(serverUrl, authToken);
    setRemoteAdapter(makeAdapter(serverUrl, data.user.id));
    useNetwork.setState({ user: data.user, status: 'connecting' });
    installVoiceTransport(data.user.id);
    // ICE configuration is optional: voice still works on a LAN without STUN.
    void loadIce(serverUrl, authToken, data.user.id);
    try {
      await port.saveSession({ serverUrl, token: authToken, user: data.user });
    } catch {
      // The session still works for this run; it just will not survive a restart.
    }
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      await expireSession();
      return;
    }
    useNetwork.setState({ status: 'offline', error: messageOf(error) });
  }
}

let socketWasReady = false;
let resyncing = false;

async function resyncAfterReconnect(): Promise<void> {
  if (resyncing || !token || !activeServer) return;
  resyncing = true;
  const server = activeServer;
  const authToken = token;
  try {
    const data = await signalingApi.bootstrap(server, authToken);
    // Signed out or switched server while the request was in flight.
    if (token !== authToken || activeServer !== server) return;
    applyBootstrap(data);
  } catch {
    // The next reconnect tries again; the session probe handles expiry.
  } finally {
    resyncing = false;
  }
}

function connectSocket(serverUrl: string, authToken: string): void {
  stopSocket();
  socketWasReady = false;
  socket = new RealtimeConnection(websocketUrl(serverUrl, authToken), {
    onStatus: (status: SocketStatus) => {
      const mapped: NetworkStatus =
        status === 'online'
          ? 'online'
          : status === 'connecting'
            ? 'connecting'
            : status === 'reconnecting'
              ? 'reconnecting'
              : 'offline';
      const current = useNetwork.getState();
      if (mapped === 'offline' && current.status === 'signed-out') return;
      if (mapped === 'online') stopSessionProbe();
      else if (mapped === 'reconnecting') startSessionProbe();
      useNetwork.setState({ status: mapped });
      useVoiceRoom.getState().onConnection(mapped);
      useStreamRoom.getState().onConnection(mapped);
      useControlRoom.getState().onConnection(mapped);
    },
    onEvent: handleEvent,
  });
  socket.start();
}

function handleEvent(event: ServerEvent): void {
  switch (event.t) {
    case 'ready': {
      useNetwork.setState({ status: 'online', error: null, presence: event.presence });
      useWorkspace.getState().applyPresence(event.presence);
      // The server only delivers live events to connected sockets. After a
      // reconnect, reload everything so messages, requests, deletions and
      // member changes from the gap appear (open chats reload too).
      if (socketWasReady) void resyncAfterReconnect();
      socketWasReady = true;
      return;
    }
    case 'message.new': {
      const isDm = event.message.scopeType === 'dm';
      const isChannel = event.message.scopeType === 'channel';
      const isGroup = event.message.scopeType === 'group';
      let scopeId = isDm ? peersByConversation.get(event.message.scopeId) : event.message.scopeId;
      if (!scopeId && isDm && event.message.authorId !== useNetwork.getState().user?.id) {
        // The first message of a brand-new conversation: the author is the
        // peer. Without this the very first DM was silently dropped.
        scopeId = event.message.authorId;
        conversations.set(scopeId, event.message.scopeId);
        peersByConversation.set(event.message.scopeId, scopeId);
      }
      if (!scopeId) return;
      useWorkspace.getState().appendRemoteMessage(toMessage(event.message, scopeId));
      if (isChannel) {
        const view = useUi.getState().view;
        if (view.kind === 'server' && view.channelId === scopeId) {
          void useWorkspace.getState().markChannelRead(scopeId);
        }
      }
      recordMessage(event.message, scopeId, isDm, isChannel, isGroup);
      return;
    }
    case 'presence.update': {
      useNetwork.setState((state) => {
        // Room member lists carry their own presence; keep them live too.
        let members = state.members;
        for (const [roomId, list] of Object.entries(state.members)) {
          if (!list.some((member) => member.userId === event.userId)) continue;
          if (members === state.members) members = { ...state.members };
          members[roomId] = list.map((member) =>
            member.userId === event.userId ? { ...member, presence: event.presence } : member,
          );
        }
        return { presence: { ...state.presence, [event.userId]: event.presence }, members };
      });
      useWorkspace.getState().applyPresence({ [event.userId]: event.presence });
      return;
    }
    case 'room.members': {
      useNetwork.setState((state) => ({
        members: { ...state.members, [event.roomId]: event.members },
      }));
      return;
    }
    case 'server.members': {
      const members = event.members.map(toServerMember);
      useWorkspace.getState().applyServerMembers(event.serverId, members);
      const presence: Record<string, Presence> = {};
      for (const member of event.members) presence[member.userId] = member.presence;
      useWorkspace.getState().applyPresence(presence);
      useNetwork.setState((state) => ({ presence: { ...state.presence, ...presence } }));
      return;
    }
    case 'channel.created': {
      useWorkspace.getState().applyRemoteChannel(event.serverId, toChannel(event.channel));
      return;
    }
    case 'channel.deleted': {
      useWorkspace.getState().removeRemoteChannel(event.serverId, event.channelId);
      const voice = useVoiceRoom.getState();
      if (voice.roomId === event.channelId) voice.leave('The channel was deleted.');
      const view = useUi.getState().view;
      if (view.kind === 'server' && view.channelId === event.channelId) {
        useUi.getState().navigate({ kind: 'server', serverId: event.serverId });
      }
      return;
    }
    case 'group.members': {
      useWorkspace.getState().applyGroupMembers(event.groupId, event.members.map((member) => ({
        userId: member.userId,
        username: member.username,
        displayName: member.displayName,
        avatarColor: member.avatarColor,
        presence: member.presence,
        joinedAt: member.joinedAt,
      })));
      const presence: Record<string, Presence> = {};
      for (const member of event.members) presence[member.userId] = member.presence;
      useWorkspace.getState().applyPresence(presence);
      useNetwork.setState((state) => ({ presence: { ...state.presence, ...presence } }));
      return;
    }
    case 'group.deleted': {
      useWorkspace.getState().removeRemoteGroup(event.groupId);
      const voice = useVoiceRoom.getState();
      if (voice.roomId === event.groupId) voice.leave('The group was deleted.');
      const stream = useStreamRoom.getState();
      if (stream.roomId === event.groupId) stream.leaveRoom();
      const control = useControlRoom.getState();
      if (control.roomId === event.groupId) control.leaveRoom();
      const view = useUi.getState().view;
      if (view.kind === 'messages' && view.groupId === event.groupId) {
        useUi.getState().navigate({ kind: 'messages' });
      }
      if (event.actorId !== useNetwork.getState().user?.id) {
        useNotifications.getState().push({
          id: `group-deleted:${event.groupId}`,
          kind: 'message',
          title: `Group “${event.name}” was deleted`,
          body: 'The owner deleted this group and its messages.',
          createdAt: Date.now(),
          actorName: 'Meldrift',
          actorColor: '#84a9b8',
          route: { kind: 'messages' },
        });
      }
      return;
    }
    case 'server.deleted': {
      // Only a call in one of this server's channels ends; a call in an
      // unrelated room or server must keep going.
      const channelIds = new Set(
        useWorkspace
          .getState()
          .servers.find((server) => server.id === event.serverId)
          ?.channels.map((channel) => channel.id) ?? [],
      );
      useWorkspace.getState().removeRemoteServer(event.serverId);
      const voice = useVoiceRoom.getState();
      if (voice.roomId && channelIds.has(voice.roomId)) voice.leave('The server was deleted.');
      const view = useUi.getState().view;
      if (view.kind === 'server' && view.serverId === event.serverId) {
        useUi.getState().navigate({ kind: 'home' });
      }
      if (event.actorId !== useNetwork.getState().user?.id) {
        useNotifications.getState().push({
          id: `server-deleted:${event.serverId}`,
          kind: 'server',
          title: `Server “${event.name}” was deleted`,
          body: 'The owner deleted this server and its channels.',
          createdAt: Date.now(),
          actorName: 'Meldrift',
          actorColor: '#84a9b8',
          route: { kind: 'home' },
        });
      }
      return;
    }
    case 'room.deleted': {
      // The host deleted the room on the server. Drop every trace of it here:
      // the list entry, cached history, membership, live media and the view.
      useWorkspace.getState().removeRemoteRoom(event.roomId);
      useNetwork.setState((state) => {
        const members = { ...state.members };
        delete members[event.roomId];
        return { members };
      });
      const roomState = useVoiceRoom.getState();
      if (roomState.roomId === event.roomId) roomState.leave('The room was deleted.');
      const streamState = useStreamRoom.getState();
      if (streamState.roomId === event.roomId) streamState.leaveRoom();
      const controlState = useControlRoom.getState();
      if (controlState.roomId === event.roomId) controlState.leaveRoom();
      const view = useUi.getState().view;
      if (view.kind === 'room' && view.roomId === event.roomId) {
        useUi.getState().navigate({ kind: 'rooms' });
      }
      if (event.actorId !== useNetwork.getState().user?.id) {
        useNotifications.getState().push({
          id: `room-deleted:${event.roomId}`,
          kind: 'room',
          title: `Room “${event.name}” was deleted`,
          body: 'The host closed this room. Its messages were removed from the server.',
          createdAt: Date.now(),
          actorName: 'Meldrift',
          actorColor: '#84a9b8',
          route: { kind: 'rooms' },
        });
        const settings = useWorkspace.getState().settings;
        if (!settings.dnd && settings.desktopNotifications) {
          useUi
            .getState()
            .pushToast(`The host deleted the room \"${event.name}\".`, 'info');
        }
      }
      return;
    }
    case 'friend.update': {
      useWorkspace.getState().upsertFriend(toFriend(event.friend));
      useNotifications.getState().removeRequest(event.friend.userId);
      useNetwork.setState((state) => ({
        requests: state.requests.filter((request) => request.userId !== event.friend.userId),
        presence: { ...state.presence, [event.friend.userId]: event.friend.presence },
      }));
      return;
    }
    case 'friend.removed': {
      const conversationId = conversations.get(event.userId);
      if (conversationId) peersByConversation.delete(conversationId);
      conversations.delete(event.userId);
      useWorkspace.getState().removeRemoteFriend(event.userId);
      useNotifications.getState().removeRequest(event.userId);
      useNetwork.setState((state) => ({
        requests: state.requests.filter((request) => request.userId !== event.userId),
      }));
      return;
    }
    case 'friend.request': {
      useNetwork.setState((state) =>
        state.requests.some((request) => request.userId === event.request.userId)
          ? state
          : { requests: [...state.requests, event.request] },
      );
      useNotifications.getState().syncFriendRequests([event.request]);
      const settings = useWorkspace.getState().settings;
      if (settings.dnd || !settings.desktopNotifications) return;
      useUi
        .getState()
        .pushToast(`${event.request.displayName} sent you a friend request`, 'info');
      return;
    }
    case 'error': {
      useUi.getState().pushToast(event.message, 'error');
      return;
    }
    default: {
      if (event.t.startsWith('voice.')) useVoiceRoom.getState().handleEvent(event);
      else if (event.t.startsWith('stream.')) useStreamRoom.getState().handleEvent(event);
      else if (event.t.startsWith('control.')) useControlRoom.getState().handleEvent(event);
      return;
    }
  }
}

function recordMessage(
  message: MessageView,
  scopeId: string,
  isDm: boolean,
  isChannel = false,
  isGroup = false,
): void {
  const selfId = useNetwork.getState().user?.id;
  if (message.authorId === selfId) return;

  const view = useUi.getState().view;
  if (isDm && view.kind === 'messages' && view.friendId === scopeId) return;
  if (isGroup && view.kind === 'messages' && view.groupId === scopeId) return;
  if (!isDm && !isChannel && !isGroup && view.kind === 'room' && view.roomId === scopeId) return;
  if (isChannel && view.kind === 'server' && view.channelId === scopeId) return;

  const friend = isDm
    ? useWorkspace.getState().friends.find((item) => item.id === scopeId)
    : null;
  const room = isDm
    ? null
    : useWorkspace.getState().rooms.find((item) => item.id === scopeId);
  const server = isChannel
    ? useWorkspace.getState().servers.find((item) =>
        item.channels.some((channel) => channel.id === scopeId),
      )
    : null;
  const channel = server?.channels.find((item) => item.id === scopeId);
  const group = isGroup
    ? useWorkspace.getState().groups.find((item) => item.id === scopeId)
    : null;

  const title = isDm
    ? `${message.authorName} sent you a message`
    : isGroup
      ? `${message.authorName} in ${group?.name ?? 'a group'}`
      : isChannel
        ? `${message.authorName} in #${channel?.name ?? 'a channel'}`
        : `${message.authorName} in ${room?.name ?? 'a room'}`;

  useNotifications.getState().push({
    id: `message:${message.id}`,
    kind: isDm ? 'message' : isChannel ? 'server' : isGroup ? 'message' : 'room',
    title,
    body: message.body,
    createdAt: message.createdAt,
    actorName: message.authorName,
    actorColor: message.authorAvatarColor,
    route: isChannel
      ? { kind: 'server', serverId: server?.id ?? '', channelId: scopeId }
      : isDm
        ? { kind: 'messages', friendId: friend?.id ?? scopeId }
        : isGroup
          ? { kind: 'messages', groupId: scopeId }
          : { kind: 'room', roomId: scopeId },
  });

  const settings = useWorkspace.getState().settings;
  if (!settings.dnd && settings.desktopNotifications) {
    useUi.getState().pushToast(title, 'info');
  }
}

function applyBootstrap(data: BootstrapView): void {
  conversations.clear();
  peersByConversation.clear();
  const presence: Record<string, Presence> = {};
  const members: Record<string, RoomMemberView[]> = {};

  for (const conversation of data.conversations) {
    conversations.set(conversation.peer.id, conversation.id);
    peersByConversation.set(conversation.id, conversation.peer.id);
    presence[conversation.peer.id] = conversation.peerPresence;
  }
  for (const friend of data.friends) presence[friend.userId] = friend.presence;
  for (const room of data.rooms) {
    members[room.id] = room.members;
    for (const member of room.members) presence[member.userId] = member.presence;
  }
  for (const server of data.servers ?? []) {
    for (const member of server.members) presence[member.userId] = member.presence;
  }
  for (const group of data.groups ?? []) {
    for (const member of group.members) presence[member.userId] = member.presence;
  }

  useNetwork.setState({
    user: data.user,
    requests: data.requests,
    presence,
    members,
    serverUrl: activeServer,
  });
  useNotifications.getState().syncFriendRequests(data.requests);

  useWorkspace.getState().applyRemoteWorkspace({
    profile: toProfile(data.user),
    rooms: data.rooms.map((room) => toRoom(room, data.user.id)),
    servers: (data.servers ?? []).map((server) => toServer(server, data.user.id)),
    groups: (data.groups ?? []).map(toGroup),
    friends: data.friends.map(toFriend),
  });
}

/* ---- Adapter used by the workspace store ------------------------------- */

function makeAdapter(serverUrl: string, userId: string): RemoteAdapter {
  return {
    serverUrl,
    userId,

    createRoom: async (input) => {
      const view = await signalingApi.createRoom(serverUrl, requireToken(), {
        name: input.name,
        kind: input.kind,
        gameTitle: input.gameTitle,
      });
      rememberMembers(view);
      return toRoom(view, userId);
    },

    joinRoom: async (code) => {
      const view = await signalingApi.joinRoom(serverUrl, requireToken(), code);
      rememberMembers(view);
      return toRoom(view, userId);
    },

    deleteRoom: async (roomId) => {
      await signalingApi.deleteRoom(serverUrl, requireToken(), roomId);
      useNetwork.setState((state) => {
        const members = { ...state.members };
        delete members[roomId];
        return { members };
      });
    },

    loadMessages: async (scopeType, scopeId) => {
      if (scopeType === 'dm') {
        const conversationId = await ensureConversation(scopeId);
        const list = await signalingApi.listMessages(serverUrl, requireToken(), 'dm', conversationId);
        return list.map((message) => toMessage(message, scopeId));
      }
      const list = await signalingApi.listMessages(serverUrl, requireToken(), scopeType, scopeId);
      return list.map((message) => toMessage(message));
    },

    searchMessages: async (query) => {
      const result = await signalingApi.searchMessages(serverUrl, requireToken(), query);
      return result.hits.flatMap((hit) => {
        const scopeId =
          hit.message.scopeType === 'dm'
            ? peersByConversation.get(hit.message.scopeId)
            : hit.message.scopeId;
        if (!scopeId) return [];
        return [
          {
            message: toMessage(hit.message, scopeId),
            snippet: hit.snippet,
            rank: hit.rank,
          },
        ];
      });
    },

    loadSearchMessages: async (scopeType, scopeId) => {
      if (scopeType === 'dm') {
        // Bootstrap already knows this peer's conversation. Looking one up would
        // create an empty conversation, which a search must never do.
        const conversationId = conversations.get(scopeId);
        if (!conversationId) return [];
        const list = await signalingApi.listMessages(
          serverUrl,
          requireToken(),
          'dm',
          conversationId,
        );
        return list.map((message) => toMessage(message, scopeId));
      }
      const list = await signalingApi.listMessages(serverUrl, requireToken(), scopeType, scopeId);
      return list.map((message) => toMessage(message));
    },

    sendMessage: async (scopeType, scopeId, body) => {
      if (!socket) throw new Error('Not connected to the server');
      const conversationId = scopeType === 'dm' ? await ensureConversation(scopeId) : scopeId;
      const view = await socket.sendMessage(scopeType, conversationId, body);
      return toMessage(view, scopeId);
    },

    removeFriend: async (peerId) => {
      await signalingApi.removeFriend(serverUrl, requireToken(), peerId);
    },

    createServer: async (name) =>
      toServer(await signalingApi.createServer(serverUrl, requireToken(), name), userId),

    joinServer: async (code) =>
      toServer(await signalingApi.joinServer(serverUrl, requireToken(), code), userId),

    leaveServer: async (serverId) => {
      await signalingApi.leaveServer(serverUrl, requireToken(), serverId);
    },

    deleteServer: async (serverId) => {
      await signalingApi.deleteServer(serverUrl, requireToken(), serverId);
    },

    createChannel: async (serverId, input) =>
      toChannel(await signalingApi.createChannel(serverUrl, requireToken(), serverId, input)),

    deleteChannel: async (serverId, channelId) => {
      await signalingApi.deleteChannel(serverUrl, requireToken(), serverId, channelId);
    },

    markChannelRead: async (channelId) => {
      await signalingApi.markChannelRead(serverUrl, requireToken(), channelId);
    },

    createGroup: async (name) =>
      toGroup(await signalingApi.createGroup(serverUrl, requireToken(), name)),

    joinGroup: async (inviteToken) =>
      toGroup(await signalingApi.joinGroup(serverUrl, requireToken(), inviteToken)),

    createGroupInvite: async (groupId) =>
      signalingApi.createGroupInvite(serverUrl, requireToken(), groupId),

    leaveGroup: async (groupId) => {
      await signalingApi.leaveGroup(serverUrl, requireToken(), groupId);
    },

    deleteGroup: async (groupId) => {
      await signalingApi.deleteGroup(serverUrl, requireToken(), groupId);
    },
  };
}

function rememberMembers(view: {
  id: string;
  members: RoomMemberView[];
}): void {
  useNetwork.setState((state) => ({ members: { ...state.members, [view.id]: view.members } }));
}

async function ensureConversation(peerId: string): Promise<string> {
  const known = conversations.get(peerId);
  if (known) return known;
  const result = await signalingApi.openConversation(activeServer, requireToken(), peerId);
  conversations.set(peerId, result.conversationId);
  peersByConversation.set(result.conversationId, peerId);
  return result.conversationId;
}
