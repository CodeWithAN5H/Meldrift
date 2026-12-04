import { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  MessageSquare,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState, IconButton, Kbd } from '@/components/ui';
import type { Friend } from '@/lib/model';
import './friends.css';

type FriendsTab = 'all' | 'online' | 'pending' | 'blocked';

export function FriendsView({ friendId }: { friendId: string | null }) {
  const friends = useWorkspace((state) => state.friends);
  const online = useNetwork((state) => state.status === 'online');
  const requests = useNetwork((state) => state.requests);
  const acceptRequest = useNetwork((state) => state.acceptRequest);
  const declineRequest = useNetwork((state) => state.declineRequest);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const [tab, setTab] = useState<FriendsTab>('all');
  const [query, setQuery] = useState('');

  const onlineCount = friends.filter((friend) => friend.presence === 'online').length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return friends.filter((friend) => {
      if (tab === 'online' && friend.presence !== 'online') return false;
      if (!needle) return true;
      return (
        friend.displayName.toLowerCase().includes(needle) ||
        friend.handle.toLowerCase().includes(needle)
      );
    });
  }, [friends, query, tab]);

  const onlineFriends = filtered.filter((friend) => friend.presence === 'online');
  const offlineFriends = filtered.filter((friend) => friend.presence !== 'online');
  const selected =
    friends.find((friend) => friend.id === friendId) ??
    onlineFriends[0] ??
    filtered[0] ??
    friends[0] ??
    null;

  return (
    <div className="md-friends">
      <aside className="md-friends__nav" aria-label="Friend categories">
        <header className="md-friends__navhead">
          <div>
            <h1 className="md-friends__title">Friends</h1>
            <p className="md-friends__sub">
              {friends.length} total · {onlineCount} online
            </p>
          </div>
          <IconButton label="Add friend" onClick={() => openModal('add-friend')}>
            <UserPlus size={16} />
          </IconButton>
        </header>

        <div className="md-friends__navlist">
          <NavRow
            icon={<Users size={15} />}
            label="All friends"
            count={friends.length}
            active={tab === 'all'}
            onClick={() => setTab('all')}
          />
          <NavRow
            icon={<MessageSquare size={15} />}
            label="Messages"
            onClick={() => navigate({ kind: 'messages' })}
          />
          <NavRow
            icon={<UserPlus size={15} />}
            label="Pending"
            count={requests.length}
            active={tab === 'pending'}
            onClick={() => setTab('pending')}
          />
          <NavRow
            icon={<Ban size={15} />}
            label="Blocked"
            disabled
            active={tab === 'blocked'}
            onClick={() => setTab('blocked')}
          />
        </div>

        <div className="md-friends__navfoot">
          <span className="md-friends__navdot" aria-hidden="true" />
          <div>
            <p className="md-friends__navcount">{onlineCount} friends online</p>
            <p className="md-friends__navhint">
              {online ? 'Presence is live from your server.' : 'Local contacts only.'}
            </p>
          </div>
        </div>
      </aside>

      <section className="md-friends__main" aria-label="Friends">
        <header className="md-friends__top">
          <h2 className="md-friends__heading">Friends</h2>
          <span className="md-friends__topmeta">
            {friends.length} friends · {onlineCount} online
          </span>
          <Button className="md-friends__add" onClick={() => openModal('add-friend')}>
            <UserPlus size={13} />
            <span>Add friend by username</span>
            <Kbd>Enter</Kbd>
          </Button>
        </header>

        <div className="md-friends__searchrow">
          <label className="md-friends__search">
            <Search size={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search friends"
              aria-label="Search friends"
            />
            <span className="md-friends__hint">Ctrl K</span>
          </label>
          <button
            type="button"
            className="md-friends__newgroup"
            disabled
            title="Group conversations are not available yet."
          >
            <Users size={14} /> New group
          </button>
        </div>

        <div className="md-friends__scroll">
          {tab === 'blocked' ? (
            <EmptyState
              icon={<Ban size={19} />}
              title="Blocking is not available yet"
              text="Blocked accounts will appear here when account moderation ships."
              compact
            />
          ) : tab === 'pending' ? (
            <Requests
              requests={requests}
              onAccept={acceptRequest}
              onDecline={declineRequest}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Users size={19} />}
              title={friends.length === 0 ? 'No friends yet' : 'Nothing matches'}
              text={
                friends.length === 0
                  ? 'Add someone to keep your direct messages together.'
                  : 'Try another name or handle.'
              }
              compact
              action={
                friends.length === 0 ? (
                  <Button size="sm" onClick={() => openModal('add-friend')}>
                    Add friend
                  </Button>
                ) : null
              }
            />
          ) : (
            <>
              {onlineFriends.length > 0 ? (
                <section className="md-friendgroup">
                  <p className="md-friendgroup__label">Online — {onlineFriends.length}</p>
                  {onlineFriends.map((friend) => (
                    <FriendRow
                      key={friend.id}
                      friend={friend}
                      active={selected?.id === friend.id}
                      onOpen={() => navigate({ kind: 'friends', friendId: friend.id })}
                      onMessage={() => navigate({ kind: 'messages', friendId: friend.id })}
                      onRemove={() => openModal('remove-friend', { friendId: friend.id })}
                    />
                  ))}
                </section>
              ) : null}

              {requests.length > 0 ? (
                <Requests
                  requests={requests}
                  onAccept={acceptRequest}
                  onDecline={declineRequest}
                />
              ) : null}

              {offlineFriends.length > 0 ? (
                <section className="md-friendgroup">
                  <p className="md-friendgroup__label">Offline — {offlineFriends.length}</p>
                  {offlineFriends.map((friend) => (
                    <FriendRow
                      key={friend.id}
                      friend={friend}
                      active={selected?.id === friend.id}
                      onOpen={() => navigate({ kind: 'friends', friendId: friend.id })}
                      onMessage={() => navigate({ kind: 'messages', friendId: friend.id })}
                      onRemove={() => openModal('remove-friend', { friendId: friend.id })}
                    />
                  ))}
                </section>
              ) : null}
            </>
          )}
        </div>
      </section>

      <aside className="md-friends__profile" aria-label="Friend profile">
        {selected ? (
          <FriendProfile friend={selected} />
        ) : (
          <EmptyState
            icon={<Users size={19} />}
            title="Select a friend"
            text="Their profile and message action appear here."
            compact
          />
        )}
      </aside>
    </div>
  );
}

function NavRow({
  icon,
  label,
  count,
  active,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="md-friends__navrow"
      data-active={active}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {typeof count === 'number' ? (
        <span className="md-friends__navnum">{count}</span>
      ) : null}
    </button>
  );
}

function Requests({
  requests,
  onAccept,
  onDecline,
}: {
  requests: Array<{ userId: string; displayName: string; username: string; avatarColor?: string }>;
  onAccept: (userId: string) => Promise<void>;
  onDecline: (userId: string) => Promise<void>;
}) {
  if (requests.length === 0) {
    return (
      <EmptyState
        icon={<UserPlus size={19} />}
        title="No pending requests"
        text="Incoming friend requests appear here."
        compact
      />
    );
  }

  return (
    <section className="md-friendgroup">
      <p className="md-friendgroup__label">Pending — {requests.length}</p>
      {requests.map((request) => (
        <div key={request.userId} className="md-requestfriend">
          <Avatar
            name={request.displayName}
            color={request.avatarColor}
            size={30}
          />
          <span className="md-requestfriend__body">
            <span className="md-requestfriend__name">{request.displayName}</span>
            <span className="md-requestfriend__meta">Incoming request · @{request.username}</span>
          </span>
          <Button size="sm" variant="primary" onClick={() => void onAccept(request.userId)}>
            <Check size={13} /> Accept
          </Button>
          <Button size="sm" onClick={() => void onDecline(request.userId)}>
            <X size={13} /> Ignore
          </Button>
        </div>
      ))}
    </section>
  );
}

function FriendRow({
  friend,
  active,
  onOpen,
  onMessage,
  onRemove,
}: {
  friend: Friend;
  active: boolean;
  onOpen: () => void;
  onMessage: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="md-friendrow" data-active={active}>
      <button type="button" className="md-friendrow__main" onClick={onOpen}>
        <Avatar name={friend.displayName} size={30} presence={friend.presence} />
        <span className="md-friendrow__body">
          <span className="md-friendrow__name">{friend.displayName}</span>
          <span className="md-friendrow__handle">
            {friend.note || (friend.presence === 'online' ? 'Online' : 'Offline')}
          </span>
        </span>
      </button>
      <div className="md-friendrow__actions">
        <IconButton label={`Message ${friend.displayName}`} onClick={onMessage}>
          <MessageSquare size={14} />
        </IconButton>
        <IconButton
          label={`Remove ${friend.displayName}`}
          tone="danger"
          onClick={onRemove}
        >
          <Trash2 size={14} />
        </IconButton>
      </div>
    </div>
  );
}

function FriendProfile({ friend }: { friend: Friend }) {
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);

  return (
    <div className="md-profilecard">
      <div className="md-profilecard__top">
        <Avatar name={friend.displayName} size={64} />
        <h2 className="md-profilecard__name">{friend.displayName}</h2>
        <p className="md-profilecard__handle">@{friend.handle}</p>
        <p className="md-profilecard__presence" data-state={friend.presence}>
          <span aria-hidden="true" />
          {friend.presence === 'online' ? 'Online' : 'Offline'}
        </p>
      </div>

      <div className="md-profilecard__body">
        <div className="md-profilecard__field">
          <p className="md-profilecard__label">About</p>
          <p className="md-profilecard__value">
            {friend.note || 'No note yet. Add one when profile notes ship.'}
          </p>
        </div>
        <div className="md-profilecard__field">
          <p className="md-profilecard__label">Friend since</p>
          <p className="md-profilecard__value">
            {new Date(friend.createdAt).toLocaleDateString(undefined, {
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
      </div>

      <div className="md-profilecard__actions">
        <Button
          variant="primary"
          block
          onClick={() => navigate({ kind: 'messages', friendId: friend.id })}
        >
          <MessageSquare size={14} /> Message
        </Button>
        <Button
          block
          variant="danger"
          onClick={() => openModal('remove-friend', { friendId: friend.id })}
        >
          <Trash2 size={14} /> Remove
        </Button>
      </div>
    </div>
  );
}
