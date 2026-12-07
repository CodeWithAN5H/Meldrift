import type { Group, MeldriftServer, Room } from '@/lib/model';
import type { View } from '@/state/ui';

export type SessionScope = 'room' | 'group' | 'server';

export interface SessionDestination {
  view: View;
  kind: SessionScope;
  name: string;
}

/**
 * The destination that owns an active media scope. The compact dock uses the
 * same resolver as navigation so it cannot invent a second route for a room,
 * group or server voice channel.
 */
export function sessionDestination(
  id: string | null,
  rooms: Room[],
  groups: Group[],
  servers: MeldriftServer[],
): SessionDestination | null {
  if (!id) return null;

  const room = rooms.find((item) => item.id === id);
  if (room) {
    return { kind: 'room', name: room.name, view: { kind: 'room', roomId: room.id } };
  }

  const group = groups.find((item) => item.id === id);
  if (group) {
    return { kind: 'group', name: group.name, view: { kind: 'messages', groupId: group.id } };
  }

  for (const server of servers) {
    const channel = server.channels.find((item) => item.id === id);
    if (channel) {
      return {
        kind: 'server',
        name: `${channel.name} · ${server.name}`,
        view: { kind: 'server', serverId: server.id, channelId: channel.id },
      };
    }
  }

  return null;
}

/**
 * True only while the current destination renders the full session interface
 * for this scope. The compact dock must not mount at the same time.
 */
export function sessionOwnsView(view: View, id: string | null): boolean {
  if (!id) return false;
  switch (view.kind) {
    case 'room':
      return view.roomId === id;
    case 'messages':
      return view.groupId === id;
    case 'server':
      return view.channelId === id;
    default:
      return false;
  }
}
