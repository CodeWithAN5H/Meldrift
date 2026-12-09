import { Lock, MicOff, MonitorOff, ShieldAlert, ShieldOff, VideoOff, X } from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { useNetwork } from '@/state/network';
import { useSessionLock } from '@/state/sessionLock';
import { useStreamRoom } from '@/state/streamRoom';
import { useVoiceRoom } from '@/state/voiceRoom';

/**
 * Status only. It never starts capture, restarts a stream or re-requests
 * control; every recovery action below is an explicit button and is hidden
 * while monitoring is unavailable or still starting.
 */
export function SessionLockBanner() {
  const locked = useSessionLock((state) => state.locked);
  const monitoring = useSessionLock((state) => state.monitoring);
  const recovery = useSessionLock((state) => state.recovery);
  const dismissRecovery = useSessionLock((state) => state.dismissRecovery);
  const micSuspended = useVoiceRoom((state) => state.micSuspended);
  const voiceRoomId = useVoiceRoom((state) => state.roomId);
  const resumeMicrophone = useVoiceRoom((state) => state.resumeMicrophone);
  const pausedShare = useStreamRoom((state) => state.pausedShare);
  const streamRoomId = useStreamRoom((state) => state.roomId);
  const resumePausedShare = useStreamRoom((state) => state.resumePausedShare);
  const controlSuspended = useControlRoom((state) => state.lockSuspended);
  const online = useNetwork((state) => state.status === 'online');

  const unavailable = monitoring === 'unavailable';
  const starting = monitoring === 'starting';
  if (!locked && !recovery && !unavailable && !starting) return null;

  const canRecover = !locked && !unavailable && !starting;
  const showVoice = micSuspended && Boolean(voiceRoomId);
  const showShare = Boolean(pausedShare && pausedShare.roomId === streamRoomId);
  const title = unavailable
    ? 'Windows lock monitoring unavailable'
    : locked
      ? 'Windows is locked'
      : starting
        ? 'Checking Windows lock monitoring'
        : 'Session paused';
  const text = unavailable
    ? 'Meldrift cannot detect Windows lock events, so microphone, camera, sharing and remote control are stopped. Membership stays connected.'
    : locked
      ? 'Microphone, camera, sharing and remote control are stopped. Membership stays connected.'
      : starting
        ? 'Meldrift is establishing the Windows lock watcher. Microphone, camera, sharing and remote control stay disabled until it is ready.'
        : 'Nothing resumed automatically. Microphone and camera stay off; sharing and remote control need a fresh start.';

  return (
    <section
      className="md-lockbanner"
      data-locked={locked || unavailable ? 'true' : 'false'}
      data-monitoring={monitoring}
      role="status"
      aria-live="polite"
      aria-label={title}
    >
      <span className="md-lockbanner__icon" aria-hidden="true">
        {locked ? (
          <Lock size={16} />
        ) : unavailable || starting ? (
          <ShieldAlert size={16} />
        ) : (
          <ShieldOff size={16} />
        )}
      </span>
      <div className="md-lockbanner__copy">
        <p className="md-lockbanner__title">{title}</p>
        <p className="md-lockbanner__text">{text}</p>
        <div className="md-lockbanner__states">
          {unavailable ? (
            <span className="md-lockbanner__chip">
              <ShieldAlert size={11} /> Monitoring unavailable
            </span>
          ) : null}
          {starting ? (
            <span className="md-lockbanner__chip">
              <ShieldAlert size={11} /> Monitoring starting
            </span>
          ) : null}
          {showVoice ? (
            <span className="md-lockbanner__chip">
              <MicOff size={11} /> Microphone paused
            </span>
          ) : null}
          <span className="md-lockbanner__chip">
            <VideoOff size={11} /> Camera off
          </span>
          {pausedShare ? (
            <span className="md-lockbanner__chip">
              <MonitorOff size={11} /> Share paused
            </span>
          ) : null}
          {controlSuspended ? (
            <span className="md-lockbanner__chip">
              <ShieldOff size={11} /> Control revoked
            </span>
          ) : null}
        </div>
      </div>
      <div className="md-lockbanner__actions">
        {canRecover && showVoice ? (
          <Button
            size="sm"
            variant="primary"
            icon={<MicOff size={12} />}
            onClick={() => void resumeMicrophone()}
          >
            Re-enable microphone
          </Button>
        ) : null}
        {canRecover && showShare ? (
          <Button
            size="sm"
            disabled={!online}
            icon={<MonitorOff size={12} />}
            title={online ? 'Share the same source again' : 'Reconnect to your server first'}
            onClick={() => void resumePausedShare()}
          >
            Resume sharing
          </Button>
        ) : null}
        {canRecover ? (
          <Button size="sm" variant="ghost" icon={<X size={12} />} onClick={dismissRecovery}>
            Dismiss
          </Button>
        ) : null}
      </div>
    </section>
  );
}
