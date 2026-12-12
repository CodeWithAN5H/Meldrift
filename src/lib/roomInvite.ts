/* Room invites travel as a plain message body, so they sync through the same
   path as text and need no new protocol field. The body carries the code only;
   ChatThread renders it as a card with a Join action. */

export const ROOM_INVITE_PREFIX = 'meldrift:room:';

const INVITE_CODE = /^[A-HJ-NP-Z2-9]{7}$/;

export function roomInviteBody(code: string): string {
  return `${ROOM_INVITE_PREFIX}${code.trim().toUpperCase()}`;
}

/** Returns the invite code for an invite message, or null for ordinary text. */
export function parseRoomInvite(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed.toLowerCase().startsWith(ROOM_INVITE_PREFIX)) return null;
  const code = trimmed.slice(ROOM_INVITE_PREFIX.length).trim().toUpperCase();
  return INVITE_CODE.test(code) ? code : null;
}
