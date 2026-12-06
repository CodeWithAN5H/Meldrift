import type { ChannelKind, MessageScope } from '@/lib/model';
import { searchScopeKey } from './messageIndex';

export interface SearchAccessSource {
  rooms: ReadonlyArray<{ id: string }>;
  groups: ReadonlyArray<{ id: string }>;
  friends: ReadonlyArray<{ id: string }>;
  servers: ReadonlyArray<{
    channels: ReadonlyArray<{ id: string; kind: ChannelKind }>;
  }>;
}

/**
 * The only scopes the signed-in user may search. Rooms, Groups, friends and
 * Servers are already the server-filtered memberships in the workspace, so a
 * removed membership disappears here on the next render.
 */
export function allowedSearchScopes(source: SearchAccessSource): Set<string> {
  const allowed = new Set<string>();
  const add = (scopeType: MessageScope, id: string) => {
    if (id) allowed.add(searchScopeKey(scopeType, id));
  };
  for (const room of source.rooms) add('room', room.id);
  for (const group of source.groups) add('group', group.id);
  for (const friend of source.friends) add('dm', friend.id);
  for (const server of source.servers) {
    for (const channel of server.channels) {
      if (channel.kind === 'text') add('channel', channel.id);
    }
  }
  return allowed;
}
