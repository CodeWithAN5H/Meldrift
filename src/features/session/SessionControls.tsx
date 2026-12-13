import {
  Gamepad2,
  Hand,
  Headphones,
  Loader2,
  LogOut,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  ScreenShare,
  ScreenShareOff,
  ShieldCheck,
  Video,
  VideoOff,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { useNetwork } from '@/state/network';
import { useStreamRoom } from '@/state/streamRoom';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useUi } from '@/state/ui';
import { useWorkspace } from '@/state/workspace';
import type { SessionScope } from '@/lib/session/route';

/**
 * The one set of live voice controls on an active session surface. The compact
 * dock uses its own smaller bar, but both read this same store. Keeping the
 * full controls here means Room, Group Voice and Server Voice cannot drift into
 * separate microphone/deafen/leave implementations.
 */
export function SessionControlBar({
  scopeId,
  scopeName,
  kind,
  online,
  mayShare = true,
}: {
  scopeId: string;
  scopeName: string;
  kind: SessionScope;
  online: boolean;
  /** False for a room where this person is not the host. */
  mayShare?: boolean;
}) {
  const profile = useWorkspace((state) => state.profile);
  const openModal = useUi((state) => state.openModal);
  const accountId = useNetwork((state) => state.user?.id);
  // Local rooms have no server account, but the local profile is still the
  // identity that started the stream. Without this fallback the host sees
  // "Request control" on their own share.
  const selfId = accountId ?? profile?.id;
  const inVoice = useVoiceRoom((state) => state.roomId === scopeId);
  const status = useVoiceRoom((state) => (state.roomId === scopeId ? state.status : 'idle'));
  const joining = useVoiceRoom((state) => state.joining && state.roomId === scopeId);
  const muted = useVoiceRoom((state) => (state.roomId === scopeId ? state.muted : false));
  const micSuspended = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.micSuspended : false,
  );
  const resumeMicrophone = useVoiceRoom((state) => state.resumeMicrophone);
  const deafened = useVoiceRoom((state) => (state.roomId === scopeId ? state.deafened : false));
  const error = useVoiceRoom((state) => (state.roomId === scopeId ? state.error : null));
  const cameraEnabled = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.cameraEnabled : false,
  );
  const cameraStarting = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.cameraStarting : false,
  );
  const cameraError = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.cameraError : null,
  );
  const join = useVoiceRoom((state) => state.join);
  const leave = useVoiceRoom((state) => state.leave);
  const toggleMuted = useVoiceRoom((state) => state.toggleMuted);
  const toggleDeafened = useVoiceRoom((state) => state.toggleDeafened);
  const toggleCamera = useVoiceRoom((state) => state.toggleCamera);

  const streamSession = useStreamRoom((state) => state.session);
  const streamRoomId = useStreamRoom((state) => state.roomId);
  const sharingHere = useStreamRoom((state) => state.hosting && state.roomId === scopeId);
  const shareStarting = useStreamRoom(
    (state) => state.hostPhase === 'starting' && state.roomId === scopeId,
  );
  const stopHosting = useStreamRoom((state) => state.stopHosting);
  const controlSession = useControlRoom((state) => state.session);
  const controlLocal = useControlRoom((state) => state.local);
  const requestControl = useControlRoom((state) => state.request);
  const cancelControl = useControlRoom((state) => state.cancel);
  const releaseControl = useControlRoom((state) => state.release);
  const startControlling = useControlRoom((state) => state.startControlling);

  const streamBelongsHere = streamRoomId === scopeId;
  const live = Boolean(streamSession) && streamBelongsHere;
  const hostId = live ? streamSession?.host.userId : undefined;
  const isStreamHost = Boolean(hostId && selfId && hostId === selfId);
  const queued = Boolean(controlSession?.queue.some((person) => person.userId === selfId));
  const controlEnabled = Boolean(live && controlSession?.enabled);
  const controlAction =
    controlLocal === 'active' || controlLocal === 'connecting'
      ? 'release'
      : controlLocal === 'granted'
        ? 'start'
        : controlLocal === 'requesting' || queued
          ? 'cancel'
          : 'request';
  const controlLabel =
    controlAction === 'release'
      ? 'Release control'
      : controlAction === 'start'
        ? 'Start controlling'
        : controlAction === 'cancel'
          ? 'Cancel request'
          : 'Request control';

  const runControlAction = () => {
    if (controlAction === 'release') releaseControl();
    else if (controlAction === 'cancel') cancelControl();
    else if (controlAction === 'start') void startControlling();
    else requestControl();
  };

  if (!inVoice) {
    return (
      <div className="md-sessionctl" role="toolbar" aria-label={`${scopeName} session controls`}>
        <Button
          size="sm"
          variant="primary"
          icon={joining ? <Loader2 size={13} className="md-spin" /> : <Headphones size={13} />}
          disabled={!online || joining}
          title={online ? `Join ${scopeName} voice` : 'Reconnect to your server to use voice'}
          onClick={() => void join(scopeId, scopeName)}
        >
          {joining ? 'Connecting…' : 'Join voice'}
        </Button>
        <span className="md-sessionctl__note">
          Voice, camera and screen sharing share one session · camera is opt-in
        </span>
      </div>
    );
  }

  return (
    <div className="md-sessionctl" role="toolbar" aria-label={`${scopeName} session controls`}>
      <button
        type="button"
        className="md-sessionctl__round"
        data-muted={muted || micSuspended}
        aria-label={
          micSuspended ? 'Re-enable microphone' : muted ? 'Unmute microphone' : 'Mute microphone'
        }
        aria-pressed={muted || micSuspended}
        title={
          micSuspended
            ? 'Microphone paused after Windows lock. Click to re-enable.'
            : muted
              ? 'Unmute microphone (Ctrl+Shift+M)'
              : 'Mute microphone (Ctrl+Shift+M)'
        }
        onClick={micSuspended ? () => void resumeMicrophone() : toggleMuted}
      >
        {muted || micSuspended ? <MicOff size={15} /> : <Mic size={15} />}
      </button>
      <button
        type="button"
        className="md-sessionctl__round"
        data-active={deafened}
        aria-label={deafened ? 'Undeafen' : 'Deafen'}
        aria-pressed={deafened}
        title={deafened ? 'Undeafen (Ctrl+D)' : 'Deafen (Ctrl+D)'}
        onClick={toggleDeafened}
      >
        {deafened ? <VolumeX size={15} /> : <Headphones size={15} />}
      </button>
      <button
        type="button"
        className="md-sessionctl__round"
        data-active={cameraEnabled}
        aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
        aria-pressed={cameraEnabled}
        aria-busy={cameraStarting}
        disabled={cameraStarting}
        title={
          cameraStarting
            ? 'Starting camera…'
            : cameraEnabled
              ? 'Turn camera off'
              : 'Turn camera on (off by default)'
        }
        onClick={() => void toggleCamera()}
      >
        {cameraStarting ? (
          <Loader2 size={15} className="md-spin" />
        ) : cameraEnabled ? (
          <Video size={15} />
        ) : (
          <VideoOff size={15} />
        )}
      </button>

      <button
        type="button"
        className="md-sessionctl__round"
        data-live={sharingHere}
        aria-label={sharingHere ? 'Stop sharing your screen' : 'Share your screen'}
        aria-pressed={sharingHere}
        aria-busy={shareStarting}
        disabled={!online || shareStarting || (!sharingHere && (Boolean(streamSession) || !mayShare))}
        title={
          sharingHere
            ? 'Stop sharing your screen'
            : shareStarting
              ? 'Opening the Windows picker…'
              : !mayShare
                ? 'Join voice before sharing your screen'
                : streamSession
                  ? 'Someone is already sharing in this room'
                  : online
                    ? 'Share a window or your entire screen'
                    : 'Reconnect to your server to share'
        }
        onClick={() => {
          if (sharingHere) stopHosting();
          else openModal('stream', { roomId: scopeId, mode: 'window' });
        }}
      >
        {shareStarting ? (
          <Loader2 size={15} className="md-spin" />
        ) : sharingHere ? (
          <ScreenShareOff size={15} />
        ) : (
          <ScreenShare size={15} />
        )}
      </button>

      <span className="md-sessionctl__divider" aria-hidden="true" />

      {live ? (
        isStreamHost ? (
          <span className="md-sessionctl__mode">
            <ShieldCheck size={12} />
            Remote control {controlEnabled ? 'on' : 'off'}
          </span>
        ) : (
          <Button
            size="sm"
            variant={controlAction === 'release' ? 'danger' : 'primary'}
            icon={
              controlAction === 'release' ? (
                <Gamepad2 size={13} />
              ) : controlAction === 'start' ? (
                <Play size={13} />
              ) : (
                <Hand size={13} />
              )
            }
            disabled={!controlEnabled}
            title={
              controlEnabled
                ? controlLabel
                : 'The host has not enabled remote control for this stream'
            }
            onClick={runControlAction}
          >
            {controlLabel}
          </Button>
        )
      ) : null}

      <Button
        size="sm"
        variant="danger"
        icon={<PhoneOff size={13} />}
        title={
          kind === 'group'
            ? 'Leave Group Voice without leaving the group'
            : 'Disconnect from voice but stay in this conversation'
        }
        onClick={() => leave()}
      >
        {kind === 'group' ? 'Leave Group Voice' : 'Leave voice'}
      </Button>

      <span
        className="md-sessionctl__note"
        data-state={status}
        title={cameraError ?? undefined}
      >
        {cameraError ? (
          <>
            <VideoOff size={11} /> {cameraError}
          </>
        ) : micSuspended ? (
          <>
            <MicOff size={11} /> Microphone paused after Windows lock
          </>
        ) : error ? (
          error
        ) : status === 'joining' ? (
          <>
            <Loader2 size={11} className="md-spin" /> Connecting voice…
          </>
        ) : status === 'reconnecting' ? (
          <>
            <Loader2 size={11} className="md-spin" /> Reconnecting voice…
          </>
        ) : status === 'error' ? (
          <>
            <LogOut size={11} /> Voice disconnected
          </>
        ) : cameraEnabled ? (
          <>
            <Video size={11} /> Camera on · audio encrypted peer-to-peer
          </>
        ) : (
          <>
            <ShieldCheck size={11} /> Encrypted peer-to-peer audio · camera off
          </>
        )}
      </span>
    </div>
  );
}
