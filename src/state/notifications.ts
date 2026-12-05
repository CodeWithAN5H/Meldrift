import { create } from 'zustand';
import type { FriendRequestView } from '@shared/protocol';
import type { View } from './ui';

/* --------------------------------------------------------------------------
   The inbox records events this client actually received. Friend requests are
   seeded from the server bootstrap (they are persisted server-side); message
   and room events are recorded as they arrive. Notification records themselves
   are a client cache, not server history: the design permits no new server
   schema for notifications.
   -------------------------------------------------------------------------- */

export type NotificationKind = 'message' | 'request' | 'room' | 'server';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  actorName: string;
  actorColor: string;
  route?: View;
}

interface NotificationState {
  items: AppNotification[];
  push: (input: Omit<AppNotification, 'read'> & { read?: boolean }) => void;
  syncFriendRequests: (requests: FriendRequestView[]) => void;
  removeRequest: (userId: string) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clear: () => void;
}

const STORAGE_KEY = 'meldrift.inbox.v1';
const MAX_ITEMS = 120;

function persist(items: AppNotification[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // A full or blocked storage area must not break live notifications.
  }
}

function isRoute(value: unknown): value is View {
  if (!value || typeof value !== 'object') return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === 'home' ||
    kind === 'friends' ||
    kind === 'messages' ||
    kind === 'rooms' ||
    kind === 'games' ||
    kind === 'settings' ||
    kind === 'server' ||
    kind === 'room'
  );
}

function load(): AppNotification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is AppNotification => {
        if (!item || typeof item !== 'object') return false;
        const row = item as Partial<AppNotification>;
        return (
          typeof row.id === 'string' &&
          (row.kind === 'message' ||
            row.kind === 'request' ||
            row.kind === 'room' ||
            row.kind === 'server') &&
          typeof row.title === 'string' &&
          typeof row.body === 'string' &&
          typeof row.createdAt === 'number' &&
          typeof row.read === 'boolean' &&
          typeof row.actorName === 'string' &&
          typeof row.actorColor === 'string'
        );
      })
      .map((item) => ({
        ...item,
        title: item.title.slice(0, 120),
        body: item.body.slice(0, 300),
        route: isRoute(item.route) ? item.route : undefined,
      }))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export const useNotifications = create<NotificationState>((set) => ({
  items: load(),

  push: (input) =>
    set((state) => {
      const item: AppNotification = { ...input, read: input.read ?? false };
      const next = [item, ...state.items.filter((entry) => entry.id !== item.id)]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_ITEMS);
      persist(next);
      return { items: next };
    }),

  syncFriendRequests: (requests) =>
    set((state) => {
      const known = new Set(state.items.map((item) => item.id));
      const additions = requests
        .map((request) => ({ request, id: `request:${request.userId}` }))
        .filter((entry) => !known.has(entry.id))
        .map<AppNotification>(({ request, id }) => ({
          id,
          kind: 'request',
          title: `${request.displayName} sent you a friend request`,
          body: `@${request.username}`,
          createdAt: request.createdAt,
          read: false,
          actorName: request.displayName,
          actorColor: request.avatarColor,
          route: { kind: 'friends' },
        }));
      if (additions.length === 0) return state;
      const next = [...additions, ...state.items]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_ITEMS);
      persist(next);
      return { items: next };
    }),

  removeRequest: (userId) =>
    set((state) => {
      const next = state.items.filter((item) => item.id !== `request:${userId}`);
      persist(next);
      return { items: next };
    }),

  markRead: (id) =>
    set((state) => {
      if (!state.items.some((item) => item.id === id && !item.read)) return state;
      const next = state.items.map((item) => (item.id === id ? { ...item, read: true } : item));
      persist(next);
      return { items: next };
    }),

  markAllRead: () =>
    set((state) => {
      if (state.items.every((item) => item.read)) return state;
      const next = state.items.map((item) => ({ ...item, read: true }));
      persist(next);
      return { items: next };
    }),

  clear: () => {
    persist([]);
    set({ items: [] });
  },
}));
