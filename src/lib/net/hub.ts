import type {
  Channel,
  ChannelKind,
  Group,
  MeldriftServer,
  Message,
  MessageScope,
  Room,
} from '@/lib/model';

/* --------------------------------------------------------------------------
   The seam between the workspace store and the network store.

   workspace.ts needs to know whether it is online without importing the
   network store (which imports workspace), so the network store installs a
   small adapter here while connected and removes it on sign-out.
   -------------------------------------------------------------------------- */

export interface RemoteSearchHit {
  message: Message;
  snippet: string;
  rank: number;
}

export interface RemoteAdapter {
  serverUrl: string;
  userId: string;
  createRoom(input: { name: string; kind: 'game' | 'voice'; gameTitle: string | null }): Promise<Room>;
  loadMessages(scopeType: MessageScope, scopeId: string): Promise<Message[]>;
  /** Read-only warm-up for search; never creates a DM conversation. */
  loadSearchMessages(scopeType: MessageScope, scopeId: string): Promise<Message[]>;
  /** Persistent server-side search. The server applies current membership. */
  searchMessages(query: string): Promise<RemoteSearchHit[]>;
  sendMessage(scopeType: MessageScope, scopeId: string, body: string): Promise<Message>;
  joinRoom(code: string): Promise<Room>;
  deleteRoom(roomId: string): Promise<void>;
  removeFriend(userId: string): Promise<void>;
  createServer(name: string): Promise<MeldriftServer>;
  joinServer(code: string): Promise<MeldriftServer>;
  leaveServer(serverId: string): Promise<void>;
  deleteServer(serverId: string): Promise<void>;
  createChannel(serverId: string, input: { name: string; kind: ChannelKind }): Promise<Channel>;
  deleteChannel(serverId: string, channelId: string): Promise<void>;
  markChannelRead(channelId: string): Promise<void>;
  createGroup(name: string): Promise<Group>;
  joinGroup(token: string): Promise<Group>;
  createGroupInvite(groupId: string): Promise<{ token: string; expiresAt: number }>;
  leaveGroup(groupId: string): Promise<void>;
  deleteGroup(groupId: string): Promise<void>;
}

let adapter: RemoteAdapter | null = null;

export function setRemoteAdapter(next: RemoteAdapter | null): void {
  adapter = next;
}

export function getRemoteAdapter(): RemoteAdapter | null {
  return adapter;
}
