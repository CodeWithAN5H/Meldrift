import { create } from 'zustand';
import { port } from '@/lib/ipc';
import { getRemoteAdapter } from '@/lib/net/hub';
import { mergeMessages } from '@/lib/net/map';
import {
  defaultSettings,
  makeProfile,
  normalizeInviteCode,
  sanitizeMessageBody,
  sanitizeSettings,
  type AppInfo,
  type Channel,
  type ChannelKind,
  type Friend,
  type Game,
  type Group,
  type GroupMember,
  type MeldriftServer,
  type Message,
  type MessageScope,
  type Presence,
  type Profile,
  type Room,
  type RoomKind,
  type ServerMember,
  type Settings,
} from '@/lib/model';
import { SEARCH_WARM_SCOPE_LIMIT, messageSearch } from '@/lib/search/messageIndex';
import { allowedSearchScopes } from '@/lib/search/access';
import { useUi } from './ui';
import { useNotifications } from './notifications';

type ScopeKey = string;

export function scopeKey(scopeType: MessageScope, scopeId: string): ScopeKey {
  return `${scopeType}:${scopeId}`;
}

export interface SearchIndexStatus {
  phase: 'idle' | 'indexing' | 'ready' | 'error';
  error: string | null;
  failedScopes: number;
  visitedScopes: number;
  indexedMessages: number;
}

const IDLE_SEARCH_STATUS: SearchIndexStatus = {
  phase: 'idle',
  error: null,
  failedScopes: 0,
  visitedScopes: 0,
  indexedMessages: 0,
};

let searchWarmPromise: Promise<void> | null = null;
let searchWarmGeneration = 0;

function resetSearchWarmup(): void {
  searchWarmGeneration += 1;
  searchWarmPromise = null;
}

function setSearchStatus(patch: Partial<SearchIndexStatus>): void {
  useWorkspace.setState((state) => ({ searchStatus: { ...state.searchStatus, ...patch } }));
}

interface WorkspaceState {
  ready: boolean;
  bootError: string | null;
  profile: Profile | null;
  settings: Settings;
  rooms: Room[];
  servers: MeldriftServer[];
  groups: Group[];
  friends: Friend[];
  games: Game[];
  info: AppInfo | null;
  messages: Record<ScopeKey, Message[]>;
  loadingScopes: Record<ScopeKey, boolean>;
  searchStatus: SearchIndexStatus;
  /** Bumped when the data source changes so open chats reload. */
  epoch: number;
  init: () => Promise<void>;
  joinRoom: (code: string) => Promise<Room | null>;
  applyRemoteWorkspace: (input: {
    profile: Profile;
    rooms: Room[];
    servers: MeldriftServer[];
    groups: Group[];
    friends: Friend[];
  }) => void;
  /** Drops a room the server reported deleted, without another round trip. */
  removeRemoteRoom: (roomId: string) => void;
  removeRemoteServer: (serverId: string) => void;
  applyServerMembers: (serverId: string, members: ServerMember[]) => void;
  removeRemoteGroup: (groupId: string) => void;
  applyGroupMembers: (groupId: string, members: GroupMember[]) => void;
  createGroup: (name: string) => Promise<Group | null>;
  joinGroup: (token: string) => Promise<Group | null>;
  createGroupInvite: (groupId: string) => Promise<{ token: string; expiresAt: number } | null>;
  leaveGroup: (groupId: string) => Promise<boolean>;
  deleteGroup: (groupId: string) => Promise<boolean>;
  applyRemoteChannel: (serverId: string, channel: Channel) => void;
  removeRemoteChannel: (serverId: string, channelId: string) => void;
  createServer: (name: string) => Promise<MeldriftServer | null>;
  joinServer: (code: string) => Promise<MeldriftServer | null>;
  leaveServer: (serverId: string) => Promise<boolean>;
  deleteServer: (serverId: string) => Promise<boolean>;
  createChannel: (serverId: string, input: { name: string; kind: ChannelKind }) => Promise<Channel | null>;
  deleteChannel: (serverId: string, channelId: string) => Promise<boolean>;
  markChannelRead: (channelId: string) => Promise<void>;
  appendRemoteMessage: (message: Message) => void;
  warmSearchIndex: () => Promise<void>;
  applyPresence: (presence: Record<string, Presence>) => void;
  removeRemoteFriend: (id: string) => void;
  upsertFriend: (friend: Friend) => void;
  completeOnboarding: (name: string, color: string) => Promise<void>;
  saveProfile: (patch: Partial<Pick<Profile, 'displayName' | 'handle' | 'bio' | 'avatarColor'>>) => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  createRoom: (input: { name: string; kind: RoomKind; gameTitle: string | null }) => Promise<Room | null>;
  updateRoom: (id: string, patch: { name?: string; gameTitle?: string | null }) => Promise<void>;
  deleteRoom: (id: string) => Promise<boolean>;
  loadMessages: (scopeType: MessageScope, scopeId: string) => Promise<void>;
  sendMessage: (scopeType: MessageScope, scopeId: string, body: string) => Promise<boolean>;
  addFriend: (input: { displayName: string; handle: string }) => Promise<Friend | null>;
  removeFriend: (id: string) => Promise<void>;
  addGame: (input: { title: string; exePath: string }) => Promise<Game | null>;
  removeGame: (id: string) => Promise<void>;
  launchGame: (id: string) => Promise<void>;
  clearWorkspace: () => Promise<void>;
}

function groupMessages(messages: Message[]): Record<ScopeKey, Message[]> {
  const grouped: Record<ScopeKey, Message[]> = {};
  for (const message of messages) {
    const key = scopeKey(message.scopeType, message.scopeId);
    (grouped[key] ??= []).push(message);
  }
  return grouped;
}

function sortRooms(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  ready: false,
  bootError: null,
  profile: null,
  settings: defaultSettings(),
  rooms: [],
  servers: [],
  groups: [],
  friends: [],
  games: [],
  info: null,
  messages: {},
  loadingScopes: {},
  searchStatus: IDLE_SEARCH_STATUS,
  epoch: 0,

  init: async () => {
    try {
      const [data, info] = await Promise.all([port.bootstrap(), port.appInfo()]);
      const settings = sanitizeSettings(data.settings);
      // While signed in the server is the source of truth. Loading local rooms
      // here would replace them (and did, on a hot reload).
      const remote = getRemoteAdapter();
      set({
        ready: true,
        bootError: null,
        settings,
        games: data.games,
        info,
        ...(remote
          ? {}
          : {
              profile: data.profile,
              rooms: sortRooms(data.rooms),
              servers: [],
              groups: [],
              friends: data.friends,
              messages: groupMessages(data.messages),
            }),
      });
      applyPreferences(settings);
      if (!remote) {
        messageSearch.replaceAll(
          data.messages,
          allowedSearchScopes({ rooms: data.rooms, groups: [], servers: [], friends: data.friends }),
        );
      }
      setSearchStatus({ phase: messageSearch.stats().messages > 0 ? 'ready' : 'idle' });
    } catch (error) {
      set({
        ready: true,
        bootError: error instanceof Error ? error.message : 'Meldrift could not load local data.',
      });
    }
  },

  /* ---- Connected mode ------------------------------------------------- */

  joinRoom: async (code) => {
    const remote = getRemoteAdapter();
    if (!remote) {
      useUi.getState().pushToast('Sign in to join a room by invite code.', 'info');
      return null;
    }
    const clean = normalizeInviteCode(code);
    if (clean.length !== 7) {
      useUi.getState().pushToast('Invite codes are seven characters.', 'error');
      return null;
    }
    try {
      const room = await remote.joinRoom(clean);
      set((state) => ({
        rooms: sortRooms([room, ...state.rooms.filter((item) => item.id !== room.id)]),
      }));
      setSearchStatus({ phase: 'idle', error: null });
      return room;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'That room could not be joined.',
        'error',
      );
      return null;
    }
  },

  applyRemoteWorkspace: (input) => {
    resetSearchWarmup();
    messageSearch.clear();
    set((state) => ({
      profile: input.profile,
      rooms: sortRooms(input.rooms),
      servers: input.servers,
      groups: input.groups,
      friends: [...input.friends].sort((a, b) => a.displayName.localeCompare(b.displayName)),
      messages: {},
      loadingScopes: {},
      searchStatus: IDLE_SEARCH_STATUS,
      epoch: state.epoch + 1,
    }));
  },

  removeRemoteRoom: (roomId) => {
    messageSearch.removeScope('room', roomId);
    set((state) => ({
      rooms: state.rooms.filter((room) => room.id !== roomId),
      messages: Object.fromEntries(
        Object.entries(state.messages).filter(
          ([key]) => key !== scopeKey('room', roomId),
        ),
      ),
    }));
  },

  removeRemoteServer: (serverId) => {
    const server = get().servers.find((item) => item.id === serverId);
    for (const channel of server?.channels ?? []) {
      messageSearch.removeScope('channel', channel.id);
    }
    set((state) => {
      const removed = new Set(
        (server?.channels ?? []).map((channel) => scopeKey('channel', channel.id)),
      );
      return {
        servers: state.servers.filter((item) => item.id !== serverId),
        messages: Object.fromEntries(
          Object.entries(state.messages).filter(([key]) => !removed.has(key)),
        ),
      };
    });
  },

  applyServerMembers: (serverId, members) => {
    if (get().profile && !members.some((member) => member.userId === get().profile?.id)) {
      get().removeRemoteServer(serverId);
      return;
    }
    set((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId ? { ...server, members } : server,
      ),
    }));
  },

  removeRemoteGroup: (groupId) => {
    messageSearch.removeScope('group', groupId);
    set((state) => ({
      groups: state.groups.filter((group) => group.id !== groupId),
      messages: Object.fromEntries(
        Object.entries(state.messages).filter(([key]) => key !== scopeKey('group', groupId)),
      ),
    }));
  },

  applyGroupMembers: (groupId, members) => {
    if (get().profile && !members.some((member) => member.userId === get().profile?.id)) {
      get().removeRemoteGroup(groupId);
      return;
    }
    set((state) => ({
      groups: state.groups.map((group) => (group.id === groupId ? { ...group, members } : group)),
    }));
  },

  createGroup: async (name) => {
    const remote = getRemoteAdapter();
    const clean = name.trim().slice(0, 60);
    if (!remote || !clean) return null;
    try {
      const group = await remote.createGroup(clean);
      set((state) => ({ groups: [group, ...state.groups] }));
      return group;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Group could not be created.',
        'error',
      );
      return null;
    }
  },

  joinGroup: async (token) => {
    const remote = getRemoteAdapter();
    if (!remote) {
      useUi.getState().pushToast('Sign in to join a group.', 'info');
      return null;
    }
    const clean = token.trim();
    if (!clean) {
      useUi.getState().pushToast('Paste an invitation to join a group.', 'error');
      return null;
    }
    try {
      const group = await remote.joinGroup(clean);
      set((state) => ({
        groups: [group, ...state.groups.filter((item) => item.id !== group.id)],
      }));
      setSearchStatus({ phase: 'idle', error: null });
      return group;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'That group could not be joined.',
        'error',
      );
      return null;
    }
  },

  createGroupInvite: async (groupId) => {
    const remote = getRemoteAdapter();
    if (!remote) return null;
    try {
      return await remote.createGroupInvite(groupId);
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Invitation could not be created.',
        'error',
      );
      return null;
    }
  },

  leaveGroup: async (groupId) => {
    const remote = getRemoteAdapter();
    if (!remote) return false;
    try {
      await remote.leaveGroup(groupId);
      get().removeRemoteGroup(groupId);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Group could not be left.',
        'error',
      );
      return false;
    }
  },

  deleteGroup: async (groupId) => {
    const remote = getRemoteAdapter();
    if (!remote) return false;
    try {
      await remote.deleteGroup(groupId);
      get().removeRemoteGroup(groupId);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Group could not be deleted.',
        'error',
      );
      return false;
    }
  },

  applyRemoteChannel: (serverId, channel) => {
    set((state) => ({
      servers: state.servers.map((server) => {
        if (server.id !== serverId) return server;
        const exists = server.channels.some((item) => item.id === channel.id);
        return {
          ...server,
          channels: exists
            ? server.channels.map((item) => (item.id === channel.id ? channel : item))
            : [...server.channels, channel],
        };
      }),
    }));
  },

  removeRemoteChannel: (serverId, channelId) => {
    messageSearch.removeScope('channel', channelId);
    set((state) => ({
      servers: state.servers.map((server) =>
        server.id === serverId
          ? { ...server, channels: server.channels.filter((item) => item.id !== channelId) }
          : server,
      ),
      messages: Object.fromEntries(
        Object.entries(state.messages).filter(
          ([key]) => key !== scopeKey('channel', channelId),
        ),
      ),
    }));
  },

  createServer: async (name) => {
    const remote = getRemoteAdapter();
    const clean = name.trim().slice(0, 60);
    if (!remote || !clean) return null;
    try {
      const server = await remote.createServer(clean);
      set((state) => ({ servers: [server, ...state.servers] }));
      return server;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Server could not be created.',
        'error',
      );
      return null;
    }
  },

  joinServer: async (code) => {
    const remote = getRemoteAdapter();
    if (!remote) {
      useUi.getState().pushToast('Sign in to join a server.', 'info');
      return null;
    }
    const clean = normalizeInviteCode(code);
    if (clean.length !== 7) {
      useUi.getState().pushToast('Invite codes are seven characters.', 'error');
      return null;
    }
    try {
      const server = await remote.joinServer(clean);
      set((state) => ({
        servers: [server, ...state.servers.filter((item) => item.id !== server.id)],
      }));
      setSearchStatus({ phase: 'idle', error: null });
      return server;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'That server could not be joined.',
        'error',
      );
      return null;
    }
  },

  leaveServer: async (serverId) => {
    const remote = getRemoteAdapter();
    if (!remote) return false;
    try {
      await remote.leaveServer(serverId);
      get().removeRemoteServer(serverId);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Server could not be left.',
        'error',
      );
      return false;
    }
  },

  deleteServer: async (serverId) => {
    const remote = getRemoteAdapter();
    if (!remote) return false;
    try {
      await remote.deleteServer(serverId);
      get().removeRemoteServer(serverId);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Server could not be deleted.',
        'error',
      );
      return false;
    }
  },

  createChannel: async (serverId, input) => {
    const remote = getRemoteAdapter();
    if (!remote) return null;
    try {
      const channel = await remote.createChannel(serverId, input);
      get().applyRemoteChannel(serverId, channel);
      return channel;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Channel could not be created.',
        'error',
      );
      return null;
    }
  },

  deleteChannel: async (serverId, channelId) => {
    const remote = getRemoteAdapter();
    if (!remote) return false;
    try {
      await remote.deleteChannel(serverId, channelId);
      get().removeRemoteChannel(serverId, channelId);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Channel could not be deleted.',
        'error',
      );
      return false;
    }
  },

  markChannelRead: async (channelId) => {
    set((state) => ({
      servers: state.servers.map((server) => ({
        ...server,
        channels: server.channels.map((channel) =>
          channel.id === channelId ? { ...channel, unreadCount: 0 } : channel,
        ),
      })),
    }));
    const remote = getRemoteAdapter();
    if (!remote) return;
    try {
      await remote.markChannelRead(channelId);
    } catch {
      // Unread is a convenience; a failed marker must not break the screen.
    }
  },

  appendRemoteMessage: (message) => {
    const key = scopeKey(message.scopeType, message.scopeId);
    set((state) => ({
      messages: {
        ...state.messages,
        [key]: mergeMessages(state.messages[key] ?? [], [message]),
      },
      rooms:
        message.scopeType === 'room'
          ? sortRooms(
              state.rooms.map((room) =>
                room.id === message.scopeId && message.createdAt > room.lastActiveAt
                  ? { ...room, lastActiveAt: message.createdAt }
                  : room,
              ),
            )
          : state.rooms,
      groups:
        message.scopeType === 'group'
          ? state.groups.map((group) =>
              group.id === message.scopeId
                ? { ...group, lastMessageAt: message.createdAt }
                : group,
            )
          : state.groups,
      servers:
        message.scopeType === 'channel'
          ? state.servers.map((server) => ({
              ...server,
              channels: server.channels.map((channel) =>
                channel.id === message.scopeId
                  ? {
                      ...channel,
                      unreadCount: channel.unreadCount + 1,
                      lastMessageAt: message.createdAt,
                    }
                  : channel,
              ),
            }))
          : state.servers,
    }));
    syncSearchScope(message.scopeType, message.scopeId, [message]);
  },

  warmSearchIndex: async () => {
    if (searchWarmPromise) return searchWarmPromise;
    if (get().searchStatus.phase === 'ready') return;
    const generation = searchWarmGeneration;
    const state = get();
    const allowed = allowedSearchScopes(state);
    messageSearch.retainScopes(allowed);
    for (const list of Object.values(state.messages)) {
      messageSearch.sync(list, allowed);
    }

    const remote = getRemoteAdapter();
    if (!remote) {
      setSearchStatus({
        phase: 'ready',
        error: null,
        failedScopes: 0,
        visitedScopes: messageSearch.stats().scopes,
        indexedMessages: messageSearch.stats().messages,
      });
      return;
    }

    const targets: Array<{ scopeType: MessageScope; scopeId: string }> = [];
    for (const group of state.groups) targets.push({ scopeType: 'group', scopeId: group.id });
    for (const server of state.servers) {
      for (const channel of server.channels) {
        if (channel.kind === 'text') {
          targets.push({ scopeType: 'channel', scopeId: channel.id });
        }
      }
    }
    for (const room of state.rooms) targets.push({ scopeType: 'room', scopeId: room.id });
    for (const friend of state.friends) targets.push({ scopeType: 'dm', scopeId: friend.id });
    const selected = targets.slice(0, SEARCH_WARM_SCOPE_LIMIT);

    setSearchStatus({
      phase: 'indexing',
      error: null,
      failedScopes: 0,
      visitedScopes: 0,
      indexedMessages: messageSearch.stats().messages,
    });

    searchWarmPromise = (async () => {
      let cursor = 0;
      let failed = 0;
      let visited = 0;
      const worker = async () => {
        while (cursor < selected.length) {
          const target = selected[cursor];
          cursor += 1;
          try {
            const list = await remote.loadSearchMessages(target.scopeType, target.scopeId);
            if (generation !== searchWarmGeneration) return;
            messageSearch.syncScope(target.scopeType, target.scopeId, list, allowed);
            visited += 1;
          } catch {
            if (generation !== searchWarmGeneration) return;
            failed += 1;
          }
          // Yield between conversations so opening search never blocks a frame.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      };
      await Promise.all(Array.from({ length: 3 }, () => worker()));
      if (generation !== searchWarmGeneration) return;
      const stats = messageSearch.stats();
      setSearchStatus({
        phase: failed > 0 ? 'error' : 'ready',
        error:
          failed > 0
            ? `${failed} conversation${failed === 1 ? '' : 's'} could not be indexed. Results may be incomplete.`
            : null,
        failedScopes: failed,
        visitedScopes: visited,
        indexedMessages: stats.messages,
      });
    })().finally(() => {
      if (generation === searchWarmGeneration) searchWarmPromise = null;
    });
    return searchWarmPromise;
  },

  applyPresence: (presence) => {
    set((state) => ({
      friends: state.friends.map((friend) =>
        presence[friend.id] ? { ...friend, presence: presence[friend.id] } : friend,
      ),
      servers: state.servers.map((server) => ({
        ...server,
        members: server.members.map((member) =>
          presence[member.userId] ? { ...member, presence: presence[member.userId] } : member,
        ),
      })),
      // Group panels show presence too; without this a member who signed out
      // stayed "Online" until a restart.
      groups: state.groups.map((group) => ({
        ...group,
        members: group.members.map((member) =>
          presence[member.userId] ? { ...member, presence: presence[member.userId] } : member,
        ),
      })),
    }));
  },

  /** The other side ended the friendship (or declined the request). */
  removeRemoteFriend: (id: string) => {
    messageSearch.removeScope('dm', id);
    set((state) => ({
      friends: state.friends.filter((friend) => friend.id !== id),
      messages: Object.fromEntries(
        Object.entries(state.messages).filter(([key]) => key !== scopeKey('dm', id)),
      ),
    }));
  },

  upsertFriend: (friend) => {
    set((state) => {
      const exists = state.friends.some((item) => item.id === friend.id);
      const friends = exists
        ? state.friends.map((item) => (item.id === friend.id ? { ...item, ...friend } : item))
        : [...state.friends, friend];
      return { friends: friends.sort((a, b) => a.displayName.localeCompare(b.displayName)) };
    });
  },

  completeOnboarding: async (name, color) => {
    const profile = makeProfile(name, color);
    const saved = await port.saveProfile(profile);
    set({ profile: saved });
  },

  saveProfile: async (patch) => {
    const current = get().profile;
    if (!current) return;
    if (getRemoteAdapter()) {
      useUi.getState().pushToast('Sign out of your account to edit the local profile.', 'info');
      return;
    }
    const next: Profile = {
      ...current,
      ...patch,
      displayName: (patch.displayName ?? current.displayName).trim().slice(0, 32) || current.displayName,
      handle: (patch.handle ?? current.handle).replace(/^@/, '').trim().slice(0, 32) || current.handle,
      bio: (patch.bio ?? current.bio).slice(0, 160),
    };
    set({ profile: next });
    try {
      const saved = await port.saveProfile(next);
      set({ profile: saved });
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Profile could not be saved.',
        'error',
      );
    }
  },

  updateSettings: async (patch) => {
    const next = sanitizeSettings({ ...get().settings, ...patch });
    set({ settings: next });
    applyPreferences(next);
    // Sliders fire on every step. The UI updates at once, the write is
    // coalesced, and a pending write flushes when the window goes away.
    scheduleSettingsSave(next);
  },

  createRoom: async (input) => {
    const remote = getRemoteAdapter();
    try {
      const room = remote ? await remote.createRoom(input) : await port.createRoom(input);
      set((state) => ({
        rooms: sortRooms([room, ...state.rooms.filter((item) => item.id !== room.id)]),
      }));
      return room;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Room could not be created.',
        'error',
      );
      return null;
    }
  },

  updateRoom: async (id, patch) => {
    if (getRemoteAdapter()) {
      useUi.getState().pushToast('Renaming server rooms is not available in this build yet.', 'info');
      return;
    }
    const current = get().rooms.find((room) => room.id === id);
    if (!current) return;
    const merged = {
      id,
      name: patch.name ?? current.name,
      gameTitle: patch.gameTitle !== undefined ? patch.gameTitle : current.gameTitle,
    };
    try {
      const room = await port.updateRoom(merged);
      set((state) => ({ rooms: state.rooms.map((r) => (r.id === id ? room : r)) }));
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Room could not be updated.',
        'error',
      );
    }
  },

  deleteRoom: async (id) => {
    const remote = getRemoteAdapter();
    try {
      // The server is authoritative when signed in: only remove local state
      // after it confirms the delete. A failed request must keep the room.
      if (remote) {
        await remote.deleteRoom(id);
      } else {
        await port.deleteRoom(id);
      }
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Room could not be deleted.',
        'error',
      );
      return false;
    }
    get().removeRemoteRoom(id);
    return true;
  },

  loadMessages: async (scopeType, scopeId) => {
    const key = scopeKey(scopeType, scopeId);
    if (get().loadingScopes[key]) return;
    set((state) => ({ loadingScopes: { ...state.loadingScopes, [key]: true } }));
    try {
      const remote = getRemoteAdapter();
      const list = remote
        ? await remote.loadMessages(scopeType, scopeId)
        : await port.listMessages(scopeType, scopeId);
      set((state) => ({
        messages: { ...state.messages, [key]: list },
        loadingScopes: { ...state.loadingScopes, [key]: false },
      }));
      syncSearchScope(scopeType, scopeId, list);
    } catch (error) {
      set((state) => ({ loadingScopes: { ...state.loadingScopes, [key]: false } }));
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Messages could not be loaded.',
        'error',
      );
    }
  },

  sendMessage: async (scopeType, scopeId, body) => {
    const clean = sanitizeMessageBody(body);
    if (!clean) return false;
    const key = scopeKey(scopeType, scopeId);
    try {
      const remote = getRemoteAdapter();
      const message = remote
        ? await remote.sendMessage(scopeType, scopeId, clean)
        : await port.sendMessage({ scopeType, scopeId, body: clean });
      set((state) => ({
        messages: {
          ...state.messages,
          [key]: mergeMessages(state.messages[key] ?? [], [message]),
        },
        rooms:
          scopeType === 'room'
            ? sortRooms(
                state.rooms.map((room) =>
                  room.id === scopeId ? { ...room, lastActiveAt: message.createdAt } : room,
                ),
              )
            : state.rooms,
        groups:
          scopeType === 'group'
            ? state.groups.map((group) =>
                group.id === scopeId ? { ...group, lastMessageAt: message.createdAt } : group,
              )
            : state.groups,
        servers:
          scopeType === 'channel'
            ? state.servers.map((server) => ({
                ...server,
                channels: server.channels.map((channel) =>
                  channel.id === scopeId ? { ...channel, lastMessageAt: message.createdAt } : channel,
                ),
              }))
            : state.servers,
      }));
      syncSearchScope(scopeType, scopeId, [message]);
      return true;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Message could not be sent.',
        'error',
      );
      return false;
    }
  },

  addFriend: async (input) => {
    if (getRemoteAdapter()) {
      useUi.getState().pushToast('You are online. Add friends by username in the same dialog.', 'info');
      return null;
    }
    try {
      const friend = await port.addFriend(input);
      set((state) => ({
        friends: [...state.friends, friend].sort((a, b) =>
          a.displayName.localeCompare(b.displayName),
        ),
      }));
      return friend;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Friend could not be added.',
        'error',
      );
      return null;
    }
  },

  removeFriend: async (id) => {
    try {
      const remote = getRemoteAdapter();
      if (remote) {
        await remote.removeFriend(id);
      } else {
        await port.removeFriend(id);
      }
      messageSearch.removeScope('dm', id);
      set((state) => ({
        friends: state.friends.filter((friend) => friend.id !== id),
        messages: Object.fromEntries(
          Object.entries(state.messages).filter(([key]) => key !== scopeKey('dm', id)),
        ),
      }));
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Friend could not be removed.',
        'error',
      );
    }
  },

  addGame: async (input) => {
    try {
      const game = await port.addGame(input);
      set((state) => ({ games: [game, ...state.games] }));
      return game;
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Game could not be added.',
        'error',
      );
      return null;
    }
  },

  removeGame: async (id) => {
    try {
      await port.removeGame(id);
      set((state) => ({ games: state.games.filter((game) => game.id !== id) }));
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Game could not be removed.',
        'error',
      );
    }
  },

  launchGame: async (id) => {
    const game = get().games.find((item) => item.id === id);
    if (!game) return;
    if (!game.exePath.trim()) {
      useUi.getState().pushToast('Add this game\u2019s executable path first.', 'info');
      return;
    }
    try {
      await port.launchGame(id);
      const playedAt = Date.now();
      set((state) => ({
        games: state.games.map((item) =>
          item.id === id ? { ...item, lastPlayedAt: playedAt } : item,
        ),
      }));
      try {
        await port.touchGame(id);
      } catch {
        // The launch already happened; the timestamp is cosmetic.
      }
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'That game could not be started.',
        'error',
      );
    }
  },

  clearWorkspace: async () => {
    // A queued settings write must not land after the wipe.
    pendingSettingsSave = null;
    if (settingsTimer !== null) {
      window.clearTimeout(settingsTimer);
      settingsTimer = null;
    }
    if (getRemoteAdapter()) {
      useUi.getState().pushToast('Sign out before clearing local data.', 'info');
      return;
    }
    try {
      await port.clearWorkspace();
      resetSearchWarmup();
      messageSearch.clear();
      useNotifications.getState().clear();
      set((state) => ({
        profile: null,
        settings: defaultSettings(),
        rooms: [],
        servers: [],
        groups: [],
        friends: [],
        games: [],
        messages: {},
        searchStatus: IDLE_SEARCH_STATUS,
        epoch: state.epoch + 1,
      }));
      useUi.getState().navigate({ kind: 'home' });
    } catch (error) {
      useUi.getState().pushToast(
        error instanceof Error ? error.message : 'Local data could not be cleared.',
        'error',
      );
    }
  },
}));

function syncSearchScope(scopeType: MessageScope, scopeId: string, messages: Message[]): void {
  const state = useWorkspace.getState();
  const allowed = allowedSearchScopes(state);
  if (!allowed.has(scopeKey(scopeType, scopeId))) {
    messageSearch.removeScope(scopeType, scopeId);
    return;
  }
  messageSearch.syncScope(scopeType, scopeId, messages, allowed);
}

function applyPreferences(settings: Settings): void {
  document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
  document.documentElement.dataset.density = settings.compactDensity ? 'compact' : 'comfy';
  document.documentElement.dataset.theme = settings.theme;
}

/* ---- Coalesced settings writes ------------------------------------------ */

let pendingSettingsSave: Settings | null = null;
let settingsTimer: number | null = null;

async function flushSettingsSave(): Promise<void> {
  if (settingsTimer !== null) {
    window.clearTimeout(settingsTimer);
    settingsTimer = null;
  }
  const next = pendingSettingsSave;
  pendingSettingsSave = null;
  if (!next) return;
  try {
    await port.saveSettings(next);
  } catch (error) {
    useUi.getState().pushToast(
      error instanceof Error ? error.message : 'Settings could not be saved.',
      'error',
    );
  }
}

function scheduleSettingsSave(next: Settings): void {
  pendingSettingsSave = next;
  if (typeof window === 'undefined') {
    void flushSettingsSave();
    return;
  }
  if (settingsTimer !== null) return;
  settingsTimer = window.setTimeout(() => {
    settingsTimer = null;
    void flushSettingsSave();
  }, 250);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void flushSettingsSave();
  });
}

/* ---- Selectors used by screens (kept outside components to stay stable) --- */

export const selectRooms = (state: WorkspaceState) => state.rooms;
export const selectServers = (state: WorkspaceState) => state.servers;
export const selectFriends = (state: WorkspaceState) => state.friends;
export const selectSettings = (state: WorkspaceState) => state.settings;
export const selectProfile = (state: WorkspaceState) => state.profile;
export const selectSearchStatus = (state: WorkspaceState) => state.searchStatus;

export function useServer(serverId: string | null): MeldriftServer | null {
  return useWorkspace((state) =>
    serverId ? state.servers.find((server) => server.id === serverId) ?? null : null,
  );
}

export function useChannel(serverId: string | null, channelId: string | null): Channel | null {
  return useWorkspace((state) => {
    if (!serverId || !channelId) return null;
    return (
      state.servers
        .find((server) => server.id === serverId)
        ?.channels.find((channel) => channel.id === channelId) ?? null
    );
  });
}

export function useRoom(roomId: string | null): Room | null {
  return useWorkspace((state) =>
    roomId ? state.rooms.find((room) => room.id === roomId) ?? null : null,
  );
}

export function useScopeMessages(scopeType: MessageScope, scopeId: string): Message[] {
  return useWorkspace((state) => state.messages[scopeKey(scopeType, scopeId)] ?? EMPTY);
}

const EMPTY: Message[] = [];
