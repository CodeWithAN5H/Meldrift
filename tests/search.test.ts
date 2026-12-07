import { beforeEach, describe, expect, it } from 'vitest';
import type { Message, MessageScope } from '@/lib/model';
import {
  SEARCH_RESULT_LIMIT,
  SEARCH_SCOPE_LIMIT,
  destinationForScope,
  messageSearch,
  searchScopeKey,
} from '@/lib/search/messageIndex';
import { allowedSearchScopes } from '@/lib/search/access';
import { ftsQueryFor, searchLimit } from '@shared/search';

function message(
  id: string,
  scopeType: MessageScope,
  scopeId: string,
  body: string,
  createdAt = 1,
  authorName = 'Player One',
): Message {
  return {
    id,
    scopeType,
    scopeId,
    authorId: `author-${authorName}`,
    authorName,
    body,
    createdAt,
  };
}

const ALLOWED = new Set([
  'dm:friend-1',
  'group:group-1',
  'channel:channel-1',
  'room:room-1',
]);

beforeEach(() => {
  messageSearch.clear();
});

describe('M5a in-memory search index', () => {
  it('finds messages in DMs, Groups, server text channels and Rooms', () => {
    messageSearch.replaceAll(
      [
        message('dm-1', 'dm', 'friend-1', 'ready for the raid?', 10),
        message('group-1', 'group', 'group-1', 'group raid starts at eight', 20),
        message('channel-1', 'channel', 'channel-1', 'channel raid plan', 30),
        message('room-1', 'room', 'room-1', 'room raid night', 40),
      ],
      ALLOWED,
    );

    const hits = messageSearch.query('raid', ALLOWED);
    expect(hits.map((hit) => hit.message.id)).toEqual([
      'room-1',
      'channel-1',
      'group-1',
      'dm-1',
    ]);
    expect(hits.map((hit) => hit.message.scopeType).sort()).toEqual([
      'channel',
      'dm',
      'group',
      'room',
    ]);
  });

  it('deduplicates repeated pages and refreshes an edited message', () => {
    const original = message('same-id', 'group', 'group-1', 'old wording', 10);
    messageSearch.syncScope('group', 'group-1', [original], ALLOWED);
    messageSearch.syncScope('group', 'group-1', [original, original], ALLOWED);

    expect(messageSearch.stats()).toEqual({ messages: 1, scopes: 1 });
    expect(messageSearch.query('old', ALLOWED)).toHaveLength(1);

    messageSearch.syncScope(
      'group',
      'group-1',
      [{ ...original, body: 'new wording' }],
      ALLOWED,
    );
    expect(messageSearch.stats().messages).toBe(1);
    expect(messageSearch.query('old', ALLOWED)).toHaveLength(0);
    expect(messageSearch.query('new', ALLOWED)[0]?.snippet).toBe('new wording');
  });

  it('updates incrementally and removes deleted messages', () => {
    messageSearch.syncScope(
      'channel',
      'channel-1',
      [message('incoming-1', 'channel', 'channel-1', 'incoming launch code', 10)],
      ALLOWED,
    );
    expect(messageSearch.query('launch', ALLOWED)).toHaveLength(1);

    messageSearch.syncScope(
      'channel',
      'channel-1',
      [message('incoming-2', 'channel', 'channel-1', 'second launch update', 20)],
      ALLOWED,
    );
    expect(messageSearch.query('launch', ALLOWED).map((hit) => hit.message.id)).toEqual([
      'incoming-2',
      'incoming-1',
    ]);

    messageSearch.removeMessage('incoming-1');
    expect(messageSearch.query('launch', ALLOWED).map((hit) => hit.message.id)).toEqual([
      'incoming-2',
    ]);
  });

  it('does not index an unauthorized scope and never returns a stale one', () => {
    const denied = new Set(['dm:friend-1']);
    messageSearch.sync(
      [
        message('dm-1', 'dm', 'friend-1', 'private dm', 10),
        message('group-1', 'group', 'group-1', 'private group', 20),
      ],
      denied,
    );

    expect(messageSearch.stats().messages).toBe(1);
    expect(messageSearch.query('private', denied).map((hit) => hit.message.id)).toEqual([
      'dm-1',
    ]);

    messageSearch.retainScopes(new Set());
    expect(messageSearch.query('private', denied)).toHaveLength(0);
    expect(messageSearch.stats()).toEqual({ messages: 0, scopes: 0 });
  });

  it('drops an indexed conversation when membership is removed', () => {
    messageSearch.replaceAll(
      [
        message('group-1', 'group', 'group-1', 'group secret', 10),
        message('room-1', 'room', 'room-1', 'room secret', 20),
      ],
      ALLOWED,
    );
    const remaining = new Set(['group:group-1']);
    messageSearch.retainScopes(remaining);

    expect(messageSearch.query('secret', remaining).map((hit) => hit.message.id)).toEqual([
      'group-1',
    ]);
    expect(messageSearch.query('secret', ALLOWED).map((hit) => hit.message.scopeType)).toEqual([
      'group',
    ]);
  });

  it('matches every token, sender names, snippets and timestamps', () => {
    const body =
      'Rohan: the scheduled maintenance window starts after midnight and the patch notes are in the pinned message';
    messageSearch.replaceAll(
      [message('snippet-1', 'dm', 'friend-1', body, 1_700_000_000_000, 'Rohan')],
      ALLOWED,
    );

    const byBody = messageSearch.query('maintenance midnight', ALLOWED);
    expect(byBody).toHaveLength(1);
    expect(byBody[0].snippet.length).toBeLessThanOrEqual(142);
    expect(byBody[0].snippet).toContain('maintenance');
    expect(byBody[0].message.authorName).toBe('Rohan');
    expect(byBody[0].message.createdAt).toBe(1_700_000_000_000);

    expect(messageSearch.query('rohan', ALLOWED)).toHaveLength(1);
    expect(messageSearch.query('maintenance absent', ALLOWED)).toHaveLength(0);
    expect(messageSearch.query('nothing-here', ALLOWED)).toHaveLength(0);
    expect(messageSearch.query('   ', ALLOWED)).toHaveLength(0);
  });

  it('bounds one conversation and the whole index without duplicating ids', () => {
    const many = Array.from({ length: SEARCH_SCOPE_LIMIT + 50 }, (_, index) =>
      message(`bounded-${index}`, 'room', 'room-1', `bounded message ${index}`, index),
    );
    messageSearch.syncScope('room', 'room-1', many, ALLOWED);
    expect(messageSearch.stats().messages).toBe(SEARCH_SCOPE_LIMIT);

    const hits = messageSearch.query('bounded', ALLOWED, 1000);
    expect(hits).toHaveLength(SEARCH_RESULT_LIMIT);
    expect(new Set(hits.map((hit) => hit.message.id)).size).toBe(SEARCH_RESULT_LIMIT);
  });

  it('maps every result type to the right conversation destination', () => {
    const servers = [
      {
        id: 'server-1',
        channels: [
          { id: 'channel-1', kind: 'text' as const },
          { id: 'voice-1', kind: 'voice' as const },
        ],
      },
    ];
    expect(destinationForScope('dm', 'friend-1', servers)).toEqual({
      kind: 'messages',
      friendId: 'friend-1',
    });
    expect(destinationForScope('group', 'group-1', servers)).toEqual({
      kind: 'messages',
      groupId: 'group-1',
    });
    expect(destinationForScope('channel', 'channel-1', servers)).toEqual({
      kind: 'server',
      serverId: 'server-1',
      channelId: 'channel-1',
    });
    expect(destinationForScope('room', 'room-1', servers)).toEqual({
      kind: 'room',
      roomId: 'room-1',
    });
    expect(destinationForScope('channel', 'voice-1', servers)).toBeNull();
    expect(destinationForScope('channel', 'missing', servers)).toBeNull();
  });

  it('builds a bounded prefix query that user punctuation cannot escape', () => {
    expect(ftsQueryFor('  Launch   window ')).toBe('"launch"* AND "window"*');
    expect(ftsQueryFor('launch" OR "secret')).toBe(
      '"launch"* AND "or"* AND "secret"*',
    );
    expect(ftsQueryFor('🔥🔥')).toBeNull();
    expect(ftsQueryFor('one two three four five six seven eight nine ten')).toBe(
      '"one"* AND "two"* AND "three"* AND "four"* AND "five"* AND "six"* AND "seven"* AND "eight"*',
    );
    expect(searchLimit('999')).toBe(200);
    expect(searchLimit('abc')).toBe(50);
    expect(searchLimit('0')).toBe(1);
  });

  it('derives allowed scopes only from current memberships', () => {
    const allowed = allowedSearchScopes({
      rooms: [{ id: 'room-1' }],
      groups: [{ id: 'group-1' }],
      friends: [{ id: 'friend-1' }],
      servers: [
        {
          channels: [
            { id: 'channel-1', kind: 'text' },
            { id: 'voice-1', kind: 'voice' },
          ],
        },
      ],
    });

    expect([...allowed].sort()).toEqual([
      searchScopeKey('channel', 'channel-1'),
      searchScopeKey('dm', 'friend-1'),
      searchScopeKey('group', 'group-1'),
      searchScopeKey('room', 'room-1'),
    ]);
    expect(allowed.has('channel:voice-1')).toBe(false);
  });
});
