import { describe, expect, it } from 'vitest';
import { groupServerMembers, serverVoiceMemberIds } from '../src/lib/serverRoster';
import type { ServerMember } from '../src/lib/model';

function member(id: string, presence: ServerMember['presence']): ServerMember {
  return {
    userId: id,
    username: id,
    displayName: id,
    avatarColor: '#2ee6c5',
    role: 'member',
    presence,
    joinedAt: 1,
  };
}

describe('groupServerMembers', () => {
  const members = [
    member('kai', 'online'),
    member('aria', 'online'),
    member('maya', 'idle'),
    member('zane', 'offline'),
  ];

  it('puts known voice participants first and never twice', () => {
    const groups = groupServerMembers(members, new Set(['aria', 'maya']));
    expect(groups.inVoice.map((item) => item.userId)).toEqual(['aria', 'maya']);
    expect(groups.online.map((item) => item.userId)).toEqual(['kai']);
    expect(groups.offline.map((item) => item.userId)).toEqual(['zane']);
  });

  it('keeps presence groups unchanged when no voice roster is known', () => {
    const groups = groupServerMembers(members, new Set());
    expect(groups.inVoice).toHaveLength(0);
    expect(groups.online.map((item) => item.userId)).toEqual(['kai', 'aria', 'maya']);
    expect(groups.offline.map((item) => item.userId)).toEqual(['zane']);
  });

  it('ignores ids that are not in the roster', () => {
    const groups = groupServerMembers(members, new Set(['ghost']));
    expect(groups.inVoice).toHaveLength(0);
    expect(groups.online).toHaveLength(3);
  });
});

describe('serverVoiceMemberIds', () => {
  const participants = {
    kai: { userId: 'kai' },
    aria: { userId: 'aria' },
  };

  it('lists everyone in the connected voice channel of this server', () => {
    expect([...serverVoiceMemberIds(['voice-a', 'voice-b'], 'voice-a', participants)]).toEqual([
      'kai',
      'aria',
    ]);
  });

  it('names nobody when the connected room belongs to another server', () => {
    expect(serverVoiceMemberIds(['voice-a'], 'other-server-voice', participants).size).toBe(0);
  });

  it('names nobody when the connected room is not a voice channel here', () => {
    expect(serverVoiceMemberIds(['voice-a'], 'text-a', participants).size).toBe(0);
  });

  it('names nobody when this PC is not in voice at all', () => {
    expect(serverVoiceMemberIds(['voice-a'], null, participants).size).toBe(0);
  });

  it('counts every participant once the connected channel matches', () => {
    const ids = serverVoiceMemberIds(['voice-a'], 'voice-a', participants);
    expect([...ids]).toEqual(['kai', 'aria']);
  });
});
