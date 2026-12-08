import { create } from 'zustand';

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

export interface SessionLockPayload {
  locked: boolean;
  reason: string | null;
  supported?: boolean;
}

export interface SessionLockState {
  locked: boolean;
  supported: boolean;
  reason: string | null;
  since: number | null;
  recovery: boolean;
  /** Applies a native snapshot and returns what the bridge must do exactly once. */
  apply: (payload: SessionLockPayload, now?: number) => SessionLockEffect[];
  dismissRecovery: () => void;
}

export const useSessionLock = create<SessionLockState>((set, get) => ({
  locked: false,
  supported: false,
  reason: null,
  since: null,
  recovery: false,

  apply: (payload, now = Date.now()) => {
    const current = get();
    if (current.locked === payload.locked) {
      // A delayed or repeated notification is not a new safety transition.
      if (current.supported !== Boolean(payload.supported)) {
        set({ supported: Boolean(payload.supported) });
      }
      return [];
    }

    if (payload.locked) {
      set({
        locked: true,
        supported: Boolean(payload.supported ?? current.supported),
        reason: payload.reason ?? 'Windows locked.',
        since: now,
        recovery: false,
      });
      return ['suspend-camera', 'suspend-stream', 'suspend-microphone', 'revoke-control'];
    }

    set({
      locked: false,
      supported: Boolean(payload.supported ?? current.supported),
      reason: payload.reason ?? current.reason,
      recovery: true,
    });
    return ['show-recovery'];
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
  if (effects.includes('suspend-microphone')) await run(() => deps.suspendMicrophone(reason));
  if (effects.includes('suspend-camera')) await run(() => deps.suspendCamera(reason));
  if (effects.includes('suspend-stream')) await run(() => deps.suspendStream(reason));
  if (effects.includes('revoke-control')) await run(() => deps.revokeControl(reason));
}
