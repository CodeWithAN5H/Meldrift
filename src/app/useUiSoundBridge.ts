import { useEffect, useRef } from 'react';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useControlRoom } from '@/state/controlRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useUi } from '@/state/ui';
import { playUiSound, unlockUiSounds } from '@/lib/audio/uiSounds';

/* One bridge for state-driven cues: it compares the previous real state with
   the next one, so a sound only plays when something actually changed. Clicks
   and navigation play their own cues where the user acts. */

export function useUiSoundBridge(): void {
  const voiceKey = useVoiceRoom((state) => state.roomId);
  const muted = useVoiceRoom((state) => state.muted);
  const deafened = useVoiceRoom((state) => state.deafened);
  const controllerId = useControlRoom((state) => state.session?.controller?.userId ?? null);
  const queueLength = useControlRoom((state) => state.session?.queue.length ?? 0);
  const hosting = useStreamRoom((state) => state.hosting);
  const watching = useStreamRoom((state) => state.watching);
  const lastToast = useUi((state) => state.toasts[state.toasts.length - 1] ?? null);
  const lastToastId = lastToast?.id ?? null;
  const lastToastTone = lastToast?.tone ?? null;

  const previous = useRef<{
    voice: string | null;
    muted: boolean;
    deafened: boolean;
    controller: string | null;
    queue: number;
    stream: boolean;
    toast: string | null;
  } | null>(null);

  useEffect(() => {
    const first = () => {
      unlockUiSounds();
      window.removeEventListener('pointerdown', first);
      window.removeEventListener('keydown', first);
    };
    window.addEventListener('pointerdown', first);
    window.addEventListener('keydown', first);
    return () => {
      window.removeEventListener('pointerdown', first);
      window.removeEventListener('keydown', first);
    };
  }, []);

  useEffect(() => {
    const next = {
      voice: voiceKey,
      muted,
      deafened,
      controller: controllerId,
      queue: queueLength,
      stream: hosting || watching,
      toast: lastToastId,
    };
    const prev = previous.current;
    previous.current = next;
    // The first observation only records the baseline.
    if (!prev) return;

    if (prev.voice !== next.voice) {
      if (next.voice) playUiSound('voiceJoin');
      else playUiSound('voiceLeave');
    }
    if (prev.muted !== next.muted) playUiSound(next.muted ? 'micMute' : 'micUnmute');
    if (prev.deafened !== next.deafened) playUiSound(next.deafened ? 'deafen' : 'undeafen');
    if (prev.stream !== next.stream) {
      playUiSound(next.stream ? 'streamStart' : 'streamStop');
    }
    if (prev.controller !== next.controller) {
      if (next.controller) playUiSound('controlGranted');
      else playUiSound('controlRevoked');
    } else if (next.queue > prev.queue) {
      playUiSound('controlRequest');
    }
    if (lastToastId && lastToastId !== prev.toast) {
      if (lastToastTone === 'error') playUiSound('toastError');
      else if (lastToastTone === 'success') playUiSound('toastSuccess');
    }
  }, [
    controllerId,
    deafened,
    hosting,
    lastToastId,
    lastToastTone,
    muted,
    queueLength,
    voiceKey,
    watching,
  ]);
}
