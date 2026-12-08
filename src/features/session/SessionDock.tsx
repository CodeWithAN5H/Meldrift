import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Radio,
  Video,
  VideoOff,
  VolumeX,
} from 'lucide-react';
import { sessionDestination, sessionOwnsView } from '@/lib/session/route';
import { useControlRoom } from '@/state/controlRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useUi, type View } from '@/state/ui';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useWorkspace } from '@/state/workspace';
import './session.css';

/**
 * The only floating session controls. It mounts when a voice or stream session
 * is active and the user has navigated away from the surface that owns it. The
 * hide action collapses this bar; it never leaves voice or stops a stream.
 */
export function SessionDock({ view }: { view: View }) {
  const navigate = useUi((state) => state.navigate);
  const rooms = useWorkspace((state) => state.rooms);
  const groups = useWorkspace((state) => state.groups);
  const servers = useWorkspace((state) => state.servers);

  const voiceId = useVoiceRoom((state) => state.roomId);
  const voiceName = useVoiceRoom((state) => state.roomName);
  const voiceStatus = useVoiceRoom((state) => state.status);
  const muted = useVoiceRoom((state) => state.muted);
  const micSuspended = useVoiceRoom((state) => state.micSuspended);
  const resumeMicrophone = useVoiceRoom((state) => state.resumeMicrophone);
  const deafened = useVoiceRoom((state) => state.deafened);
  const cameraEnabled = useVoiceRoom((state) => state.cameraEnabled);
  const cameraStarting = useVoiceRoom((state) => state.cameraStarting);
  const peers = useVoiceRoom((state) => Object.keys(state.participants).length);
  const toggleMuted = useVoiceRoom((state) => state.toggleMuted);
  const toggleDeafened = useVoiceRoom((state) => state.toggleDeafened);
  const toggleCamera = useVoiceRoom((state) => state.toggleCamera);
  const leaveVoice = useVoiceRoom((state) => state.leave);

  const streamId = useStreamRoom((state) => state.roomId);
  const streamSession = useStreamRoom((state) => state.session);
  const hosting = useStreamRoom((state) => state.hosting);
  const watching = useStreamRoom((state) => state.watching);
  const controlId = useControlRoom((state) => state.roomId);
  const controlSession = useControlRoom((state) => state.session);

  const [collapsed, setCollapsed] = useState(false);
  // A room id can outlive its session while the user browses. Only show the
  // dock for a live voice/stream/control session, never for stale scope ids.
  const scopeId = voiceId ?? (streamSession ? streamId : null) ?? (controlSession ? controlId : null);
  const ownsView =
    sessionOwnsView(view, voiceId) ||
    sessionOwnsView(view, streamSession ? streamId : null) ||
    sessionOwnsView(view, controlSession ? controlId : null);
  const destination = sessionDestination(scopeId, rooms, groups, servers);

  useEffect(() => {
    setCollapsed(false);
  }, [scopeId, ownsView]);

  // Reserve the bottom strip the floating dock occupies so it never covers a
  // chat composer or the send button.
  useEffect(() => {
    const visible = Boolean(scopeId) && !ownsView;
    document.body.toggleAttribute('data-sessiondock', visible);
    return () => document.body.removeAttribute('data-sessiondock');
  }, [scopeId, ownsView]);

  if (!scopeId || ownsView) return null;

  const inVoice = Boolean(voiceId);
  const live = Boolean(streamSession) && Boolean(streamId);
  const name = voiceName ?? destination?.name ?? 'Active session';
  const count = inVoice ? peers + 1 : 0;
  const state =
    voiceStatus === 'reconnecting'
      ? 'Reconnecting voice'
      : micSuspended
        ? 'Microphone paused'
        : inVoice
          ? `${count} in voice`
          : live
            ? 'Stream live'
            : 'Session active';

  if (collapsed) {
    return (
      <button
        type="button"
        className="md-sessionmini"
        aria-label={`Show controls for ${name}`}
        onClick={() => setCollapsed(false)}
      >
        <span className="md-sessionmini__dot" data-state={inVoice ? voiceStatus : 'live'} />
        <span className="md-sessionmini__name">{name}</span>
        <span className="md-sessionmini__meta">{state}</span>
        <ChevronUp size={14} />
      </button>
    );
  }

  return (
    <div className="md-sessiondock" role="toolbar" aria-label="Active session controls">
      <div className="md-sessiondock__identity">
        <span className="md-sessiondock__glyph" data-live={inVoice || live}>
          {live ? <Radio size={14} /> : <Headphones size={14} />}
        </span>
        <span className="md-sessiondock__copy">
          <span className="md-sessiondock__name">{name}</span>
          <span className="md-sessiondock__meta" role="status">
            {voiceStatus === 'reconnecting' ? (
              <>
                <Loader2 size={10} className="md-spin" /> {state}
              </>
            ) : live ? (
              <>
                <span className="md-sessiondock__live" /> {hosting ? 'Sharing' : watching ? 'Watching' : 'Live'}
                {inVoice ? ` · ${state}` : ''}
              </>
            ) : (
              <>
                <span className="md-sessiondock__dot" data-state={voiceStatus} /> {state}
              </>
            )}
          </span>
        </span>
      </div>

      {inVoice ? (
        <>
          <span className="md-sessiondock__divider" aria-hidden="true" />
          <button
            type="button"
            className="md-sessiondock__round"
            data-muted={muted || micSuspended}
            aria-label={
              micSuspended ? 'Re-enable microphone' : muted ? 'Unmute microphone' : 'Mute microphone'
            }
            aria-pressed={muted || micSuspended}
            title={
              micSuspended
                ? 'Microphone paused after Windows lock. Click to re-enable.'
                : muted
                  ? 'Unmute microphone'
                  : 'Mute microphone'
            }
            onClick={micSuspended ? () => void resumeMicrophone() : toggleMuted}
          >
            {muted || micSuspended ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button
            type="button"
            className="md-sessiondock__round"
            data-active={deafened}
            aria-label={deafened ? 'Undeafen' : 'Deafen'}
            aria-pressed={deafened}
            onClick={toggleDeafened}
          >
            {deafened ? <VolumeX size={15} /> : <Headphones size={15} />}
          </button>
          <button
            type="button"
            className="md-sessiondock__round"
            data-active={cameraEnabled}
            aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
            aria-pressed={cameraEnabled}
            aria-busy={cameraStarting}
            disabled={cameraStarting}
            title={cameraEnabled ? 'Turn camera off' : 'Turn camera on (off by default)'}
            onClick={() => void toggleCamera()}
          >
            {cameraEnabled ? <Video size={15} /> : <VideoOff size={15} />}
          </button>
        </>
      ) : (
        <span className="md-sessiondock__viewing">
          <MonitorUp size={12} /> Stream stays connected while you browse
        </span>
      )}

      {destination ? (
        <button
          type="button"
          className="md-sessiondock__return"
          onClick={() => navigate(destination.view)}
          title={`Return to ${destination.name}`}
        >
          Return
          <ArrowUpRight size={13} />
        </button>
      ) : null}

      {inVoice ? (
        <button
          type="button"
          className="md-sessiondock__leave"
          aria-label="Leave voice"
          title="Leave voice (the session bar alone never disconnects you)"
          onClick={() => leaveVoice()}
        >
          <PhoneOff size={14} />
        </button>
      ) : null}

      <button
        type="button"
        className="md-sessiondock__hide"
        aria-label="Hide session controls"
        title="Hide controls without leaving the session"
        onClick={() => setCollapsed(true)}
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}
