import { useMemo } from 'react';
import {
  ChevronRight,
  Hash,
  MessageSquare,
  Phone,
  Plus,
  UserPlus,
} from 'lucide-react';
import { useWorkspace, scopeKey } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState } from '@/components/ui';
import { relativeTime } from '@/lib/format';
import type { Friend, Message, Room } from '@/lib/model';
import './home.css';

export function HomeView() {
  const rooms = useWorkspace((state) => state.rooms);
  const friends = useWorkspace((state) => state.friends);
  const groups = useWorkspace((state) => state.groups);
  const servers = useWorkspace((state) => state.servers);
  const messages = useWorkspace((state) => state.messages);
  const online = useNetwork((state) => state.status === 'online');
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);

  const visibleFriends = useMemo(
    () =>
      friends
        .filter((friend) => friend.presence === 'online')
        .sort((a, b) => a.displayName.localeCompare(b.displayName))
        .slice(0, 4),
    [friends],
  );

  const recentRooms = useMemo(
    () => [...rooms].sort((a, b) => b.lastActiveAt - a.lastActiveAt).slice(0, 4),
    [rooms],
  );

  const conversations = useMemo(() => {
    return friends
      .map((friend) => {
        const thread = messages[scopeKey('dm', friend.id)] ?? [];
        return { friend, latest: thread.length ? thread[thread.length - 1] : null };
      })
      .filter((entry): entry is { friend: Friend; latest: Message } => Boolean(entry.latest))
      .sort((a, b) => b.latest.createdAt - a.latest.createdAt)
      .slice(0, 4);
  }, [friends, messages]);

  const activity = useMemo(() => {
    const people = new Map(friends.map((friend) => [friend.id, friend.displayName]));
    const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
    const groupNames = new Map(groups.map((group) => [group.id, group.name]));
    const channelNames = new Map(
      servers.flatMap((server) =>
        server.channels.map((channel) => [channel.id, `#${channel.name}`] as const),
      ),
    );
    const entries: Array<{
      key: string;
      name: string;
      scope: string;
      body: string;
      at: number;
    }> = [];

    for (const [key, thread] of Object.entries(messages)) {
      const latest = thread[thread.length - 1];
      if (!latest) continue;
      const [scope, id] = key.split(':');
      const isDm = scope === 'dm';
      const isGroup = scope === 'group';
      const isChannel = scope === 'channel';
      const name = isDm
        ? (people.get(id) ?? 'Direct message')
        : isGroup
          ? (groupNames.get(id) ?? 'Group')
          : isChannel
            ? (channelNames.get(id) ?? 'Channel')
            : (roomNames.get(id) ?? 'Room');
      entries.push({
        key,
        name,
        scope: isDm
          ? 'private message'
          : isGroup
            ? 'group message'
            : isChannel
              ? 'server message'
              : 'room message',
        body: latest.body,
        at: latest.createdAt,
      });
    }

    return entries.sort((a, b) => b.at - a.at).slice(0, 4);
  }, [friends, groups, messages, rooms, servers]);

  return (
    <div className="md-home">
      <header className="md-home__head">
        <div>
          <h1 className="md-home__hi">Welcome back</h1>
          <p className="md-home__sub">Your gaming space, at a glance.</p>
        </div>
        <div className="md-home__status" data-online={online}>
          <span className="md-home__statusdot" aria-hidden="true" />
          {online ? 'Connected' : 'Local workspace'}
        </div>
      </header>

      <div className="md-home__quick">
        <QuickButton
          icon={<UserPlus size={16} />}
          label="Add friend"
          onClick={() => openModal('add-friend')}
        />
        <QuickButton
          icon={<Plus size={16} />}
          label="Create room"
          onClick={() => openModal('create-room')}
        />
        <QuickButton
          icon={<Hash size={16} />}
          label="Join room"
          onClick={() => openModal('join-room')}
        />
        <QuickButton
          icon={<Phone size={16} />}
          label="Start a call"
          onClick={() => {
            navigate({ kind: 'rooms' });
            pushToast('Choose a room to start voice.', 'info');
          }}
        />
      </div>

      <div className="md-home__grid">
        <HomeCard
          title="Friends online"
          action="See all"
          onAction={() => navigate({ kind: 'friends' })}
        >
          {visibleFriends.length === 0 ? (
            <HomeEmpty
              icon={<UserPlus size={19} />}
              title="No friends yet"
              actionLabel="Add friend"
              onAction={() => openModal('add-friend')}
            />
          ) : (
            visibleFriends.map((friend) => (
              <button
                key={friend.id}
                type="button"
                className="md-homerow"
                onClick={() => navigate({ kind: 'friends', friendId: friend.id })}
              >
                <Avatar name={friend.displayName} size={30} presence={friend.presence} />
                <span className="md-homerow__body">
                  <span className="md-homerow__name">{friend.displayName}</span>
                  <span className="md-homerow__meta md-homerow__meta--truncate">
                    {friend.note || 'Online'}
                  </span>
                </span>
                {friend.presence === 'online' ? (
                  <span className="md-homerow__dot" aria-hidden="true" />
                ) : null}
              </button>
            ))
          )}
        </HomeCard>

        <HomeCard
          title="Your rooms"
          action="All rooms"
          onAction={() => navigate({ kind: 'rooms' })}
        >
          {recentRooms.length === 0 ? (
            <HomeEmpty
              icon={<Plus size={19} />}
              title="No rooms yet"
              actionLabel="Create"
              onAction={() => openModal('create-room')}
            />
          ) : (
            recentRooms.map((room) => (
              <RoomRow
                key={room.id}
                room={room}
                onOpen={() => navigate({ kind: 'room', roomId: room.id })}
              />
            ))
          )}
        </HomeCard>

        <HomeCard
          title="Recent conversations"
          action="Messages"
          onAction={() => navigate({ kind: 'messages' })}
        >
          {conversations.length === 0 ? (
            <HomeEmpty
              icon={<MessageSquare size={19} />}
              title="No direct messages yet"
              actionLabel="Open friends"
              onAction={() => navigate({ kind: 'friends' })}
            />
          ) : (
            conversations.map(({ friend, latest }) => (
              <button
                key={friend.id}
                type="button"
                className="md-homerow"
                onClick={() => navigate({ kind: 'messages', friendId: friend.id })}
              >
                <Avatar name={friend.displayName} size={30} presence={friend.presence} />
                <span className="md-homerow__body">
                  <span className="md-homerow__name">{friend.displayName}</span>
                  <span className="md-homerow__meta md-homerow__meta--truncate">
                    {latest.body}
                  </span>
                </span>
                <span className="md-homerow__time">{relativeTime(latest.createdAt)}</span>
              </button>
            ))
          )}
        </HomeCard>

        <HomeCard
          title="Recent activity"
          action="Rooms"
          onAction={() => navigate({ kind: 'rooms' })}
        >
          {activity.length === 0 ? (
            <HomeEmpty
              icon={<Hash size={19} />}
              title="No recent activity"
              actionLabel="Open rooms"
              onAction={() => navigate({ kind: 'rooms' })}
            />
          ) : (
            activity.map((entry) => (
              <div key={entry.key} className="md-homeactivity">
                <span className="md-homeactivity__mark" aria-hidden="true">
                  {entry.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="md-homeactivity__body">
                  <span className="md-homeactivity__line">
                    <strong>{entry.name}</strong> · {entry.scope}
                  </span>
                  <span className="md-homeactivity__meta md-homerow__meta--truncate">
                    {entry.body}
                  </span>
                </span>
                <span className="md-homerow__time">{relativeTime(entry.at)}</span>
              </div>
            ))
          )}
        </HomeCard>
      </div>
    </div>
  );
}

function QuickButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="md-quick" onClick={onClick}>
      <span className="md-quick__icon">{icon}</span>
      {label}
    </button>
  );
}

function HomeCard({
  title,
  action,
  onAction,
  children,
}: {
  title: string;
  action: string;
  onAction: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="md-homecard">
      <header className="md-homecard__head">
        <h2 className="md-homecard__title">{title}</h2>
        <button type="button" className="md-homecard__link" onClick={onAction}>
          {action} <ChevronRight size={12} />
        </button>
      </header>
      <div className="md-homecard__body">{children}</div>
    </section>
  );
}

function HomeEmpty({
  icon,
  title,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      compact
      action={
        <Button size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      }
    />
  );
}

function RoomRow({ room, onOpen }: { room: Room; onOpen: () => void }) {
  return (
    <button type="button" className="md-homerow" onClick={onOpen}>
      <span className="md-homerow__square" aria-hidden="true">
        {room.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="md-homerow__body">
        <span className="md-homerow__name">{room.name}</span>
        <span className="md-homerow__meta md-homerow__meta--truncate">
          {room.gameTitle ?? 'Voice room'} · {relativeTime(room.lastActiveAt)}
        </span>
      </span>
      <ChevronRight size={13} className="md-homerow__chev" />
    </button>
  );
}
