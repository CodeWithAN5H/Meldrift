import { useMemo, useState } from 'react';
import {
  Copy,
  Gamepad2,
  LogIn,
  Mic,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState, IconButton, Pill } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { colorFor, vars } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import { relativeTime } from '@/lib/format';
import './rooms.css';

type RoomFilter = 'all' | 'voice' | 'game' | 'hosted';

const FILTERS: Array<{ id: RoomFilter; label: string; icon?: typeof Mic }> = [
  { id: 'all', label: 'All' },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'game', label: 'Games', icon: Gamepad2 },
  { id: 'hosted', label: 'Hosted' },
];

export function RoomsView() {
  const rooms = useWorkspace((state) => state.rooms);
  const profile = useWorkspace((state) => state.profile);
  const online = useNetwork((state) => state.status === 'online');
  const members = useNetwork((state) => state.members);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const [filter, setFilter] = useState<RoomFilter>('all');
  const [query, setQuery] = useState('');

  const counts = useMemo(
    () => ({
      all: rooms.length,
      voice: rooms.filter((room) => room.kind === 'voice').length,
      game: rooms.filter((room) => room.kind === 'game').length,
      hosted: rooms.filter((room) => room.isOwned).length,
    }),
    [rooms],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rooms
      .filter((room) => {
        if (filter === 'voice' && room.kind !== 'voice') return false;
        if (filter === 'game' && room.kind !== 'game') return false;
        if (filter === 'hosted' && !room.isOwned) return false;
        if (!needle) return true;
        return (
          room.name.toLowerCase().includes(needle) ||
          (room.gameTitle ?? '').toLowerCase().includes(needle) ||
          room.inviteCode.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  }, [filter, query, rooms]);

  const copy = async (code: string) => {
    const ok = await copyText(code);
    pushToast(ok ? 'Invite code copied' : 'Could not copy invite code', ok ? 'success' : 'error');
  };

  return (
    <div className="md-rooms">
      <aside className="md-rooms__nav" aria-label="Room filters">
        <header className="md-rooms__navhead">
          <span className="md-rooms__mark" aria-hidden="true">
            <Gamepad2 size={17} />
          </span>
          <div>
            <h1 className="md-rooms__navtitle">Rooms</h1>
            <p className="md-rooms__navmeta">
              {counts.all} {counts.all === 1 ? 'room' : 'rooms'}
            </p>
          </div>
          <IconButton
            label="Create room"
            className="md-rooms__navadd"
            onClick={() => openModal('create-room')}
          >
            <Plus size={15} />
          </IconButton>
        </header>

        <nav className="md-rooms__navbody">
          <p className="md-rooms__navlabel">Browse</p>
          <button
            type="button"
            className="md-rooms__navrow"
            data-active={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            <Gamepad2 size={15} />
            <span>All rooms</span>
            <span className="md-rooms__navcount">{counts.all}</span>
          </button>
          <button
            type="button"
            className="md-rooms__navrow"
            data-active={filter === 'voice'}
            onClick={() => setFilter('voice')}
          >
            <Mic size={15} />
            <span>Voice rooms</span>
            <span className="md-rooms__navcount">{counts.voice}</span>
          </button>
          <button
            type="button"
            className="md-rooms__navrow"
            data-active={filter === 'game'}
            onClick={() => setFilter('game')}
          >
            <Gamepad2 size={15} />
            <span>Game rooms</span>
            <span className="md-rooms__navcount">{counts.game}</span>
          </button>

          <p className="md-rooms__navlabel">Yours</p>
          <button
            type="button"
            className="md-rooms__navrow"
            data-active={filter === 'hosted'}
            onClick={() => setFilter('hosted')}
          >
            <Users size={15} />
            <span>Hosted by you</span>
            <span className="md-rooms__navcount">{counts.hosted}</span>
          </button>
          <button
            type="button"
            className="md-rooms__navrow md-rooms__navrow--quiet"
            onClick={() => openModal('join-room')}
          >
            <LogIn size={15} />
            <span>Join with code</span>
          </button>
        </nav>

        <footer className="md-rooms__navfoot">
          <span className="md-rooms__livedot" data-live={online} aria-hidden="true" />
          <div>
            <p>{counts.all} {counts.all === 1 ? 'room' : 'rooms'} open</p>
            <p className="md-rooms__navhint">
              {online ? 'Joining is always explicit' : 'Stored on this PC until you sign in'}
            </p>
          </div>
        </footer>
      </aside>

      <section className="md-rooms__main" aria-label="Rooms">
        <header className="md-rooms__top">
          <div className="md-rooms__heading">
            <h2>Rooms</h2>
            <p>No auto-join · capacity is measured</p>
          </div>
          <div className="md-rooms__topactions">
            <label className="md-rooms__search">
              <Search size={14} aria-hidden="true" />
              <input
                value={query}
                placeholder="Search rooms"
                aria-label="Search rooms"
                onChange={(event) => setQuery(event.target.value)}
              />
              {query ? (
                <button type="button" aria-label="Clear search" onClick={() => setQuery('')}>
                  Clear
                </button>
              ) : null}
            </label>
            <Button
              variant="primary"
              size="sm"
              icon={<Plus size={14} />}
              onClick={() => openModal('create-room')}
            >
              Create room
            </Button>
          </div>
        </header>

        <div className="md-rooms__filters" role="tablist" aria-label="Filter rooms">
          {FILTERS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                className="md-rooms__chip"
                data-active={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {Icon ? <Icon size={12} /> : null}
                {item.label}
                <span>{counts[item.id]}</span>
              </button>
            );
          })}
        </div>

        <div className="md-rooms__scroll">
          {rooms.length === 0 ? (
            <div className="md-card">
              <EmptyState
                icon={<Gamepad2 size={20} />}
                title="No rooms yet"
                text="Create a room for a game you are playing, or a voice room for a group call."
                action={
                  <Button
                    variant="primary"
                    icon={<Plus size={14} />}
                    onClick={() => openModal('create-room')}
                  >
                    Create your first room
                  </Button>
                }
              />
            </div>
          ) : visible.length === 0 ? (
            <div className="md-rooms__empty">
              <Search size={15} aria-hidden="true" />
              <p>
                No rooms match “{query || FILTERS.find((item) => item.id === filter)?.label}”.
                {' '}Try a name, a game or a friend.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="md-rooms__grid">
              {visible.map((room) => {
                const roster = online ? members[room.id] ?? [] : [];
                const host = roster.find((member) => member.role === 'host');
                const hostName =
                  host?.displayName ??
                  (room.isOwned ? profile?.displayName ?? 'You' : 'Hosted by a friend');
                const people = roster.length
                  ? roster.slice(0, 5).map((member) => ({
                      id: member.userId,
                      name: member.displayName,
                      color: member.avatarColor,
                    }))
                  : profile && room.isOwned
                    ? [{ id: profile.id, name: profile.displayName, color: profile.avatarColor }]
                    : [];
                const memberCount = roster.length || 1;

                return (
                  <article
                    key={room.id}
                    className="md-roombrowser"
                    aria-label={`${room.name} room`}
                  >
                    <header className="md-roombrowser__head">
                      <span
                        className="md-roombrowser__tile"
                        style={vars({ '--tile-a': colorFor(room.id) })}
                        aria-hidden="true"
                      >
                        {room.kind === 'game' ? <Gamepad2 size={16} /> : <Mic size={16} />}
                      </span>
                      <div className="md-roombrowser__title">
                        <h3>{room.name}</h3>
                        <p>
                          {hostName} · {relativeTime(room.lastActiveAt)}
                        </p>
                      </div>
                      <Pill className="md-roombrowser__tag">
                        {room.kind === 'game' ? 'Game' : 'Voice'}
                      </Pill>
                      <Menu
                        items={[
                          {
                            id: 'copy',
                            label: 'Copy invite code',
                            icon: <Copy size={14} />,
                            onSelect: () => void copy(room.inviteCode),
                          },
                          ...(room.isOwned
                            ? [
                                {
                                  id: 'delete',
                                  label: 'Delete room',
                                  icon: <Trash2 size={14} />,
                                  danger: true,
                                  onSelect: () =>
                                    openModal('delete-room', { roomId: room.id }),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </header>

                    <p className="md-roombrowser__detail">
                      {room.gameTitle ?? (room.kind === 'game' ? 'Game room' : 'Voice room')}
                      <span aria-hidden="true">·</span>
                      {room.inviteCode}
                    </p>

                    <div className="md-roombrowser__people">
                      <div className="md-roombrowser__avatars">
                        {people.map((person) => (
                          <Avatar
                            key={person.id}
                            name={person.name}
                            color={person.color}
                            size={22}
                          />
                        ))}
                      </div>
                      <span>
                        {memberCount} {memberCount === 1 ? 'member' : 'members'}
                      </span>
                    </div>

                    <footer className="md-roombrowser__foot">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => navigate({ kind: 'room', roomId: room.id })}
                      >
                        Open room
                      </Button>
                      <Button size="sm" onClick={() => void copy(room.inviteCode)}>
                        Copy invite
                      </Button>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
