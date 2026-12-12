import type { ServerMember } from './model';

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
