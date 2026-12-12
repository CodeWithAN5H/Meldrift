import { useMemo } from 'react';
import {
  ChevronRight,
  Gamepad2,
  Hash,
  MessageSquare,
  Phone,
  Plus,
  Radio,
  UserPlus,
  Users,
  Play,
} from 'lucide-react';
import { useWorkspace, scopeKey } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState } from '@/components/ui';
import { playUiSound } from '@/lib/audio/uiSounds';
import { relativeTime } from '@/lib/format';
import type { Friend, Message, Room } from '@/lib/model';
import './home.css';

export function HomeView() {
  const rooms = useWorkspace((state) => state.rooms);
  const friends = useWorkspace((state) => state.friends);
  const groups = useWorkspace((state) => state.groups);
  const servers = useWorkspace((state) => state.servers);
  const messages = useWorkspace((state) => state.messages);
  const profile = useWorkspace((state) => state.profile);
  const online = useNetwork((state) => state.status === 'online');
  const members = useNetwork((state) => state.members);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);

  const onlineFriends = useMemo(
    () => friends.filter((friend) => friend.presence === 'online'),
    [friends],
  );

  const visibleFriends = useMemo(
    () =>
      [...onlineFriends]
        .sort((a, b) => a.displayName.localeCompare(b.displayName))
        .slice(0, 4),
    [onlineFriends],
  );

  const recentRooms = useMemo(
    () => [...rooms].sort((a, b) => b.lastActiveAt - a.lastActiveAt).slice(0, 3),
    [rooms],
  );

  /* The spotlight is a real room: the one with the most people in it right
     now, else your most recently used room. Nothing live, no LIVE badge. */
  const spotlight = useMemo(() => {
    const ranked = [...rooms]
      .map((room) => ({
        room,
        people: online ? members[room.id]?.length ?? 0 : 0,
      }))
      .sort(
        (a, b) =>
          b.people - a.people || b.room.lastActiveAt - a.room.lastActiveAt,
      );
    return ranked[0] ?? null;
  }, [members, online, rooms]);

  const conversations = useMemo(() => {
    return friends
      .map((friend) => {
        const thread = messages[scopeKey('dm', friend.id)] ?? [];
        return { friend, latest: thread.length ? thread[thread.length - 1] : null };
      })
      .filter((entry): entry is { friend: Friend; latest: Message } => Boolean(entry.latest))
      .sort((a, b) => b.latest.createdAt - a.latest.createdAt)
      .slice(0, 3);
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
          ? 'Direct message'
          : isGroup
            ? 'Group'
            : isChannel
              ? 'Channel'
              : 'Room',
        body: latest.body,
        at: latest.createdAt,
      });
    }

    return entries.sort((a, b) => b.at - a.at).slice(0, 3);
  }, [friends, groups, messages, rooms, servers]);

  const greeting = profile ? `Welcome back, ${profile.displayName}` : 'Welcome back';
  const summary = online
    ? `${onlineFriends.length} ${onlineFriends.length === 1 ? 'friend is' : 'friends are'} online`
    : 'Local workspace - your data stays on this PC';

  const quick = (event: () => void) => () => {
    playUiSound('click');
    event();
  };

  return (
    <div className="md-home">
      <div className="md-home__ambient" aria-hidden="true" />

      <header className="md-home__head">
        <div className="md-home__intro">
          <h1 className="md-home__hi">{greeting}</h1>
          <p className="md-home__sub">{summary}</p>
        </div>
        <span className="md-home__status" data-online={online}>
          <span className="md-home__statusdot" aria-hidden="true" />
          {online ? 'Connected' : 'Local workspace'}
        </span>
      </header>

      <div className="md-home__quick">
        <button
          type="button"
          className="md-quick md-quick--primary"
          onClick={quick(() => openModal('create-room'))}
        >
          <Plus size={15} />
          Create room
        </button>
        <button type="button" className="md-quick" onClick={quick(() => openModal('join-room'))}>
          <Hash size={15} />
          Join with code
        </button>
        <button
          type="button"
          className="md-quick"
          onClick={quick(() => {
            navigate({ kind: 'rooms' });
            pushToast('Choose a room to start voice.', 'info');
          })}
        >
          <Phone size={15} />
          Start voice
        </button>
        <button type="button" className="md-quick" onClick={quick(() => openModal('add-friend'))}>
          <UserPlus size={15} />
          Add friend
        </button>
      </div>

      <Spotlight
        room={spotlight?.room ?? null}
        people={spotlight?.people ?? 0}
        onOpen={(room) => {
          playUiSound('click');
          navigate({ kind: 'room', roomId: room.id });
        }}
        onCreate={() => openModal('create-room')}
      />

      <div className="md-home__grid">
        <section className="md-homecard">
          <header className="md-homecard__head">
            <h2 className="md-homecard__title">Friends online</h2>
            <span className="md-homecard__count">{onlineFriends.length}</span>
            <button
              type="button"
              className="md-homecard__link"
              onClick={() => navigate({ kind: 'friends' })}
            >
              See all <ChevronRight size={12} />
            </button>
          </header>
          <div className="md-homecard__body">
            {visibleFriends.length === 0 ? (
              <EmptyState
                icon={<UserPlus size={19} />}
                title="No friends online"
                text={friends.length ? 'Everyone is away right now.' : 'Add a friend to start playing together.'}
                compact
                action={
                  <Button size="sm" onClick={() => openModal('add-friend')}>
                    Add friend
                  </Button>
                }
              />
            ) : (
              visibleFriends.map((friend) => (
                <button
                  key={friend.id}
                  type="button"
                  className="md-friendrow"
                  onClick={() => navigate({ kind: 'friends', friendId: friend.id })}
                >
                  <Avatar name={friend.displayName} size={32} presence={friend.presence} />
                  <span className="md-friendrow__body">
                    <span className="md-friendrow__name">{friend.displayName}</span>
                    <span className="md-friendrow__meta md-truncate">
                      {friend.note || 'Online'}
                    </span>
                  </span>
                  <span className="md-friendrow__actions">
                    <span className="md-friendrow__icon" aria-hidden="true">
                      <MessageSquare size={14} />
                    </span>
                    <span className="md-friendrow__icon" aria-hidden="true">
                      <Phone size={14} />
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="md-homecard">
          <header className="md-homecard__head">
            <h2 className="md-homecard__title">Recent activity</h2>
            <button
              type="button"
              className="md-homecard__link"
              onClick={() => navigate({ kind: 'rooms' })}
            >
              Rooms <ChevronRight size={12} />
            </button>
          </header>
          <div className="md-homecard__body">
            <p className="md-group-label">Recent rooms</p>
            {recentRooms.length === 0 ? (
              <p className="md-homecard__blank">No rooms yet.</p>
            ) : (
              recentRooms.map((room) => {
                const roster = online ? members[room.id] ?? [] : [];
                return (
                  <button
                    key={room.id}
                    type="button"
                    className="md-activityrow"
                    onClick={() => navigate({ kind: 'room', roomId: room.id })}
                  >
                    <span className="md-activityrow__body">
                      <span className="md-activityrow__name">{room.name}</span>
                      <span className="md-activityrow__meta md-truncate">
                        {room.gameTitle ?? 'Voice room'} · {relativeTime(room.lastActiveAt)}
                      </span>
                    </span>
                    <span className="md-stack">
                      {roster.slice(0, 3).map((member) => (
                        <Avatar
                          key={member.userId}
                          name={member.displayName}
                          color={member.avatarColor}
                          size={20}
                        />
                      ))}
                      {roster.length === 0 ? (
                        <span className="md-activityrow__idle">
                          {room.kind === 'game' ? <Gamepad2 size={13} /> : <Users size={13} />}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight size={13} className="md-activityrow__chev" />
                  </button>
                );
              })
            )}

            <p className="md-group-label">Recent messages</p>
            {conversations.length === 0 ? (
              <p className="md-homecard__blank">No direct messages yet.</p>
            ) : (
              conversations.map(({ friend, latest }) => (
                <button
                  key={friend.id}
                  type="button"
                  className="md-activityrow"
                  onClick={() => navigate({ kind: 'messages', friendId: friend.id })}
                >
                  <Avatar name={friend.displayName} size={26} presence={friend.presence} />
                  <span className="md-activityrow__body">
                    <span className="md-activityrow__name">{friend.displayName}</span>
                    <span className="md-activityrow__meta md-truncate">{latest.body}</span>
                  </span>
                  <span className="md-activityrow__time">{relativeTime(latest.createdAt)}</span>
                </button>
              ))
            )}

            {activity.length > 0 ? (
              <p className="md-homecard__caption">
                Last: <strong>{activity[0].name}</strong> · {activity[0].scope}
              </p>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function Spotlight({
  room,
  people,
  onOpen,
  onCreate,
}: {
  room: Room | null;
  people: number;
  onOpen: (room: Room) => void;
  onCreate: () => void;
}) {
  if (!room) {
    return (
      <section className="md-spotlight md-spotlight--idle">
        <span className="md-spotlight__glyph" aria-hidden="true">
          <Radio size={22} />
        </span>
        <div className="md-spotlight__copy">
          <p className="md-spotlight__eyebrow">Get started</p>
          <h2 className="md-spotlight__title">Start a co-op session</h2>
          <p className="md-spotlight__meta">
            One room, three players, voice and turn-based control.
          </p>
        </div>
        <Button variant="primary" icon={<Plus size={15} />} onClick={onCreate}>
          Create room
        </Button>
      </section>
    );
  }

  return (
    <section className="md-spotlight">
      <span className="md-spotlight__art" aria-hidden="true">
        {room.kind === 'game' ? <Gamepad2 size={30} /> : <Radio size={30} />}
      </span>
      <div className="md-spotlight__copy">
        <span className="md-spotlight__tag">
          <span className="md-spotlight__dot" aria-hidden="true" />
          {people > 0 ? 'Active now' : 'Your room'}
        </span>
        <h2 className="md-spotlight__title">
          {room.name}
          {room.gameTitle ? <span className="md-spotlight__game"> — {room.gameTitle}</span> : null}
        </h2>
        <p className="md-spotlight__meta">
          {people > 0 ? `${people}/3 players · ` : ''}
          {room.kind === 'game' ? 'Voice + control' : 'Voice room'} · code {room.inviteCode}
        </p>
      </div>
      <Button variant="primary" icon={<Play size={14} />} onClick={() => onOpen(room)}>
        Jump in
      </Button>
    </section>
  );
}
