import { useEffect, useMemo, useState } from 'react';
import { LogIn, MessageSquare, Plus, Search, UserPlus, Users } from 'lucide-react';
import { Avatar, Button, EmptyState, IconButton } from '@/components/ui';
import { ChatThread } from '@/features/chat/ChatThread';
import { GroupAvatar, GroupView } from '@/features/groups/GroupView';
import { relativeTime } from '@/lib/format';
import type { Friend, Group, Message } from '@/lib/model';
import { scopeKey, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import './messages.css';

export function MessagesView({
  friendId,
  groupId,
}: {
  friendId: string | null;
  groupId: string | null;
}) {
  const friends = useWorkspace((state) => state.friends);
  const groups = useWorkspace((state) => state.groups);
  const messages = useWorkspace((state) => state.messages);
  const loadMessages = useWorkspace((state) => state.loadMessages);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const setSearchOpen = useUi((state) => state.setSearchOpen);
  const [query, setQuery] = useState('');

  const friendKey = friends.map((friend) => friend.id).join(',');
  const groupKey = groups.map((group) => group.id).join(',');

  useEffect(() => {
    for (const friend of friends) {
      void loadMessages('dm', friend.id);
    }
    // friendKey intentionally captures the set without re-running on reorder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendKey, loadMessages]);

  useEffect(() => {
    for (const group of groups) {
      void loadMessages('group', group.id);
    }
    // groupKey does the same for groups.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey, loadMessages]);

  const groupRows = useMemo(() => {
    return groups
      .map((group) => {
        const thread = messages[scopeKey('group', group.id)] ?? [];
        return { group, latest: thread.length ? thread[thread.length - 1] : null };
      })
      .sort((a, b) => {
        const at = a.latest?.createdAt ?? a.group.lastMessageAt ?? a.group.createdAt;
        const bt = b.latest?.createdAt ?? b.group.lastMessageAt ?? b.group.createdAt;
        return bt - at || a.group.name.localeCompare(b.group.name);
      });
  }, [groups, messages]);

  const conversations = useMemo(() => {
    return friends
      .map((friend) => {
        const thread = messages[scopeKey('dm', friend.id)] ?? [];
        return { friend, latest: thread.length ? thread[thread.length - 1] : null };
      })
      .sort((a, b) => {
        const at = a.latest?.createdAt ?? 0;
        const bt = b.latest?.createdAt ?? 0;
        if (at !== bt) return bt - at;
        return a.friend.displayName.localeCompare(b.friend.displayName);
      });
  }, [friends, messages]);

  const selectedGroup = groupId ? groups.find((group) => group.id === groupId) ?? null : null;
  const selected =
    !selectedGroup
      ? friends.find((friend) => friend.id === friendId) ?? conversations[0]?.friend ?? null
      : null;

  // Instant filter over names and the last line, so long lists stay usable.
  const needle = query.trim().toLowerCase();
  const shownGroups = needle
    ? groupRows.filter((row) => row.group.name.toLowerCase().includes(needle))
    : groupRows;
  const shownConversations = needle
    ? conversations.filter(
        (row) =>
          row.friend.displayName.toLowerCase().includes(needle) ||
          row.friend.handle.toLowerCase().includes(needle) ||
          (row.latest ? row.latest.body.toLowerCase().includes(needle) : false),
      )
    : conversations;
  const noMatches = needle.length > 0 && shownGroups.length + shownConversations.length === 0;

  return (
    <div className="md-messages">
      <aside className="md-messages__list" aria-label="Conversations">
        <header className="md-messages__listhead">
          <div>
            <h1 className="md-messages__title">Messages</h1>
            <p className="md-messages__sub">
              {groups.length} {groups.length === 1 ? 'group' : 'groups'} · {friends.length} DM
            </p>
          </div>
          <div className="md-messages__actions">
            <IconButton label="Join a group" onClick={() => openModal('join-group')}>
              <LogIn size={15} />
            </IconButton>
            <IconButton label="Create a group" onClick={() => openModal('create-group')}>
              <Plus size={15} />
            </IconButton>
          </div>
        </header>

        <label className="md-messages__filter">
          <Search size={13} aria-hidden="true" />
          <input
            value={query}
            placeholder="Filter conversations..."
            aria-label="Filter conversations"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <div className="md-messages__scroll">
          {noMatches ? (
            <div className="md-messages__empty-list">
              <Search size={15} />
              <p>No conversation matches “{query}”.</p>
              <button type="button" onClick={() => setQuery('')}>
                Clear filter
              </button>
            </div>
          ) : null}
          <div className="md-messages__sectionhead">
            <p className="md-messages__label">Groups</p>
            <span className="md-messages__count">{groups.length}</span>
          </div>
          {shownGroups.length === 0 ? (
            needle ? null : (
              <div className="md-messages__empty-list md-messages__empty-list--tight">
                <Users size={16} />
                <p>No groups yet. Start one for a private circle.</p>
              </div>
            )
          ) : (
            shownGroups.map(({ group, latest }) => (
              <GroupRow
                key={group.id}
                group={group}
                latest={latest}
                active={selectedGroup?.id === group.id}
                onOpen={() => navigate({ kind: 'messages', groupId: group.id })}
              />
            ))
          )}

          <div className="md-messages__sectionhead md-messages__sectionhead--spaced">
            <p className="md-messages__label">Direct messages</p>
            <IconButton label="Add friend" onClick={() => openModal('add-friend')}>
              <UserPlus size={14} />
            </IconButton>
          </div>
          {shownConversations.length === 0 ? (
            needle ? null : (
              <div className="md-messages__empty-list md-messages__empty-list--tight">
                <MessageSquare size={16} />
                <p>No direct messages yet.</p>
              </div>
            )
          ) : (
            shownConversations.map(({ friend, latest }) => (
              <ConversationRow
                key={friend.id}
                friend={friend}
                latest={latest}
                active={selected?.id === friend.id}
                onOpen={() => navigate({ kind: 'messages', friendId: friend.id })}
              />
            ))
          )}
        </div>

        <p className="md-messages__note">
          Groups are private and invitation-only. Messages are stored on your server; direct
          messages are still saved on this PC.
        </p>
      </aside>

      {selectedGroup ? (
        <GroupView group={selectedGroup} />
      ) : (
        <section className="md-messages__pane" aria-label="Conversation">
          {selected ? (
            <>
              <header className="md-messages__panehead">
                <Avatar name={selected.displayName} size={32} presence={selected.presence} />
                <div className="md-messages__who">
                  <p className="md-messages__name">{selected.displayName}</p>
                  <p className="md-messages__meta">
                    @{selected.handle}
                    <span className="md-messages__dot" aria-hidden="true" />
                    {selected.presence === 'online' ? 'Active now' : 'Offline'}
                  </p>
                </div>
                <div className="md-messages__paneactions">
                  <Button
                    size="sm"
                    icon={<Search size={13} />}
                    onClick={() => setSearchOpen(true)}
                  >
                    Search
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Plus size={13} />}
                    onClick={() => openModal('create-room')}
                  >
                    New room
                  </Button>
                </div>
              </header>
              <ChatThread
                scopeType="dm"
                scopeId={selected.id}
                placeholder={`Message @${selected.displayName}`}
                emptyTitle={`This is the start of your DM with ${selected.displayName}`}
                emptyText="Send the first message — it is saved locally and delivered when you are signed in."
              />
            </>
          ) : (
            <EmptyState
              icon={<MessageSquare size={20} />}
              title="No conversation selected"
              text="Add a friend or create a group to start a conversation."
              action={
                <Button size="sm" onClick={() => openModal('add-friend')}>
                  Add friend
                </Button>
              }
            />
          )}
        </section>
      )}
    </div>
  );
}

function GroupRow({
  group,
  latest,
  active,
  onOpen,
}: {
  group: Group;
  latest: Message | null;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="md-convrow" data-active={active} onClick={onOpen}>
      <GroupAvatar group={group} />
      <span className="md-convrow__body">
        <span className="md-convrow__name">{group.name}</span>
        <span className="md-convrow__preview">
          {latest
            ? latest.body
            : `${group.members.length} ${group.members.length === 1 ? 'member' : 'members'} · Invite only`}
        </span>
      </span>
      {latest ? <span className="md-convrow__time">{relativeTime(latest.createdAt)}</span> : null}
    </button>
  );
}

function ConversationRow({
  friend,
  latest,
  active,
  onOpen,
}: {
  friend: Friend;
  latest: Message | null;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="md-convrow"
      data-active={active}
      onClick={onOpen}
    >
      <Avatar name={friend.displayName} size={30} presence={friend.presence} />
      <span className="md-convrow__body">
        <span className="md-convrow__name">{friend.displayName}</span>
        <span className="md-convrow__preview">
          {latest ? latest.body : `@${friend.handle}`}
        </span>
      </span>
      {latest ? (
        <span className="md-convrow__time">{relativeTime(latest.createdAt)}</span>
      ) : null}
    </button>
  );
}
