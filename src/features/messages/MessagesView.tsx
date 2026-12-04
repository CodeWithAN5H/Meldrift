import { useEffect, useMemo } from 'react';
import { MessageSquare, UserPlus } from 'lucide-react';
import { Avatar, Button, EmptyState, IconButton } from '@/components/ui';
import { ChatThread } from '@/features/chat/ChatThread';
import { relativeTime } from '@/lib/format';
import type { Friend, Message } from '@/lib/model';
import { scopeKey, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import './messages.css';

/* Direct messages only. Group conversations are gated on the Groups backend
   (Stage 8 C5), so they are not shown here until that milestone is approved. */
export function MessagesView({ friendId }: { friendId: string | null }) {
  const friends = useWorkspace((state) => state.friends);
  const messages = useWorkspace((state) => state.messages);
  const loadMessages = useWorkspace((state) => state.loadMessages);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);

  const friendKey = friends.map((friend) => friend.id).join(',');

  useEffect(() => {
    for (const friend of friends) {
      void loadMessages('dm', friend.id);
    }
    // friendKey intentionally captures the set without re-running on reorder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendKey, loadMessages]);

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

  const selected =
    friends.find((friend) => friend.id === friendId) ?? conversations[0]?.friend ?? null;

  return (
    <div className="md-messages">
      <aside className="md-messages__list" aria-label="Direct messages">
        <header className="md-messages__listhead">
          <div>
            <h1 className="md-messages__title">Messages</h1>
            <p className="md-messages__sub">
              {friends.length} {friends.length === 1 ? 'conversation' : 'conversations'}
            </p>
          </div>
          <IconButton label="Add friend" onClick={() => openModal('add-friend')}>
            <UserPlus size={16} />
          </IconButton>
        </header>

        <p className="md-messages__label">Direct messages</p>

        <div className="md-messages__scroll">
          {conversations.length === 0 ? (
            <div className="md-messages__empty-list">
              <MessageSquare size={18} />
              <p>No direct messages yet.</p>
            </div>
          ) : (
            conversations.map(({ friend, latest }) => (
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
          Group conversations are not available yet. Direct messages are saved on this PC.
        </p>
      </aside>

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
            text="Add a friend to start a direct message."
            action={
              <Button size="sm" onClick={() => openModal('add-friend')}>
                Add friend
              </Button>
            }
          />
        )}
      </section>
    </div>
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
