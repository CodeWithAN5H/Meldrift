import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  Gamepad2,
  Hash,
  MessageSquare,
  Search,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { selectSearchStatus, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { Kbd, Spinner } from '@/components/ui';
import { relativeTime } from '@/lib/format';
import { allowedSearchScopes } from '@/lib/search/access';
import {
  SEARCH_RESULT_LIMIT,
  destinationForScope,
  messageSearch,
  searchScopeKey,
  type SearchHit,
} from '@/lib/search/messageIndex';
import { getRemoteAdapter } from '@/lib/net/hub';
import { useNetwork } from '@/state/network';
import './search.css';

type SearchTab = 'all' | 'messages' | 'people' | 'rooms';

interface SearchResult {
  id: string;
  tab: Exclude<SearchTab, 'all'>;
  label: string;
  detail: string;
  meta: string;
  icon: LucideIcon;
  highlight?: boolean;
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
  const focusSearchTarget = useUi((state) => state.focusSearchTarget);
  const rooms = useWorkspace((state) => state.rooms);
  const servers = useWorkspace((state) => state.servers);
  const groups = useWorkspace((state) => state.groups);
  const friends = useWorkspace((state) => state.friends);
  const profile = useWorkspace((state) => state.profile);
  const warmSearchIndex = useWorkspace((state) => state.warmSearchIndex);
  const searchStatus = useWorkspace(selectSearchStatus);
  const persistentSearch = useNetwork((state) => Boolean(state.capabilities?.features.search));
  const indexVersion = useSyncExternalStore(
    messageSearch.subscribe,
    messageSearch.getVersion,
  );

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [active, setActive] = useState(0);
  const [remoteResult, setRemoteResult] = useState<{ query: string; hits: SearchHit[] } | null>(
    null,
  );
  const [remotePhase, setRemotePhase] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteAttempt, setRemoteAttempt] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const deferredQuery = useDeferredValue(query);

  const allowed = useMemo(
    () => allowedSearchScopes({ rooms, groups, friends, servers }),
    [friends, groups, rooms, servers],
  );

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setTab('all');
    setActive(0);
    if (!persistentSearch) void warmSearchIndex();
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, persistentSearch, warmSearchIndex]);

  useEffect(() => {
    const needle = deferredQuery.trim();
    if (!open || !persistentSearch || !needle) {
      setRemoteResult(null);
      setRemotePhase('idle');
      setRemoteError(null);
      return;
    }
    let cancelled = false;
    setRemotePhase('loading');
    setRemoteError(null);
    const timer = setTimeout(() => {
      const remote = getRemoteAdapter();
      if (!remote) {
        if (!cancelled) {
          setRemotePhase('error');
          setRemoteError('Search is unavailable while the connection is offline.');
        }
        return;
      }
      void remote
        .searchMessages(needle)
        .then((hits) => {
          if (cancelled) return;
          setRemoteResult({
            query: needle,
            hits: hits.map((hit) => ({
              message: hit.message,
              snippet: hit.snippet,
              score: hit.rank,
            })),
          });
          setRemotePhase('ready');
        })
        .catch(() => {
          if (cancelled) return;
          setRemotePhase('error');
          setRemoteError('The server could not search conversations. Showing this session’s index.');
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [deferredQuery, indexVersion, open, persistentSearch, remoteAttempt]);

  useEffect(() => {
    if (open) messageSearch.retainScopes(allowed);
  }, [allowed, open]);

  useEffect(() => {
    setActive(0);
  }, [query, tab]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    node?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const allResults = useMemo<SearchResult[]>(() => {
    if (!deferredQuery.trim()) return [];
    const needle = deferredQuery.trim().toLowerCase();
    const matches = (value: string) => value.toLowerCase().includes(needle);

    const remoteReady =
      persistentSearch &&
      remotePhase !== 'error' &&
      remoteResult?.query === deferredQuery.trim();
    const messageHits: SearchHit[] = remoteReady
      ? remoteResult.hits.filter((hit) =>
          allowed.has(searchScopeKey(hit.message.scopeType, hit.message.scopeId)),
        )
      : messageSearch.query(deferredQuery, allowed);

    const messageResults: SearchResult[] = messageHits
      .flatMap((hit) => {
        const { message } = hit;
        const destination = destinationForScope(message.scopeType, message.scopeId, servers);
        if (!destination) return [];
        const friend =
          message.scopeType === 'dm'
            ? friends.find((item) => item.id === message.scopeId)
            : undefined;
        const group =
          message.scopeType === 'group'
            ? groups.find((item) => item.id === message.scopeId)
            : undefined;
        const server =
          message.scopeType === 'channel'
            ? servers.find((item) =>
                item.channels.some((channel) => channel.id === message.scopeId),
              )
            : undefined;
        const channel = server?.channels.find((item) => item.id === message.scopeId);
        const room =
          message.scopeType === 'room'
            ? rooms.find((item) => item.id === message.scopeId)
            : undefined;
        const where =
          message.scopeType === 'dm'
            ? `Direct message with ${friend?.displayName ?? 'a friend'}`
            : message.scopeType === 'group'
              ? `Group “${group?.name ?? 'a group'}”`
              : message.scopeType === 'channel'
                ? `#${channel?.name ?? 'channel'} · ${server?.name ?? 'Server'}`
                : `Room “${room?.name ?? 'a room'}”`;
        return [
          {
            id: `message-${message.id}`,
            tab: 'messages' as const,
            label: hit.snippet,
            detail: `${message.authorName} · ${where}`,
            meta: relativeTime(message.createdAt),
            icon:
              message.scopeType === 'channel'
                ? Hash
                : message.scopeType === 'group'
                  ? Users
                  : MessageSquare,
            highlight: true,
            run: () => {
              navigate(destination);
              focusSearchTarget({
                messageId: message.id,
                scopeType: message.scopeType,
                scopeId: message.scopeId,
              });
            },
          },
        ];
      })
      .slice(0, SEARCH_RESULT_LIMIT);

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
  }, [
    allowed,
    deferredQuery,
    focusSearchTarget,
    friends,
    groups,
    indexVersion,
    navigate,
    persistentSearch,
    remotePhase,
    remoteResult,
    rooms,
    servers,
  ]);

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
        SEARCH_RESULT_LIMIT,
      ),
    [allResults, tab],
  );

  if (!open) return null;

  const choose = (result: SearchResult | undefined) => {
    if (!result) return;
    result.run();
    // Choosing a result keeps its highlight target, so ChatThread can reveal it.
    setOpen(false);
    setQuery('');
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
                if (results.length > 0) {
                  setActive((value) => Math.min(results.length - 1, value + 1));
                }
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

        {persistentSearch && remotePhase === 'error' ? (
          <div className="md-searchoverlay__notice" data-tone="error" role="status">
            <span>{remoteError ?? 'The server could not search conversations.'}</span>
            <button type="button" onClick={() => setRemoteAttempt((value) => value + 1)}>
              Retry
            </button>
          </div>
        ) : persistentSearch && remotePhase === 'loading' ? (
          <div className="md-searchoverlay__notice" role="status">
            <Spinner size={11} />
            <span>Searching conversations…</span>
          </div>
        ) : !persistentSearch && searchStatus.phase === 'error' ? (
          <div className="md-searchoverlay__notice" data-tone="error" role="status">
            <span>{searchStatus.error ?? 'Some conversations could not be indexed.'}</span>
            <button type="button" onClick={() => void warmSearchIndex()}>
              Retry
            </button>
          </div>
        ) : !persistentSearch && searchStatus.phase === 'indexing' ? (
          <div className="md-searchoverlay__notice" role="status">
            <Spinner size={11} />
            <span>Indexing conversations…</span>
          </div>
        ) : null}

        <div className="md-searchoverlay__list" ref={listRef}>
          {!query.trim() ? (
            <div className="md-searchoverlay__hint">
              <Search size={17} aria-hidden="true" />
              <p>
                Search messages, people and rooms.
                <span>
                  {persistentSearch
                    ? 'Every message you can access, on this server and this PC.'
                    : profile
                      ? `${profile.displayName}, results stay on this PC.`
                      : 'Results stay on this PC.'}
                </span>
              </p>
            </div>
          ) : results.length === 0 ? (
            <p className="md-searchoverlay__empty" aria-live="polite">
              {persistentSearch && remotePhase === 'loading'
                ? `Searching for “${query.trim()}”…`
                : !persistentSearch && searchStatus.phase === 'indexing'
                  ? `No matches yet for “${query.trim()}”. Older conversations are still being indexed.`
                  : `No matches for “${query.trim()}” in ${
                      tab === 'all' ? 'Meldrift' : GROUP_LABEL[tab]
                    }.`}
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
                      <span className="md-searchoverlay__rowlabel">
                        {result.highlight ? (
                          <Highlight text={result.label} query={deferredQuery} />
                        ) : (
                          result.label
                        )}
                      </span>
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
          {query ? (
            <span className="md-searchoverlay__count">
              {counts.all}
              {counts.all === SEARCH_RESULT_LIMIT ? '+' : ''}{' '}
              {counts.all === 1 ? 'result' : 'results'}
            </span>
          ) : null}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** Marks query terms in a result snippet without trusting message HTML. */
function Highlight({ text, query }: { text: string; query: string }) {
  const tokens = [...new Set(query.trim().split(/\s+/).filter(Boolean))].slice(0, 8);
  if (tokens.length === 0) return <>{text}</>;
  const escaped = tokens
    .sort((a, b) => b.length - a.length)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(${escaped.join('|')})`, 'gi');
  const lower = new Set(tokens.map((token) => token.toLowerCase()));
  return (
    <>
      {text.split(pattern).map((part, index) =>
        lower.has(part.toLowerCase()) ? <mark key={`${part}-${index}`}>{part}</mark> : part,
      )}
    </>
  );
}
