import { useMemo, useState, type FormEvent } from 'react';
import {
  ChevronRight,
  Copy,
  Gamepad2,
  Hash,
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
import { Avatar, Button, EmptyState } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { colorFor, normalizeInviteCode, vars } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import { playUiSound } from '@/lib/audio/uiSounds';
import { relativeTime } from '@/lib/format';
import './rooms.css';

type RoomFilter = 'all' | 'active' | 'voice' | 'hosted';

const FILTERS: Array<{ id: RoomFilter; label: string; icon?: typeof Mic }> = [
  { id: 'all', label: 'All', icon: Hash },
  { id: 'active', label: 'Active now', icon: Mic },
  { id: 'voice', label: 'Voice only', icon: Mic },
  { id: 'hosted', label: 'Hosted by you', icon: Users },
];

/** A room holds three players: host plus two. */
const ROOM_CAPACITY = 3;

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
  const [code, setCode] = useState('');

  const rosterOf = (roomId: string) => (online ? members[roomId] ?? [] : []);

  const counts = useMemo(
    () => ({
      all: rooms.length,
      active: rooms.filter((room) => (members[room.id]?.length ?? 0) > 0).length,
      voice: rooms.filter((room) => room.kind === 'voice').length,
      hosted: rooms.filter((room) => room.isOwned).length,
    }),
    [members, rooms],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rooms
      .filter((room) => {
        if (filter === 'voice' && room.kind !== 'voice') return false;
        if (filter === 'hosted' && !room.isOwned) return false;
        if (filter === 'active' && (members[room.id]?.length ?? 0) === 0) return false;
        if (!needle) return true;
        return (
          room.name.toLowerCase().includes(needle) ||
          (room.gameTitle ?? '').toLowerCase().includes(needle) ||
          room.inviteCode.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  }, [filter, members, query, rooms]);

  const copy = async (value: string) => {
    const ok = await copyText(value);
    pushToast(ok ? 'Invite code copied' : 'Could not copy invite code', ok ? 'success' : 'error');
  };

  const joinWithCode = (event: FormEvent) => {
    event.preventDefault();
    const next = normalizeInviteCode(code);
    if (!next) return;
    playUiSound('click');
    openModal('join-room', { code: next });
    setCode('');
  };

  return (
    <section className="md-rooms" aria-label="Rooms">
      <header className="md-rooms__head">
        <div>
          <h1 className="md-rooms__title">Rooms</h1>
          <p className="md-rooms__sub">
            Temporary 3-player spaces for voice, live streams and turn handoff.
          </p>
        </div>
        <div className="md-rooms__head-actions">
          <form className="md-rooms__join" onSubmit={joinWithCode}>
            <Hash size={14} aria-hidden="true" />
            <input
              value={code}
              placeholder="Enter invite code..."
              aria-label="Invite code"
              maxLength={12}
              onChange={(event) => setCode(event.target.value)}
            />
            <button type="submit" className="md-rooms__join-btn" disabled={!code.trim()}>
              Join
            </button>
          </form>
          <Button
            variant="primary"
            icon={<Plus size={15} />}
            onClick={() => openModal('create-room')}
          >
            Create room
          </Button>
        </div>
      </header>

      <div className="md-rooms__toolbar">
        <div className="md-rooms__filters" role="tablist" aria-label="Filter rooms">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className="md-rooms__chip"
              data-active={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span>({counts[item.id]})</span>
            </button>
          ))}
        </div>
        <label className="md-rooms__search">
          <Search size={14} aria-hidden="true" />
          <input
            value={query}
            placeholder="Filter rooms..."
            aria-label="Filter rooms"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      <div className="md-rooms__scroll">
        {rooms.length === 0 ? (
          <div className="md-rooms__emptybox">
            <EmptyState
              icon={<Gamepad2 size={20} />}
              title="No rooms yet"
              text="Create a room for the game you are playing, or a voice room for a group call."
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
            <p>No rooms match this filter. Try a name, a game or an invite code.</p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Clear filter
            </button>
          </div>
        ) : (
          <div className="md-rooms__grid md-stagger">
            {visible.map((room, index) => {
              const roster = rosterOf(room.id);
              const people = roster.length
                ? roster.slice(0, ROOM_CAPACITY).map((member) => ({
                    id: member.userId,
                    name: member.displayName,
                    color: member.avatarColor,
                  }))
                : profile && room.isOwned
                  ? [{ id: profile.id, name: profile.displayName, color: profile.avatarColor }]
                  : [];
              const taken = roster.length || (room.isOwned ? 1 : 0);
              const open = Math.max(0, ROOM_CAPACITY - taken);
              const active = roster.length > 0;

              return (
                <article
                  key={room.id}
                  className="md-roomcard"
                  style={vars({ '--stagger-i': index, '--tile-a': colorFor(room.id) })}
                  aria-label={`${room.name} room`}
                >
                  <div className="md-roomcard__banner" aria-hidden="true">
                    <span className="md-roomcard__art">
                      {room.kind === 'game' ? (
                        room.gameTitle ? (
                          <span className="md-roomcard__game">
                            {room.gameTitle.slice(0, 22)}
                          </span>
                        ) : (
                          <Gamepad2 size={26} />
                        )
                      ) : (
                        <Mic size={26} />
                      )}
                    </span>
                    {active ? (
                      <span className="md-roomcard__live">
                        <span className="md-roomcard__livedot" />
                        {roster.length}/3 in voice
                      </span>
                    ) : (
                      <span className="md-roomcard__state">
                        {room.kind === 'game' ? 'Game room' : 'Voice room'}
                      </span>
                    )}
                  </div>

                  <div className="md-roomcard__body">
                    <header className="md-roomcard__head">
                      <div className="md-roomcard__titles">
                        <h2 className="md-roomcard__name">{room.name}</h2>
                        <p className="md-roomcard__meta md-truncate">
                          {room.gameTitle ?? (room.kind === 'game' ? 'Game room' : 'Voice room')} ·{' '}
                          {room.isOwned ? 'Hosted by you' : 'Shared with you'} ·{' '}
                          {relativeTime(room.lastActiveAt)}
                        </p>
                      </div>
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
                                  onSelect: () => openModal('delete-room', { roomId: room.id }),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </header>

                    <div className="md-roomcard__people">
                      {people.map((person) => (
                        <Avatar
                          key={person.id}
                          name={person.name}
                          color={person.color}
                          size={24}
                        />
                      ))}
                      {Array.from({ length: open }).map((_, slot) => (
                        <span key={`open-${slot}`} className="md-roomcard__slot" aria-hidden="true" />
                      ))}
                      <span className="md-roomcard__count">
                        {taken}/{ROOM_CAPACITY}
                        {open > 0 ? ' · Open' : ' · Full'}
                      </span>
                    </div>

                    <footer className="md-roomcard__foot">
                      <button
                        type="button"
                        className="md-roomcard__code"
                        title="Copy invite code"
                        onClick={() => void copy(room.inviteCode)}
                      >
                        <Hash size={12} />
                        <span>{room.inviteCode}</span>
                      </button>
                      <Button
                        size="sm"
                        variant={room.isOwned ? 'default' : 'primary'}
                        onClick={() => {
                          playUiSound('click');
                          navigate({ kind: 'room', roomId: room.id });
                        }}
                      >
                        {room.isOwned ? 'Open' : 'Join'}
                        <ChevronRight size={13} />
                      </Button>
                    </footer>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {online ? null : (
        <p className="md-rooms__note">
          <LogIn size={12} aria-hidden="true" />
          Local workspace: rooms are stored on this PC until you sign in.
        </p>
      )}
    </section>
  );
}
