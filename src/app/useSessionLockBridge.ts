import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauri } from '@/lib/ipc';
import {
  applySessionLockEffects,
  useSessionLock,
  type SessionLockPayload,
} from '@/state/sessionLock';
import { useControlRoom } from '@/state/controlRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useVoiceRoom } from '@/state/voiceRoom';

/**
 * One bridge for the native Windows lock notification. It is deliberately not
 * a media lifecycle owner: it calls the existing voice/stream/control teardown
 * paths and never starts or resumes capture. The command read is a startup
 * reconciliation, so a lock that happened while the page was reloading cannot
 * be missed by a lost event.
 */
export function useSessionLockBridge() {
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    let applying = Promise.resolve();

    const applySnapshot = (payload: SessionLockPayload) => {
      const effects = useSessionLock.getState().apply(payload);
      if (effects.length === 0) return;
      const reason = payload.reason ?? 'Windows locked.';
      const deps = {
        suspendMicrophone: (message: string) =>
          useVoiceRoom.getState().suspendMicrophoneForLock(message),
        suspendCamera: (message: string) =>
          useVoiceRoom.getState().suspendCameraForLock(message),
        suspendStream: (message: string) => useStreamRoom.getState().suspendForLock(message),
        revokeControl: (message: string) => useControlRoom.getState().suspendForLock(message),
      };
      // Serialise transitions so a fast lock/unlock cannot run an old teardown
      // after a newer UI state. Effects never include a resume action.
      applying = applying
        .then(() => applySessionLockEffects(effects, reason, deps))
        .catch(() => undefined);
    };

    void (async () => {
      try {
        unlisten = await listen<SessionLockPayload>('system://lock-state', (event) => {
          if (!disposed) applySnapshot(event.payload);
        });
      } catch {
        // The startup command below still reconciles the current state.
      }
      try {
        const status = await invoke<SessionLockPayload>('session_lock_state');
        if (!disposed) applySnapshot(status);
      } catch {
        // A browser build never reaches this path; a native failure keeps the
        // interface usable and the Rust control layer already fails closed.
      }
    })();

    // WTS is event-driven, but a notification can be missed while the webview
    // is suspended. Reconcile once when the window is focused or visible again;
    // this is not a poll and an unchanged snapshot produces no effects.
    const reconcile = () => {
      void invoke<SessionLockPayload>('session_lock_state')
        .then((status) => {
          if (!disposed) applySnapshot(status);
        })
        .catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') reconcile();
    };
    window.addEventListener('focus', reconcile);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('focus', reconcile);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
