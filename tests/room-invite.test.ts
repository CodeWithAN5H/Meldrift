import { describe, expect, it } from 'vitest';
import { parseRoomInvite, roomInviteBody } from '../src/lib/roomInvite';

describe('room invite messages', () => {
  it('round-trips a code', () => {
    const body = roomInviteBody('x9k2m4q');
    expect(body).toBe('meldrift:room:X9K2M4Q');
    expect(parseRoomInvite(body)).toBe('X9K2M4Q');
  });

  it('leaves ordinary text alone', () => {
    expect(parseRoomInvite('ready for the next turn?')).toBeNull();
    expect(parseRoomInvite('meldrift:room:')).toBeNull();
    expect(parseRoomInvite('meldrift:room:TOO-LONG-CODE')).toBeNull();
  });

  it('rejects codes with ambiguous characters', () => {
    expect(parseRoomInvite('meldrift:room:O0I1ABC')).toBeNull();
  });

  it('accepts surrounding whitespace and lower case', () => {
    expect(parseRoomInvite('  meldrift:room:x9k2m4q  ')).toBe('X9K2M4Q');
  });
});
