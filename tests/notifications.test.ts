import { beforeEach, describe, expect, it } from 'vitest';
import { useNotifications } from '../src/state/notifications';
import { defaultSettings, sanitizeSettings } from '../src/lib/model';

const request = {
  userId: 'friend-1',
  username: 'riya',
  displayName: 'Riya',
  avatarColor: '#84a9b8',
  createdAt: 1_700_000_000_000,
};

describe('notification inbox', () => {
  beforeEach(() => {
    useNotifications.setState({ items: [] });
  });

  it('seeds friend requests once and keeps them unread', () => {
    const store = useNotifications.getState();
    store.syncFriendRequests([request]);
    store.syncFriendRequests([request]);

    const items = useNotifications.getState().items;
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('request:friend-1');
    expect(items[0].read).toBe(false);
    expect(items[0].route).toEqual({ kind: 'friends' });
  });

  it('removes a request notification when it is accepted or ignored', () => {
    const store = useNotifications.getState();
    store.syncFriendRequests([request]);
    store.removeRequest('friend-1');
    expect(useNotifications.getState().items).toHaveLength(0);
  });

  it('marks one item and then the whole inbox read', () => {
    const store = useNotifications.getState();
    store.push({
      id: 'message:1',
      kind: 'message',
      title: 'Riya sent you a message',
      body: 'On in five.',
      createdAt: 2,
      actorName: 'Riya',
      actorColor: '#84a9b8',
      route: { kind: 'messages', friendId: 'friend-1' },
    });
    store.syncFriendRequests([request]);

    useNotifications.getState().markRead('message:1');
    expect(useNotifications.getState().items.find((item) => item.id === 'message:1')?.read).toBe(true);
    expect(useNotifications.getState().items.some((item) => !item.read)).toBe(true);

    useNotifications.getState().markAllRead();
    expect(useNotifications.getState().items.every((item) => item.read)).toBe(true);
  });

  it('keeps notification ids unique and newest first', () => {
    const store = useNotifications.getState();
    store.push({
      id: 'message:1',
      kind: 'message',
      title: 'First',
      body: 'One',
      createdAt: 10,
      actorName: 'Riya',
      actorColor: '#84a9b8',
    });
    store.push({
      id: 'message:2',
      kind: 'message',
      title: 'Second',
      body: 'Two',
      createdAt: 20,
      actorName: 'Kabir',
      actorColor: '#cf9470',
    });
    store.push({
      id: 'message:2',
      kind: 'message',
      title: 'Second edited',
      body: 'Two',
      createdAt: 20,
      actorName: 'Kabir',
      actorColor: '#cf9470',
    });

    const items = useNotifications.getState().items;
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.id)).toEqual(['message:2', 'message:1']);
    expect(items[0].title).toBe('Second edited');
  });
});

describe('do not disturb preference', () => {
  it('defaults off and survives settings sanitising', () => {
    expect(defaultSettings().dnd).toBe(false);
    expect(sanitizeSettings({ dnd: true }).dnd).toBe(true);
    expect(sanitizeSettings({ dnd: 'yes' as never }).dnd).toBe(false);
  });
});
