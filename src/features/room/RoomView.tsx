import { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Gamepad2,
  Hand,
  Headphones,
  Loader2,
  Maximize2,
  MonitorUp,
  Play,
  ShieldCheck,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useRoom, useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { useUi } from '@/state/ui';
import { Button, EmptyState, Pill } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { ChatThread } from '@/features/chat/ChatThread';
import { ControlPanel, ControlQueueTab } from '@/features/room/ControlPanel';
import { StreamStage } from '@/features/room/StreamStage';
import { PersonCard, useSessionPeople } from '@/features/session/SessionParts';
import { colorFor, vars, type Room } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import { clockTime } from '@/lib/format';
import { formatBitrate } from '@/lib/stream/model';
import './room.css';
import './live.css';

type RoomTab = 'chat' | 'queue' | 'info';

export function RoomView({ roomId }: { roomId: string }) {
  const room = useRoom(roomId);
  const [tab, setTab] = useState<RoomTab>('chat');
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const online = useNetwork((state) => state.status === 'online');
  const signedIn = useNetwork((state) => state.status !== 'signed-out');
  const serverMembers = useNetwork((state) => state.members[roomId]);
  const profile = useWorkspace((state) => state.profile);
  const voiceInRoom = useVoiceRoom((state) => state.roomId === roomId);
  const joining = useVoiceRoom((state) => state.joining && state.roomId === roomId);
  const join = useVoiceRoom((state) => state.join);
  const enterStreamRoom = useStreamRoom((state) => state.enterRoom);
  const enterControlRoom = useControlRoom((state) => state.enterRoom);
  const streamSession = useStreamRoom((state) =>
    state.roomId === roomId ? state.session : null,
  );
  const hosting = useStreamRoom((state) => state.hosting);
  const pausedHere = useStreamRoom((state) => state.pausedShare?.roomId === roomId);
  const controlSession = useControlRoom((state) =>
    state.roomId === roomId ? state.session : null,
  );
  const hostRuntime = useStreamRoom((state) => state.hostRuntime);
  const viewerRuntime = useStreamRoom((state) => state.viewerRuntime);
  const latency = useControlRoom((state) => state.latencyMs);
  const hostId =
    serverMembers?.find((member) => member.role === 'host')?.userId ??
    (room?.isOwned ? profile?.id : undefined);
  const people = useSessionPeople(roomId, hostId);
  const live = Boolean(streamSession);
  const controllerId = controlSession?.controller?.userId ?? null;

  // The stage owns its own fullscreen handling; asking the element is enough
  // and keeps the control bar the only strip over the picture.
  const mediaRef = useRef<HTMLDivElement | null>(null);
  const toggleStageFullscreen = () => {
    const stage = mediaRef.current?.querySelector<HTMLElement>('.md-stage');
    if (!stage) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
      return;
    }
    void stage.requestFullscreen?.().catch(() => undefined);
  };

  useEffect(() => {
    setTab('chat');
  }, [roomId]);

  // Selecting a room joins its media scope. Navigating away intentionally does
  // not tear the scope down: tabs and destinations do not own a live session.
  useEffect(() => {
    const stream = useStreamRoom.getState();
    const control = useControlRoom.getState();
    const streamIdle = !stream.hosting && !stream.watching && !stream.session;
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
    pushToast(
      ok ? `Invite code ${room.inviteCode} copied` : 'Could not copy invite code',
      ok ? 'success' : 'error',
    );
  };

  const runtime = hosting ? hostRuntime : viewerRuntime;
  const stats =
    live && runtime
      ? [
          runtime.height ? `${runtime.height}p` : null,
          runtime.fps ? `${Math.round(runtime.fps)} fps` : null,
          runtime.bitrateKbps ? formatBitrate(runtime.bitrateKbps) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null;

  return (
    <div className="md-live">
      <div className="md-live__main">
        <header className="md-live__head">
          <span
            className="md-live__tile"
            style={vars({ '--tile-a': colorFor(room.id) })}
            aria-hidden="true"
          >
            {room.kind === 'game' ? <Gamepad2 size={20} /> : <Headphones size={20} />}
          </span>

          <div className="md-live__heading">
            <h1 className="md-live__title">
              {room.name}
              <span
                className="md-live__livedot"
                data-live={live || voiceInRoom}
                title={live ? 'Live now' : voiceInRoom ? 'In voice' : 'Idle'}
              />
            </h1>
            <div className="md-live__meta">
              <span className="md-live__chip" data-live={live}>
                <span className="md-live__chipdot" />
                {live ? 'LIVE' : voiceInRoom ? 'IN VOICE' : 'IDLE'}
                {stats ? <span className="md-live__chipmeta">{stats}</span> : null}
                {latency !== null ? (
                  <span className="md-live__chipmeta">· {latency} ms</span>
                ) : null}
              </span>

              <button
                type="button"
                className="md-live__code"
                title="Copy invite code"
                onClick={() => void copyInvite()}
              >
                <Copy size={11} />
                {room.inviteCode}
              </button>

              {controlSession?.enabled ? (
                <span className="md-live__chip" data-handoff="true">
                  <Hand size={11} />
                  Turn Handoff Active
                </span>
              ) : null}

            </div>
          </div>

          <div className="md-live__actions">
            <Button size="sm" onClick={() => void copyInvite()}>
              Invite
            </Button>
            <Button size="sm" onClick={() => navigate({ kind: 'rooms' })}>
              Leave Room
            </Button>
            <Menu
              triggerClassName="md-live__more"
              items={[
                {
                  id: 'copy',
                  label: 'Copy invite code',
                  icon: <Copy size={14} />,
                  onSelect: () => void copyInvite(),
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
          </div>
        </header>

        <section className="md-live__stage">
          <div className="md-live__stagecard" data-live={live} data-overlay={live ? 'true' : undefined}>
            <div className="md-live__media" ref={mediaRef}>
              {live || pausedHere ? (
                <StreamStage
                  scope={{
                    id: room.id,
                    name: room.name,
                    inviteCode: room.inviteCode,
                    canHost: true,
                  }}
                  online={online}
                />
              ) : (
                <div className="md-live__idle">
                  <span className="md-live__idleicon">
                    <MonitorUp size={22} />
                  </span>
                  <h2>No one is sharing yet</h2>
                  <p>Share your game or your screen and it fills this stage.</p>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<MonitorUp size={14} />}
                    disabled={!online}
                    title={online ? 'Share a window or your screen' : 'Reconnect first'}
                    onClick={() => openModal('stream', { roomId: room.id, mode: 'window' })}
                  >
                    Share screen
                  </Button>
                </div>
              )}
            </div>

            <RoomControlBar
              room={room}
              online={online}
              onFullscreen={toggleStageFullscreen}
            />
          </div>
        </section>

        <div className="md-live__tiles" data-count={Math.min(Math.max(people.length, 1), 3)}>
          {people.map((person) => (
            <PersonCard
              key={person.userId}
              person={person}
              controlling={controllerId === person.userId}
            />
          ))}

          {!voiceInRoom ? (
            <div className="md-live__join">
              <span className="md-live__joinicon">
                <Headphones size={18} />
              </span>
              <div className="md-live__joincopy">
                <strong>Not in voice</strong>
                <span>Join to talk with this room.</span>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={joining ? <Loader2 size={13} className="md-spin" /> : <Headphones size={13} />}
                disabled={!online || joining}
                onClick={() => void join(room.id, room.name)}
              >
                {joining ? 'Connecting…' : 'Join voice'}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <aside className="md-live__side" aria-label="Room panel">
        <div className="md-live__tabs" role="tablist" aria-label="Room panels">
          <button
            type="button"
            role="tab"
            className="md-live__tab"
            data-active={tab === 'chat'}
            aria-selected={tab === 'chat'}
            onClick={() => setTab('chat')}
          >
            Chat
          </button>
          <button
            type="button"
            role="tab"
            className="md-live__tab"
            data-active={tab === 'queue'}
            aria-selected={tab === 'queue'}
            onClick={() => setTab('queue')}
          >
            Queue
            <span className="md-live__tabcount">{controlSession?.queue.length ?? 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="md-live__tab"
            data-active={tab === 'info'}
            aria-selected={tab === 'info'}
            onClick={() => setTab('info')}
          >
            Info
          </button>
        </div>

        <div className="md-live__tabbody">
          {tab === 'chat' ? (
            <ChatThread
              scopeType="room"
              scopeId={room.id}
              placeholder={`Message #${room.name}`}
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

          {tab === 'queue' ? (
            <div className="md-live__queue">
              <ControlQueueTab />
              {/* The setup panel only has something to say while a stream runs;
                  a second "remote control is off" card under the queue is noise. */}
              {live ? (
                <div className="md-live__controlwrap">
                  <p className="md-live__sectiontitle">Remote control</p>
                  <ControlPanel />
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'info' ? <RoomInfoTab roomId={room.id} /> : null}
        </div>
      </aside>
    </div>
  );
}

/* ---- Stage control bar -------------------------------------------------- */

function useElapsed(since: number | null | undefined): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [since]);
  if (!since) return '';
  const total = Math.max(0, Math.floor((now - since) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function RoomControlBar({
  room,
  online,
  onFullscreen,
}: {
  room: Room;
  online: boolean;
  onFullscreen: () => void;
}) {
  const profile = useWorkspace((state) => state.profile);
  const accountId = useNetwork((state) => state.user?.id);
  const selfId = accountId ?? profile?.id;
  const voiceInRoom = useVoiceRoom((state) => state.roomId === room.id);
  const joining = useVoiceRoom((state) => state.joining && state.roomId === room.id);
  const join = useVoiceRoom((state) => state.join);
  const control = useControlRoom((state) =>
    state.roomId === room.id ? state.session : null,
  );
  const local = useControlRoom((state) => (state.roomId === room.id ? state.local : 'idle'));
  const request = useControlRoom((state) => state.request);
  const cancel = useControlRoom((state) => state.cancel);
  const release = useControlRoom((state) => state.release);
  const startControlling = useControlRoom((state) => state.startControlling);
  const emergencyStop = useControlRoom((state) => state.emergencyStop);
  const watch = useStreamRoom((state) => state.watch);
  const watching = useStreamRoom((state) => state.watching);
  const streaming = useStreamRoom((state) => Boolean(state.session));
  const hosting = useStreamRoom((state) => state.hosting);
  const stopHosting = useStreamRoom((state) => state.stopHosting);
  const unwatch = useStreamRoom((state) => state.unwatch);
  const streamAudio = useStreamRoom((state) =>
    state.hosting ? state.hasSystemAudio : state.hasRemoteAudio,
  );
  const audioMuted = useStreamRoom((state) => state.systemAudioMuted);
  const setAudioMuted = useStreamRoom((state) => state.setSystemAudioMuted);
  const disableControl = useControlRoom((state) => state.disable);
  const enableControl = useControlRoom((state) => state.enable);
  const controlBusy = useControlRoom((state) => state.busy);
  const pushToast = useUi((state) => state.pushToast);

  const controller = control?.controller ?? null;
  const enabled = Boolean(control?.enabled);
  const mine = Boolean(controller && selfId && controller.userId === selfId);
  const streamHostId = useStreamRoom((state) =>
    state.roomId === room.id ? state.session?.host.userId : undefined,
  );
  // Control belongs to whoever runs the stream, not to the room owner.
  const isHost =
    Boolean(streamHostId && selfId && streamHostId === selfId) ||
    Boolean(control && selfId && control.host.userId === selfId);
  const next = control?.queue[0] ?? null;
  const queued =
    local === 'requesting' ||
    Boolean(control?.queue.some((person) => person.userId === selfId));
  const elapsed = useElapsed(controller ? control?.since : null);

  const start = () => {
    if (!watching) watch();
    void startControlling();
  };

  return (
    <div className="md-live__bar" role="toolbar" aria-label="Room stage controls">
      <span className="md-live__barwho">
        <Gamepad2 size={13} className="md-live__baricon" />
        {controller ? (
          <>
            Controlling: <strong>{controller.displayName}</strong>
            {elapsed ? <span className="md-live__barmeta">{elapsed}</span> : null}
          </>
        ) : enabled ? (
          'Nobody is controlling'
        ) : (
          'Remote control is off'
        )}
      </span>

      {next ? (
        <span className="md-live__chip">
          <Hand size={11} />
          Next: {next.userId === selfId ? `You (${profile?.displayName ?? 'you'})` : next.displayName}
        </span>
      ) : null}

      <span className="md-live__barspacer" />

      {!voiceInRoom ? (
        <Button
          size="sm"
          variant="primary"
          icon={joining ? <Loader2 size={13} className="md-spin" /> : <Headphones size={13} />}
          disabled={!online || joining}
          onClick={() => void join(room.id, room.name)}
        >
          {joining ? 'Connecting…' : 'Join voice'}
        </Button>
      ) : null}

      {isHost ? (
        enabled ? (
          <Button
            size="sm"
            variant="danger-strong"
            icon={<ShieldCheck size={13} />}
            title="Stop remote control at once (Ctrl+Alt+F12)"
            onClick={() => emergencyStop()}
          >
            Emergency stop · Ctrl+Alt+F12
          </Button>
        ) : (
          <Button
            size="sm"
            icon={<ShieldCheck size={13} />}
            disabled={!streaming || controlBusy}
            title={
              streaming
                ? 'Allow remote players to control the window or screen you are sharing'
                : 'Start a stream first'
            }
            onClick={() => {
              void enableControl().then((ok) => {
                if (ok) pushToast('Remote control enabled for this stream', 'success');
                else pushToast(useControlRoom.getState().error ?? 'Could not enable control', 'error');
              });
            }}
          >
            Enable control
          </Button>
        )
      ) : null}

      {!isHost ? (
        queued ? (
          <Button size="sm" icon={<Hand size={13} />} onClick={() => cancel()}>
            Cancel request
          </Button>
        ) : local === 'granted' ? (
          <Button size="sm" variant="primary" icon={<Play size={13} />} onClick={start}>
            Start controlling
          </Button>
        ) : local === 'active' || local === 'connecting' || mine ? (
          <Button size="sm" variant="primary" onClick={() => release()}>
            Release control
          </Button>
        ) : (
          <Button
            size="sm"
            variant="primary"
            icon={<Hand size={13} />}
            disabled={!enabled || !voiceInRoom}
            title={
              !voiceInRoom
                ? 'Join voice before requesting control'
                : enabled
                  ? 'Ask the host for a turn'
                  : 'The host has not enabled remote control'
            }
            onClick={() => request()}
          >
            Request Control
          </Button>
        )
      ) : null}

      {/* The stage strip also owns the stream actions, because the stage's own
          footer is hidden while this bar sits on the picture. */}
      {streaming ? (
        <span className="md-live__bargroup">
          {streamAudio ? (
            <Button
              size="sm"
              icon={audioMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
              aria-label={audioMuted ? 'Unmute game audio' : 'Mute game audio'}
              title={audioMuted ? 'Unmute game audio' : 'Mute game audio'}
              onClick={() => setAudioMuted(!audioMuted)}
            />
          ) : null}
          <Button
            size="sm"
            icon={<Maximize2 size={12} />}
            aria-label="Fullscreen"
            title="Fill the screen with the stage"
            onClick={onFullscreen}
          />
          {hosting ? (
            <Button
              size="sm"
              variant="danger"
              icon={<Square size={12} />}
              title="Stop sharing and end the stream"
              onClick={() => {
                disableControl();
                stopHosting();
              }}
            >
              Stop stream
            </Button>
          ) : watching ? (
            <Button
              size="sm"
              icon={<Square size={12} />}
              title="Stop watching this stream"
              onClick={() => unwatch()}
            >
              Leave stream
            </Button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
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
