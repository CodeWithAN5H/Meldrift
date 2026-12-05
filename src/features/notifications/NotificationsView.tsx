import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCheck,
  Gamepad2,
  MessageSquare,
  Moon,
  Server as ServerIcon,
  UserPlus,
} from 'lucide-react';
import { useNotifications, type AppNotification } from '@/state/notifications';
import { useNetwork } from '@/state/network';
import { useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState } from '@/components/ui';
import { relativeTime } from '@/lib/format';
import './notifications.css';

type InboxFilter = 'all' | 'messages' | 'requests' | 'rooms' | 'servers';

const FILTERS: Array<{ id: InboxFilter; label: string; icon: typeof Bell }> = [
  { id: 'all', label: 'All', icon: Bell },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'requests', label: 'Friend requests', icon: UserPlus },
  { id: 'rooms', label: 'Rooms', icon: Gamepad2 },
  { id: 'servers', label: 'Servers', icon: ServerIcon },
];

function filterMatches(item: AppNotification, filter: InboxFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'messages') return item.kind === 'message';
  if (filter === 'requests') return item.kind === 'request';
  if (filter === 'servers') return item.kind === 'server';
  return item.kind === 'room';
}

function dayBucket(timestamp: number): string {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (timestamp >= start) return 'Today';
  if (timestamp >= start - 86_400_000) return 'Yesterday';
  return 'Earlier';
}

export function NotificationsView() {
  const items = useNotifications((state) => state.items);
  const markRead = useNotifications((state) => state.markRead);
  const markAllRead = useNotifications((state) => state.markAllRead);
  const syncFriendRequests = useNotifications((state) => state.syncFriendRequests);
  const requests = useNetwork((state) => state.requests);
  const acceptRequest = useNetwork((state) => state.acceptRequest);
  const declineRequest = useNetwork((state) => state.declineRequest);
  const dnd = useWorkspace((state) => state.settings.dnd);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const navigate = useUi((state) => state.navigate);
  const pushToast = useUi((state) => state.pushToast);
  const [filter, setFilter] = useState<InboxFilter>('all');

  useEffect(() => {
    syncFriendRequests(requests);
  }, [requests, syncFriendRequests]);

  const unread = items.filter((item) => !item.read).length;
  const pending = new Set(requests.map((request) => request.userId));

  const counts = useMemo(
    () => ({
      all: items.length,
      messages: items.filter((item) => item.kind === 'message').length,
      requests: items.filter((item) => item.kind === 'request').length,
      rooms: items.filter((item) => item.kind === 'room').length,
      servers: items.filter((item) => item.kind === 'server').length,
    }),
    [items],
  );

  const visible = useMemo(
    () => items.filter((item) => filterMatches(item, filter)),
    [filter, items],
  );

  const grouped = useMemo(() => {
    const groups: Array<{ label: string; rows: AppNotification[] }> = [];
    for (const item of visible) {
      const label = dayBucket(item.createdAt);
      const group = groups[groups.length - 1];
      if (group && group.label === label) group.rows.push(item);
      else groups.push({ label, rows: [item] });
    }
    return groups;
  }, [visible]);

  const open = (item: AppNotification) => {
    markRead(item.id);
    if (item.route) navigate(item.route);
  };

  return (
    <div className="md-notifications">
      <aside className="md-notifications__nav" aria-label="Inbox filters">
        <header className="md-notifications__navhead">
          <span className="md-notifications__mark" aria-hidden="true">
            <Bell size={16} />
          </span>
          <div>
            <h1>Inbox</h1>
            <p>
              {unread} unread · {requests.length}{' '}
              {requests.length === 1 ? 'request' : 'requests'}
            </p>
          </div>
        </header>

        <nav className="md-notifications__navbody">
          {FILTERS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="md-notifications__navitem"
                data-active={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                <Icon size={15} />
                <span>{item.label}</span>
                <span className="md-notifications__count">{counts[item.id]}</span>
              </button>
            );
          })}
        </nav>

        <footer className="md-notifications__navfoot">
          <button
            type="button"
            className="md-notifications__dnd"
            data-on={dnd}
            aria-pressed={dnd}
            onClick={() => {
              const next = !dnd;
              void updateSettings({ dnd: next });
              pushToast(
                next
                  ? 'Do not disturb on — toasts are paused'
                  : 'Do not disturb off — toasts resume',
                'info',
              );
            }}
          >
            <span className="md-notifications__dndicon" aria-hidden="true">
              {dnd ? <Moon size={15} /> : <BellOff size={15} />}
            </span>
            <span>
              <span className="md-notifications__dndtitle">
                {dnd ? 'Do not disturb on' : 'Do not disturb'}
              </span>
              <span className="md-notifications__dndhint">
                {dnd ? 'Toasts paused; the inbox still records' : 'Pause in-app toasts'}
              </span>
            </span>
          </button>
        </footer>
      </aside>

      <section className="md-notifications__main" aria-label="Notifications">
        <header className="md-notifications__top">
          <div>
            <h2>Inbox</h2>
            <p>
              {unread} unread · {requests.length}{' '}
              {requests.length === 1 ? 'friend request waiting' : 'friend requests waiting'}
            </p>
          </div>
          <Button
            size="sm"
            icon={<CheckCheck size={14} />}
            disabled={unread === 0}
            onClick={() => markAllRead()}
          >
            Mark all read
          </Button>
        </header>

        <div className="md-notifications__list">
          {visible.length === 0 ? (
            <div className="md-card md-notifications__empty">
              <EmptyState
                icon={dnd ? <Moon size={20} /> : <Bell size={20} />}
                title={filter === 'all' ? 'Nothing here yet' : 'No notifications in this filter'}
                text={
                  filter === 'all'
                    ? 'New messages, friend requests and room changes will appear here.'
                    : 'Switch filters to see the rest of your inbox.'
                }
              />
            </div>
          ) : (
            grouped.map((group) => (
              <section key={group.label} className="md-notifications__group">
                <h3>{group.label}</h3>
                {group.rows.map((item) => {
                  const isPending =
                    item.kind === 'request' && pending.has(item.id.replace('request:', ''));
                  return (
                    <article
                      key={item.id}
                      className="md-notification"
                      data-unread={!item.read}
                      data-kind={item.kind}
                    >
                      <span className="md-notification__dot" aria-hidden="true" />
                      <Avatar
                        name={item.actorName}
                        color={item.actorColor}
                        size={30}
                        className="md-notification__avatar"
                      />
                      <div className="md-notification__body">
                        <p className="md-notification__title">{item.title}</p>
                        <p className="md-notification__detail">
                          {item.kind === 'request' ? 'Friend request' : item.kind === 'room' ? 'Room activity' : 'Direct message'}
                          <span aria-hidden="true">·</span>
                          {item.body}
                        </p>
                        <div className="md-notification__actions">
                          {item.kind === 'request' && isPending ? (
                            <>
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => {
                                  markRead(item.id);
                                  void acceptRequest(item.id.replace('request:', ''));
                                }}
                              >
                                Accept
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  markRead(item.id);
                                  void declineRequest(item.id.replace('request:', ''));
                                }}
                              >
                                Ignore
                              </Button>
                            </>
                          ) : item.route ? (
                            <Button size="sm" onClick={() => open(item)}>
                              Open
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      <time className="md-notification__time" dateTime={new Date(item.createdAt).toISOString()}>
                        {relativeTime(item.createdAt)}
                      </time>
                    </article>
                  );
                })}
              </section>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
