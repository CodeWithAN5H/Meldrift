import type { ServerMember } from './model';

export interface VoicePerson {
  userId: string;
}

export interface ServerRosterGroups {
  inVoice: ServerMember[];
  online: ServerMember[];
  offline: ServerMember[];
}

/**
 * Groups a server roster for the members panel.
 *
 * `inVoiceIds` must come from a real voice roster. The panel only knows the
 * channel this PC is connected to, so callers pass an empty set otherwise.
 * In-voice members are removed from the presence groups so nobody appears twice.
 */
export function groupServerMembers(
  members: ServerMember[],
  inVoiceIds: ReadonlySet<string>,
): ServerRosterGroups {
  const inVoice: ServerMember[] = [];
  const online: ServerMember[] = [];
  const offline: ServerMember[] = [];

  for (const member of members) {
    if (inVoiceIds.has(member.userId)) {
      inVoice.push(member);
    } else if (member.presence === 'offline') {
      offline.push(member);
    } else {
      online.push(member);
    }
  }

  return { inVoice, online, offline };
}

/**
 * The member ids to show as "In voice" for one server.
 *
 * Only one channel is ever connected, and only that channel has a roster the
 * app can see. If the connected room is not one of this server's voice
 * channels, the answer is empty rather than a guess.
 */
export function serverVoiceMemberIds(
  voiceChannelIds: Iterable<string>,
  voiceRoomId: string | null,
  participants: Readonly<Record<string, VoicePerson>>,
): Set<string> {
  const ids = new Set<string>();
  if (!voiceRoomId) return ids;
  let connected = false;
  for (const channelId of voiceChannelIds) {
    if (channelId === voiceRoomId) {
      connected = true;
      break;
    }
  }
  if (!connected) return ids;
  for (const person of Object.values(participants)) ids.add(person.userId);
  return ids;
}
