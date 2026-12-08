import { Lock, MicOff, MonitorOff, ShieldOff, VideoOff, X } from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { useNetwork } from '@/state/network';
import { useSessionLock } from '@/state/sessionLock';
import { useStreamRoom } from '@/state/streamRoom';
import { useVoiceRoom } from '@/state/voiceRoom';

/**
 * Status only. It never starts capture, restarts a stream or re-requests
 * control; every recovery action below is an explicit button.
 */
export function SessionLockBanner() {
  const locked = useSessionLock((state) => state.locked);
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

  if (!locked && !recovery) return null;

  const showVoice = micSuspended && Boolean(voiceRoomId);
  const showShare = Boolean(pausedShare && pausedShare.roomId === streamRoomId);

  return (
    <section
      className="md-lockbanner"
      data-locked={locked ? 'true' : 'false'}
      role="status"
      aria-live="polite"
      aria-label={locked ? 'Windows locked' : 'Session paused after Windows lock'}
    >
      <span className="md-lockbanner__icon" aria-hidden="true">
        {locked ? <Lock size={16} /> : <ShieldOff size={16} />}
      </span>
      <div className="md-lockbanner__copy">
        <p className="md-lockbanner__title">
          {locked ? 'Windows is locked' : 'Session paused while Windows was locked'}
        </p>
        <p className="md-lockbanner__text">
          {locked
            ? 'Microphone, camera, sharing and remote control are stopped. Membership stays connected.'
            : 'Nothing resumed automatically. Microphone and camera stay off; sharing and remote control need a fresh start.'}
        </p>
        <div className="md-lockbanner__states">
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
        {!locked && showVoice ? (
          <Button
            size="sm"
            variant="primary"
            icon={<MicOff size={12} />}
            onClick={() => void resumeMicrophone()}
          >
            Re-enable microphone
          </Button>
        ) : null}
        {!locked && showShare ? (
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
        {!locked ? (
          <Button size="sm" variant="ghost" icon={<X size={12} />} onClick={dismissRecovery}>
            Dismiss
          </Button>
        ) : null}
      </div>
    </section>
  );
}
