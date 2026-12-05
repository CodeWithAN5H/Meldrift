import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Gamepad2,
  MessageSquare,
  Search,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { scopeKey, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { Kbd } from '@/components/ui';
import { relativeTime } from '@/lib/format';
import './search.css';

type SearchTab = 'all' | 'messages' | 'people' | 'rooms';

interface SearchResult {
  id: string;
  tab: Exclude<SearchTab, 'all'>;
  label: string;
  detail: string;
  meta: string;
  icon: LucideIcon;
  run: () => void;
}

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'messages', label: 'Messages' },
  { id: 'people', label: 'People' },
  { id: 'rooms', label: 'Rooms' },
];

const GROUP_LABEL: Record<Exclude<SearchTab, 'all'>, string> = {
  messages: 'Messages',
  people: 'People',
  rooms: 'Rooms',
};

export function SearchOverlay() {
  const open = useUi((state) => state.searchOpen);
  const setOpen = useUi((state) => state.setSearchOpen);
  const navigate = useUi((state) => state.navigate);
  const rooms = useWorkspace((state) => state.rooms);
  const servers = useWorkspace((state) => state.servers);
  const friends = useWorkspace((state) => state.friends);
  const messages = useWorkspace((state) => state.messages);
  const profile = useWorkspace((state) => state.profile);

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setTab('all');
    setActive(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query, tab]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    node?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const allResults = useMemo<SearchResult[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const matches = (value: string) => value.toLowerCase().includes(needle);

    const messageResults: SearchResult[] = Object.entries(messages)
      .flatMap(([, list]) =>
        list
          .filter((message) => matches(message.body) || matches(message.authorName))
          .map((message) => ({ message, key: scopeKey(message.scopeType, message.scopeId) })),
      )
      .sort((a, b) => b.message.createdAt - a.message.createdAt)
      .slice(0, 8)
      .map(({ message }) => {
        const friend =
          message.scopeType === 'dm'
            ? friends.find((item) => item.id === message.scopeId)
            : undefined;
        const room =
          message.scopeType === 'room'
            ? rooms.find((item) => item.id === message.scopeId)
            : undefined;
        const server =
          message.scopeType === 'channel'
            ? servers.find((item) =>
                item.channels.some((channel) => channel.id === message.scopeId),
              )
            : undefined;
        const channel = server?.channels.find((item) => item.id === message.scopeId);
        return {
          id: `message-${message.id}`,
          tab: 'messages',
          label: message.body,
          detail:
            message.scopeType === 'dm'
              ? `${message.authorName} · Direct message with ${friend?.displayName ?? 'a friend'}`
              : message.scopeType === 'channel'
                ? `${message.authorName} in #${channel?.name ?? 'a channel'} · ${server?.name ?? 'Server'}`
                : `${message.authorName} in ${room?.name ?? 'a room'}`,
          meta: relativeTime(message.createdAt),
          icon: MessageSquare,
          run: () => {
            if (message.scopeType === 'dm') {
              navigate({ kind: 'messages', friendId: message.scopeId });
            } else if (message.scopeType === 'channel' && server) {
              navigate({
                kind: 'server',
                serverId: server.id,
                channelId: message.scopeId,
              });
            } else if (message.scopeType === 'room') {
              navigate({ kind: 'room', roomId: message.scopeId });
            }
          },
        };
      });

    const peopleResults: SearchResult[] = friends
      .filter((friend) => matches(friend.displayName) || matches(friend.handle))
      .slice(0, 6)
      .map((friend) => ({
        id: `friend-${friend.id}`,
        tab: 'people',
        label: friend.displayName,
        detail: `@${friend.handle} · ${friend.presence}`,
        meta: '',
        icon: Users,
        run: () => navigate({ kind: 'friends', friendId: friend.id }),
      }));

    const roomResults: SearchResult[] = rooms
      .filter(
        (room) =>
          matches(room.name) ||
          matches(room.gameTitle ?? '') ||
          matches(room.inviteCode),
      )
      .slice(0, 6)
      .map((room) => ({
        id: `room-${room.id}`,
        tab: 'rooms',
        label: room.name,
        detail: `${room.kind === 'game' ? 'Game' : 'Voice'} · ${
          room.isOwned ? 'Hosted by you' : 'Shared room'
        }`,
        meta: room.inviteCode,
        icon: Gamepad2,
        run: () => navigate({ kind: 'room', roomId: room.id }),
      }));

    return [...messageResults, ...peopleResults, ...roomResults];
  }, [friends, messages, navigate, query, rooms, servers]);

  const counts = useMemo(
    () => ({
      all: allResults.length,
      messages: allResults.filter((result) => result.tab === 'messages').length,
      people: allResults.filter((result) => result.tab === 'people').length,
      rooms: allResults.filter((result) => result.tab === 'rooms').length,
    }),
    [allResults],
  );

  const results = useMemo(
    () =>
      (tab === 'all' ? allResults : allResults.filter((result) => result.tab === tab)).slice(
        0,
        12,
      ),
    [allResults, tab],
  );

  if (!open) return null;

  const choose = (result: SearchResult | undefined) => {
    if (!result) return;
    result.run();
    close();
  };

  return createPortal(
    <div
      className="md-searchoverlay__scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="md-searchoverlay"
        role="dialog"
        aria-modal="true"
        aria-label="Search Meldrift"
      >
        <div className="md-searchoverlay__field">
          <Search size={15} className="md-searchoverlay__icon" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            placeholder="Search messages, people and rooms"
            aria-label="Search"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((value) => Math.min(Math.max(0, results.length - 1), value + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(results[active]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                close();
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="md-searchoverlay__clear"
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              Clear
            </button>
          ) : null}
          <Kbd>Esc</Kbd>
        </div>

        <div className="md-searchoverlay__tabs" role="tablist" aria-label="Result type">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className="md-searchoverlay__tab"
              data-active={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {query ? <span>{counts[item.id]}</span> : null}
            </button>
          ))}
        </div>

        <div className="md-searchoverlay__list" ref={listRef}>
          {!query.trim() ? (
            <div className="md-searchoverlay__hint">
              <Search size={17} aria-hidden="true" />
              <p>
                Search messages, people and rooms.
                <span>
                  {profile ? `${profile.displayName}, results stay on this PC.` : 'Results stay on this PC.'}
                </span>
              </p>
            </div>
          ) : results.length === 0 ? (
            <p className="md-searchoverlay__empty">
              No matches for “{query.trim()}” in {tab === 'all' ? 'Meldrift' : GROUP_LABEL[tab]}.
            </p>
          ) : (
            results.map((result, index) => {
              const showGroup = index === 0 || results[index - 1].tab !== result.tab;
              const Icon = result.icon;
              return (
                <div key={result.id}>
                  {showGroup ? (
                    <p className="md-searchoverlay__group">
                      {GROUP_LABEL[result.tab]}
                      <span>{counts[result.tab]}</span>
                    </p>
                  ) : null}
                  <button
                    type="button"
                    className="md-searchoverlay__row"
                    data-active={index === active}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(result)}
                  >
                    <span className="md-searchoverlay__rowicon">
                      <Icon size={14} />
                    </span>
                    <span className="md-searchoverlay__rowtext">
                      <span className="md-searchoverlay__rowlabel">{result.label}</span>
                      <span className="md-searchoverlay__rowdetail">{result.detail}</span>
                    </span>
                    {result.meta ? (
                      <span className="md-searchoverlay__rowmeta">{result.meta}</span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <footer className="md-searchoverlay__foot">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> to move
          </span>
          <span>
            <Kbd>Enter</Kbd> to open
          </span>
          <span>
            <Kbd>Esc</Kbd> to close
          </span>
          {query ? <span className="md-searchoverlay__count">{counts.all} results</span> : null}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
