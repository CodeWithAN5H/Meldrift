import { describe, expect, it } from 'vitest';
import type { Group, MeldriftServer, Room } from '@/lib/model';
import { sessionDestination, sessionOwnsView } from '@/lib/session/route';

const rooms = [
  { id: 'room-1', name: 'Friday Night', kind: 'game' },
  { id: 'room-2', name: 'Voice Lounge', kind: 'voice' },
] as Room[];

const groups = [{ id: 'group-1', name: 'The Crew' }] as Group[];

const servers = [
  {
    id: 'server-1',
    name: 'Meldrift HQ',
    channels: [
      { id: 'channel-1', name: 'General' },
      { id: 'channel-2', name: 'Squad Voice' },
    ],
  },
] as MeldriftServer[];

/* The compact dock and the full session surface both derive from these two
   helpers. These cases pin down navigation identity so a session cannot be
   rendered twice, or hidden while its full surface is still on screen. */

describe('sessionOwnsView', () => {
  it('claims a room only while that room is open', () => {
    expect(sessionOwnsView({ kind: 'room', roomId: 'room-1' }, 'room-1')).toBe(true);
    expect(sessionOwnsView({ kind: 'room', roomId: 'room-2' }, 'room-1')).toBe(false);
  });

  it('claims the messages destination that contains the group', () => {
    expect(sessionOwnsView({ kind: 'messages', groupId: 'group-1' }, 'group-1')).toBe(true);
    expect(sessionOwnsView({ kind: 'messages', groupId: 'group-2' }, 'group-1')).toBe(false);
    expect(sessionOwnsView({ kind: 'messages' }, 'group-1')).toBe(false);
  });

  it('claims a server only on the matching voice channel', () => {
    expect(
      sessionOwnsView(
        { kind: 'server', serverId: 'server-1', channelId: 'channel-2' },
        'channel-2',
      ),
    ).toBe(true);
    expect(
      sessionOwnsView(
        { kind: 'server', serverId: 'server-1', channelId: 'channel-1' },
        'channel-2',
      ),
    ).toBe(false);
  });

  it('does not claim unrelated destinations', () => {
    expect(sessionOwnsView({ kind: 'rooms' }, 'room-1')).toBe(false);
    expect(sessionOwnsView({ kind: 'settings' }, 'room-1')).toBe(false);
    expect(sessionOwnsView({ kind: 'room', roomId: 'room-1' }, null)).toBe(false);
  });
});

describe('sessionDestination', () => {
  it('routes a room session back to its room', () => {
    expect(sessionDestination('room-2', rooms, groups, servers)).toEqual({
      kind: 'room',
      name: 'Voice Lounge',
      view: { kind: 'room', roomId: 'room-2' },
    });
  });

  it('routes a group session back to messages', () => {
    expect(sessionDestination('group-1', rooms, groups, servers)).toEqual({
      kind: 'group',
      name: 'The Crew',
      view: { kind: 'messages', groupId: 'group-1' },
    });
  });

  it('routes a server voice channel back to that channel', () => {
    expect(sessionDestination('channel-2', rooms, groups, servers)).toEqual({
      kind: 'server',
      name: 'Squad Voice · Meldrift HQ',
      view: { kind: 'server', serverId: 'server-1', channelId: 'channel-2' },
    });
  });

  it('returns nothing for a stale or empty scope', () => {
    expect(sessionDestination(null, rooms, groups, servers)).toBeNull();
    expect(sessionDestination('deleted-room', rooms, groups, servers)).toBeNull();
  });
});
