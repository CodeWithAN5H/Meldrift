import { useEffect, useState } from 'react';
import {
  Copy,
  Gamepad2,
  Hash,
  PanelRight,
  PanelRightClose,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { scopeKey, useRoom, useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom, type ControlLocal } from '@/state/controlRoom';
import type { ControlSessionView } from '@shared/protocol';
import { useUi } from '@/state/ui';
import { Button, EmptyState, IconButton, Pill } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { ChatThread } from '@/features/chat/ChatThread';
import { ControlQueueTab } from '@/features/room/ControlPanel';
import { ActiveSession } from '@/features/session/ActiveSession';
import { colorFor, vars } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import { clockTime } from '@/lib/format';
import './room.css';

type RoomTab = 'chat' | 'queue' | 'info';

export function RoomView({ roomId }: { roomId: string }) {
  const room = useRoom(roomId);
  const [tab, setTab] = useState<RoomTab>('chat');
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const toggleContext = useUi((state) => state.toggleContext);
  const contextOpen = useUi((state) => state.contextOpen);
  const online = useNetwork((state) => state.status === 'online');
  const signedIn = useNetwork((state) => state.status !== 'signed-out');
  const serverMembers = useNetwork((state) => state.members[roomId]);
  const messageCount = useWorkspace(
    (state) => state.messages[scopeKey('room', roomId)]?.length ?? 0,
  );
  const profile = useWorkspace((state) => state.profile);
  const voiceCount = useVoiceRoom((state) =>
    state.roomId === roomId ? Object.keys(state.participants).length + 1 : 0,
  );
  const enterStreamRoom = useStreamRoom((state) => state.enterRoom);
  const enterControlRoom = useControlRoom((state) => state.enterRoom);
  const controlSession = useControlRoom((state) =>
    state.roomId === roomId ? state.session : null,
  );
  const controlLocal = useControlRoom((state) =>
    state.roomId === roomId ? state.local : 'idle',
  );
  const hostId =
    serverMembers?.find((member) => member.role === 'host')?.userId ??
    (room?.isOwned ? profile?.id : undefined);

  useEffect(() => {
    setTab('chat');
  }, [roomId]);

  // Selecting a room joins its media scope. Navigating away intentionally does
  // not tear the scope down: tabs and destinations do not own a live session.
  useEffect(() => {
    const stream = useStreamRoom.getState();
    const control = useControlRoom.getState();
    const streamIdle = !stream.hosting && !stream.watching && !stream.session;
    // The server always returns a view, so "no session" never happens after the
    // first room; an unused view (not enabled, nobody controlling, no armed
    // window) is idle too.
    const controlIdle =
      control.local === 'idle' &&
      !control.armed &&
      (!control.session || (!control.session.enabled && !control.session.controller));
    if (stream.roomId === roomId || streamIdle) enterStreamRoom(roomId);
    if (control.roomId === roomId || controlIdle) enterControlRoom(roomId);
  }, [roomId, enterStreamRoom, enterControlRoom]);

  if (!room) {
    return (
      <div className="md-page">
        <div className="md-card">
          <EmptyState
            icon={<Users size={20} />}
            title="Room not found"
            text="It may have been deleted from this PC."
            action={
              <Button variant="primary" onClick={() => navigate({ kind: 'rooms' })}>
                Back to rooms
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const copyInvite = async () => {
    const ok = await copyText(room.inviteCode);
    pushToast(ok ? `Invite code ${room.inviteCode} copied` : 'Could not copy invite code', ok ? 'success' : 'error');
  };

  return (
    <div className="md-room">
      <header className="md-room__head">
        <span
          className="md-room__tile"
          style={vars({ '--tile-a': colorFor(room.id) })}
          aria-hidden="true"
        >
          {room.kind === 'game' ? <Gamepad2 size={21} /> : <Users size={21} />}
        </span>

        <div className="md-room__heading">
          <h1 className="md-room__title">
            {room.name}
            <span
              className="md-room__livedot"
              data-live={voiceCount > 0}
              title={voiceCount > 0 ? `${voiceCount} in voice` : 'No one is in voice'}
            />
          </h1>
          <p className="md-room__meta">
            {(serverMembers?.length ?? 1)} {(serverMembers?.length ?? 1) === 1 ? 'member' : 'members'}
            <span aria-hidden="true">·</span>
            {room.kind === 'game' ? 'Gaming' : 'Voice'}
            <span aria-hidden="true">·</span>
            {room.gameTitle ?? 'No game selected'}
            {voiceCount > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                {voiceCount} in voice
              </>
            ) : null}
          </p>
        </div>

        <div className="md-room__actions">
          <button
            type="button"
            className="md-room__code"
            title="Copy invite code"
            onClick={() => void copyInvite()}
          >
            <Hash size={11} />
            {room.inviteCode}
          </button>
          <ControlBadge
            session={controlSession}
            local={controlLocal}
            selfId={profile?.id ?? null}
          />
          <IconButton
            label={contextOpen ? 'Hide room details' : 'Show room details'}
            onClick={toggleContext}
          >
            {contextOpen ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
          </IconButton>
          <Button size="sm" icon={<UserPlus size={14} />} onClick={() => void copyInvite()}>
            Invite
          </Button>
          <Button size="sm" onClick={() => navigate({ kind: 'rooms' })}>
            Leave room
          </Button>
          <Menu
            items={[
              {
                id: 'copy',
                label: 'Copy invite code',
                icon: <Copy size={14} />,
                onSelect: () => void copyInvite(),
              },
              // Only the owner can delete: the server refuses anyone else, so
              // do not offer an action that would fail.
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
        </div>
      </header>

      <ActiveSession
        kind="room"
        online={online}
        scope={{
          id: room.id,
          name: room.name,
          inviteCode: room.inviteCode,
          canHost: room.isOwned,
          hostId,
        }}
      />

      <section className="md-room__panel">
        <div className="md-tabs md-room__tabs">
          <button type="button" className="md-tab" data-active={tab === 'chat'} onClick={() => setTab('chat')}>
            Chat<span className="md-tab__count">{messageCount || ''}</span>
          </button>
          <button type="button" className="md-tab" data-active={tab === 'queue'} onClick={() => setTab('queue')}>
            Player queue
            <span className="md-tab__count">{controlSession?.queue.length ?? 0}</span>
          </button>
          <button type="button" className="md-tab" data-active={tab === 'info'} onClick={() => setTab('info')}>
            Game info
          </button>
        </div>

        <div className="md-room__tabbody">
          {tab === 'chat' ? (
            <ChatThread
              scopeType="room"
              scopeId={room.id}
              placeholder={`Message ${room.name}`}
              emptyTitle="No messages in this room yet"
              emptyText={
                online
                  ? 'Say hello. Messages are delivered to everyone in this room through your server.'
                  : signedIn
                    ? 'Reconnecting to your server. Messages send once it is back.'
                    : 'Say hello. Messages are saved on this PC until you sign in.'
              }
            />
          ) : null}

          {tab === 'queue' ? <ControlQueueTab /> : null}

          {tab === 'info' ? <RoomInfoTab roomId={room.id} /> : null}
        </div>
      </section>
    </div>
  );
}

/* Truthful handoff badge: it names a real queue state, never a guess. */
function ControlBadge({
  session,
  local,
  selfId,
}: {
  session: ControlSessionView | null;
  local: ControlLocal;
  selfId: string | null;
}) {
  if (local === 'requesting') {
    return (
      <span className="md-room__control" data-tone="waiting">
        Waiting for host approval
      </span>
    );
  }
  const controller = session?.controller ?? null;
  if (controller) {
    const mine = selfId !== null && controller.userId === selfId;
    return (
      <span className="md-room__control" data-tone={session?.controllerActive ? 'active' : 'queued'}>
        <ShieldCheck size={11} />
        {mine ? 'You are controlling' : `${controller.displayName} is controlling`}
      </span>
    );
  }
  if (session?.enabled) {
    const next = session.queue[0];
    return (
      <span className="md-room__control" data-tone="queued">
        Control ready{next ? ` · next ${next.displayName}` : ''}
      </span>
    );
  }
  return null;
}

function RoomInfoTab({ roomId }: { roomId: string }) {
  const room = useRoom(roomId);
  const updateRoom = useWorkspace((state) => state.updateRoom);
  const pushToast = useUi((state) => state.pushToast);
  const [name, setName] = useState(room?.name ?? '');
  const [gameTitle, setGameTitle] = useState(room?.gameTitle ?? '');

  useEffect(() => {
    setName(room?.name ?? '');
    setGameTitle(room?.gameTitle ?? '');
  }, [room?.id, room?.name, room?.gameTitle]);

  if (!room) return null;

  return (
    <div className="md-roomtab md-roomtab--form">
      <div className="md-inforow">
        <label className="md-label" htmlFor="room-name">
          Room name
        </label>
        <input
          id="room-name"
          className="md-input"
          value={name}
          maxLength={40}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => updateRoom(room.id, { name })}
        />
      </div>

      <div className="md-inforow">
        <label className="md-label" htmlFor="room-game">
          Game title
        </label>
        <input
          id="room-game"
          className="md-input"
          value={gameTitle}
          maxLength={60}
          placeholder="No game selected"
          onChange={(event) => setGameTitle(event.target.value)}
          onBlur={() => updateRoom(room.id, { gameTitle: gameTitle.trim() || null })}
        />
      </div>

      <div className="md-inforow">
        <p className="md-label">Invite code</p>
        <div className="md-code">
          <span>{room.inviteCode}</span>
          <Button
            size="sm"
            icon={<Copy size={13} />}
            onClick={async () => {
              const ok = await copyText(room.inviteCode);
              pushToast(ok ? 'Invite code copied' : 'Could not copy code', ok ? 'success' : 'error');
            }}
          >
            Copy
          </Button>
        </div>
        <p className="md-hint">
          Codes are generated locally. Cross-device joining needs the signaling
          service (M2).
        </p>
      </div>

      <dl className="md-infogrid">
        <div>
          <dt>Created</dt>
          <dd>{clockTime(room.createdAt)}</dd>
        </div>
        <div>
          <dt>Last activity</dt>
          <dd>{clockTime(room.lastActiveAt)}</dd>
        </div>
        <div>
          <dt>You are the</dt>
          <dd>{room.isOwned ? 'Host' : 'Member'}</dd>
        </div>
        <div>
          <dt>Permission model</dt>
          <dd>Host grants control</dd>
        </div>
      </dl>

      <div className="md-infoactions">
        <Pill tone="accent">
          <ShieldCheck size={11} /> Input gated by host
        </Pill>
        <span className="md-hint">
          {room.isOwned
            ? 'No remote input can reach this PC until you explicitly grant control.'
            : 'The host controls your access to the game.'}
        </span>
      </div>
    </div>
  );
}
