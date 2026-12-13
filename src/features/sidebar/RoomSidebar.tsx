import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Headphones,
  Layers,
  Link2,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  ScreenShare,
  Settings,
  Video,
  VideoOff,
  VolumeX,
} from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { Avatar, IconButton } from '@/components/ui';
import { colorFor, vars, type Room } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, clampSidebarWidth } from '@/lib/stream/presentation';
import './sidebar.css';

export function RoomSidebar({ compact = false }: { compact?: boolean }) {
  const rooms = useWorkspace((state) => state.rooms);
  const settings = useWorkspace((state) => state.settings);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const view = useUi((state) => state.view);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const voiceRoomId = useVoiceRoom((state) => state.roomId);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const collapsed = settings.sidebarCollapsed || compact;

  const activeRoomId = view.kind === 'room' ? view.roomId : null;
  const activeRoom =
    activeRoomId !== null ? rooms.find((room) => room.id === activeRoomId) ?? null : null;

  const onResizeStart = useCallback(
    (event: ReactMouseEvent) => {
      if (collapsed) return;
      event.preventDefault();
      dragRef.current = { startX: event.clientX, startWidth: settings.sidebarWidth };
    },
    [collapsed, settings.sidebarWidth],
  );

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      useWorkspace.setState((state) => ({
        settings: {
          ...state.settings,
          sidebarWidth: clampSidebarWidth(drag.startWidth + (event.clientX - drag.startX)),
        },
      }));
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      void updateSettings({ sidebarWidth: useWorkspace.getState().settings.sidebarWidth });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, [updateSettings]);

  if (collapsed) {
    return (
      <aside className="md-side md-side--collapsed" aria-label="Rooms">
        <IconButton
          label="Expand the room panel"
          className="md-side__expand"
          onClick={() => {
            if (compact) {
              useUi
                .getState()
                .pushToast('Widen the window to expand the room panel.', 'info');
              return;
            }
            void updateSettings({ sidebarCollapsed: false });
          }}
        >
          <ChevronRight size={16} />
        </IconButton>
        <div className="md-side__strip">
          {rooms.slice(0, 8).map((room) => (
            <button
              key={room.id}
              type="button"
              className="md-side__stripitem"
              data-active={activeRoomId === room.id}
              aria-label={room.name}
              title={room.name}
              onClick={() => navigate({ kind: 'room', roomId: room.id })}
            >
              {room.name.slice(0, 1).toUpperCase()}
            </button>
          ))}
        </div>
      </aside>
    );
  }

  return (
    <aside className="md-side" aria-label="Rooms">
      <div className="md-side__scroll">
        <div className="md-side__head">
          <h2 className="md-eyebrow">Rooms</h2>
          <div className="md-side__headactions">
            <IconButton
              label="Collapse the room panel"
              className="md-side__add"
              onClick={() => void updateSettings({ sidebarCollapsed: true })}
            >
              <ChevronLeft size={15} />
            </IconButton>
            <IconButton
              label="Create room"
              className="md-side__add"
              onClick={() => openModal('create-room')}
            >
              <Plus size={16} />
            </IconButton>
          </div>
        </div>

        <div className="md-side__section">
          {rooms.length === 0 ? (
            <button
              type="button"
              className="md-side__empty"
              onClick={() => openModal('create-room')}
            >
              <Layers size={16} />
              <span>No rooms yet — create your first one.</span>
            </button>
          ) : (
            <ul className="md-roomlist">
              {rooms.map((room) => (
                <li key={room.id}>
                  <RoomRow
                    room={room}
                    active={room.id === activeRoomId}
                    live={voiceRoomId === room.id}
                    onOpen={() => navigate({ kind: 'room', roomId: room.id })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <VoiceDock room={activeRoom} />

      <span
        className="md-side__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the room panel"
        aria-valuenow={settings.sidebarWidth}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        tabIndex={0}
        onMouseDown={onResizeStart}
        onDoubleClick={() => void updateSettings({ sidebarWidth: 264 })}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowLeft' ? -16 : 16;
          void updateSettings({
            sidebarWidth: clampSidebarWidth(useWorkspace.getState().settings.sidebarWidth + delta),
          });
        }}
      />
    </aside>
  );
}

/* ---- Voice and controls dock ------------------------------------------- */

function VoiceDock({ room }: { room: Room | null }) {
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const status = useNetwork((state) => state.status);
  const user = useNetwork((state) => state.user);
  const profile = useWorkspace((state) => state.profile);
  const inVoice = useVoiceRoom((state) => Boolean(state.roomId));
  const muted = useVoiceRoom((state) => state.muted);
  const deafened = useVoiceRoom((state) => state.deafened);
  const camera = useVoiceRoom((state) => state.cameraEnabled);
  const cameraStarting = useVoiceRoom((state) => state.cameraStarting);
  const toggleMuted = useVoiceRoom((state) => state.toggleMuted);
  const toggleDeafened = useVoiceRoom((state) => state.toggleDeafened);
  const toggleCamera = useVoiceRoom((state) => state.toggleCamera);
  const leaveVoice = useVoiceRoom((state) => state.leave);
  const sharing = useStreamRoom((state) => state.hosting);
  const stopHosting = useStreamRoom((state) => state.stopHosting);

  const name = user?.displayName ?? profile?.displayName ?? 'Guest';
  const stateLabel =
    status === 'online'
      ? 'Connected'
      : status === 'reconnecting'
        ? 'Reconnecting'
        : status === 'connecting'
          ? 'Connecting'
          : 'Offline';

  const copyInvite = async () => {
    if (!room) {
      pushToast('Open a room to copy its invite code', 'info');
      return;
    }
    const ok = await copyText(room.inviteCode);
    pushToast(
      ok ? `Invite code ${room.inviteCode} copied` : 'Could not copy invite code',
      ok ? 'success' : 'error',
    );
  };

  return (
    <div className="md-voicedock">
      <p className="md-voicedock__title">Voice &amp; Controls</p>
      <div className="md-voicedock__row">
        <button
          type="button"
          className="md-voicedock__btn"
          data-on={inVoice && !muted}
          disabled={!inVoice}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
          title={inVoice ? (muted ? 'Unmute microphone' : 'Mute microphone') : 'Join voice first'}
          onClick={toggleMuted}
        >
          {muted ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button
          type="button"
          className="md-voicedock__btn"
          data-on={deafened}
          disabled={!inVoice}
          aria-label={deafened ? 'Undeafen' : 'Deafen'}
          title={deafened ? 'Undeafen' : 'Deafen'}
          onClick={toggleDeafened}
        >
          {deafened ? <VolumeX size={16} /> : <Headphones size={16} />}
        </button>
        <button
          type="button"
          className="md-voicedock__btn"
          data-on={camera}
          disabled={!inVoice || cameraStarting}
          aria-label={camera ? 'Turn camera off' : 'Turn camera on'}
          title={inVoice ? (camera ? 'Turn camera off' : 'Turn camera on') : 'Join voice first'}
          onClick={() => void toggleCamera()}
        >
          {camera ? <Video size={16} /> : <VideoOff size={16} />}
        </button>
        <button
          type="button"
          className="md-voicedock__btn"
          data-on={sharing}
          aria-label={sharing ? 'Stop sharing your screen' : 'Share your screen'}
          title={
            sharing
              ? 'Stop sharing your screen'
              : room
                ? 'Share a window or your screen'
                : 'Open a room to share your screen'
          }
          onClick={() => {
            if (sharing) {
              stopHosting();
              return;
            }
            if (room) {
              openModal('stream', { roomId: room.id, mode: 'window' });
              return;
            }
            pushToast('Open a room to share your screen', 'info');
          }}
        >
          <ScreenShare size={16} />
        </button>
        <button
          type="button"
          className="md-voicedock__btn"
          aria-label="Copy invite link"
          title="Copy invite code"
          onClick={() => void copyInvite()}
        >
          <Link2 size={16} />
        </button>
        {inVoice ? (
          <button
            type="button"
            className="md-voicedock__btn md-voicedock__btn--leave"
            aria-label="Leave voice"
            title="Leave voice"
            onClick={() => leaveVoice()}
          >
            <PhoneOff size={16} />
          </button>
        ) : null}
      </div>

      <div className="md-voicedock__user">
        <button
          type="button"
          className="md-voicedock__btn md-voicedock__settings"
          aria-label="Settings"
          title="Settings"
          onClick={() => navigate({ kind: 'settings' })}
        >
          <Settings size={16} />
        </button>
        <Avatar
          name={name}
          color={profile?.avatarColor}
          size={30}
          presence={status === 'online' ? 'online' : 'offline'}
        />
        <span className="md-voicedock__copy">
          <span className="md-voicedock__name">{name}</span>
          <span className="md-voicedock__meta">
            <span className="md-voicedock__dot" data-state={status} />
            {stateLabel}
            {inVoice ? ' · In voice' : ''}
          </span>
        </span>
      </div>
    </div>
  );
}

function RoomRow({
  room,
  active,
  live,
  onOpen,
}: {
  room: Room;
  active: boolean;
  live: boolean;
  onOpen: () => void;
}) {
  const accent = colorFor(room.id);
  const isGame = room.kind === 'game';
  const meta = live
    ? 'LIVE'
    : isGame
      ? room.gameTitle ?? 'Game room'
      : 'Voice room';
  return (
    <button type="button" className="md-roomrow" data-active={active} onClick={onOpen}>
      <span
        className="md-roomrow__tile"
        style={vars({ '--tile-a': accent })}
        aria-hidden="true"
      >
        {isGame ? <Gamepad2 size={19} /> : <Headphones size={19} />}
      </span>
      <span className="md-roomrow__body">
        <span className="md-roomrow__name">{room.name}</span>
        <span className="md-roomrow__meta" data-live={live}>
          {meta}
        </span>
      </span>
      {live ? <span className="md-roomrow__live" aria-label="Live" /> : null}
      {active && !live ? <span className="md-roomrow__dot" aria-hidden="true" /> : null}
    </button>
  );
}
