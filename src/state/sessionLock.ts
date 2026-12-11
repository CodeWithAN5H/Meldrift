import { create } from 'zustand';
import { isTauri } from '@/lib/ipc';

/* --------------------------------------------------------------------------
   Windows lock state shared by the safety bridge.

   The native WTS notification is the only source of truth. This store makes the
   transition idempotent: a duplicate lock event returns no effects, so capture
   is not torn down twice and a host grant cannot be revoked twice. Unlock only
   produces a recovery notice; it never produces a resume effect.
   -------------------------------------------------------------------------- */

export type SessionLockEffect =
  | 'suspend-microphone'
  | 'suspend-camera'
  | 'suspend-stream'
  | 'revoke-control'
  | 'show-recovery';

export type SessionMonitoring = 'starting' | 'active' | 'unavailable' | 'notApplicable';

export interface SessionLockPayload {
  locked: boolean;
  monitoring?: SessionMonitoring;
  reason: string | null;
  supported?: boolean;
}

export interface SessionLockState {
  locked: boolean;
  /** Safety gate for media starts and control. True while locked, starting, or
   *  while native lock monitoring is unavailable. */
  blocked: boolean;
  monitoring: SessionMonitoring;
  supported: boolean;
  reason: string | null;
  since: number | null;
  recovery: boolean;
  /** Applies a native snapshot and returns what the bridge must do exactly once. */
  apply: (payload: SessionLockPayload, now?: number) => SessionLockEffect[];
  dismissRecovery: () => void;
}

const ALL_TEARDOWNS: SessionLockEffect[] = [
  'suspend-camera',
  'suspend-stream',
  'suspend-microphone',
  'revoke-control',
];

// In the desktop app the native watcher starts in `Starting`; mirror that so
// media cannot start before the first native snapshot arrives. The browser
// preview has no watcher and no bridge, so it must not start blocked.
const NATIVE = isTauri();

export const useSessionLock = create<SessionLockState>((set, get) => ({
  locked: false,
  blocked: NATIVE,
  monitoring: NATIVE ? 'starting' : 'notApplicable',
  supported: false,
  reason: null,
  since: null,
  recovery: false,

  apply: (payload, now = Date.now()) => {
    const current = get();
    const monitoring = payload.monitoring ?? 'active';
    const supported = Boolean(payload.supported ?? current.supported);
    const lockChanged = current.locked !== payload.locked;
    const monitorChanged = current.monitoring !== monitoring;
    if (!lockChanged && !monitorChanged) {
      // A delayed or repeated notification is not a new safety transition.
      if (current.supported !== supported) set({ supported });
      return [];
    }

    if (monitoring === 'unavailable') {
      // Unknown real state is never reported as unlocked. The host is held
      // exactly like a lock until the watcher recovers and the desktop is read.
      set({
        locked: true,
        blocked: true,
        monitoring,
        supported,
        reason: payload.reason ?? 'Windows lock monitoring is unavailable.',
        since: now,
        recovery: false,
      });
      return ALL_TEARDOWNS;
    }

    if (monitoring === 'starting') {
      set({
        locked: payload.locked,
        blocked: true,
        monitoring,
        supported,
        reason: payload.reason ?? 'Checking Windows lock monitoring.',
        since: payload.locked ? now : current.since,
        recovery: false,
      });
      return lockChanged && payload.locked ? ALL_TEARDOWNS : [];
    }

    if (payload.locked) {
      set({
        locked: true,
        blocked: true,
        monitoring,
        supported,
        reason: payload.reason ?? 'Windows locked.',
        since: lockChanged ? now : current.since,
        recovery: false,
      });
      // Recovery from an unavailable watcher already tore everything down.
      return lockChanged ? ALL_TEARDOWNS : [];
    }

    const recovered = lockChanged || current.monitoring === 'unavailable';
    set({
      locked: false,
      blocked: false,
      monitoring,
      supported,
      reason: payload.reason ?? current.reason,
      recovery: recovered,
    });
    return recovered ? ['show-recovery'] : [];
  },

  dismissRecovery: () => set({ recovery: false }),
}));

export interface SessionLockDeps {
  suspendMicrophone: (reason: string) => void | Promise<void>;
  suspendCamera: (reason: string) => void | Promise<void>;
  suspendStream: (reason: string) => void | Promise<void>;
  revokeControl: (reason: string) => void | Promise<void>;
}

/**
 * Runs only the teardown side of a lock. There is deliberately no resume helper:
 * after unlock the user must re-enable the microphone/camera, start a new share,
 * and request control again through the existing explicit flows.
 */
export function lockGuardMessage(action: string): string {
  const { monitoring } = useSessionLock.getState();
  if (monitoring === 'unavailable') {
    return `Windows lock monitoring is unavailable. ${action} can start after it recovers.`;
  }
  if (monitoring === 'starting') {
    return `Windows lock monitoring is starting. ${action} can start after it is ready.`;
  }
  return `Windows is locked. ${action} can start after you unlock.`;
}

export async function applySessionLockEffects(
  effects: SessionLockEffect[],
  reason: string,
  deps: SessionLockDeps,
): Promise<void> {
  // Every teardown is attempted even if an earlier one fails: a device that is
  // already gone must not prevent the microphone, share or grant from stopping.
  const run = async (teardown: () => void | Promise<void>) => {
    try {
      await teardown();
    } catch {
      // The next safety path still runs; the native control layer has already
      // released held input independently of this webview.
    }
  };
  if (effects.includes('suspend-camera')) await run(() => deps.suspendCamera(reason));
  if (effects.includes('suspend-stream')) await run(() => deps.suspendStream(reason));
  if (effects.includes('suspend-microphone')) await run(() => deps.suspendMicrophone(reason));
  if (effects.includes('revoke-control')) await run(() => deps.revokeControl(reason));
}
