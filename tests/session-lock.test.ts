import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applySessionLockEffects,
  useSessionLock,
  type SessionLockDeps,
} from '@/state/sessionLock';

/* Native WTS notification tests. These are state-machine tests, not a claim
   that the workstation was physically locked. The Rust session module owns the
   native event source and has its own duplicate/startup tests. */

function reset() {
  useSessionLock.setState({
    locked: false,
    blocked: false,
    monitoring: 'active',
    supported: true,
    reason: null,
    since: null,
    recovery: false,
  });
}

function deps(): SessionLockDeps {
  return {
    suspendMicrophone: vi.fn(),
    suspendCamera: vi.fn(),
    suspendStream: vi.fn(),
    revokeControl: vi.fn(),
  };
}

beforeEach(reset);

describe('Windows lock transitions', () => {
  it('suspends every media and control path exactly once on lock', async () => {
    const state = useSessionLock.getState();
    const effects = state.apply({ locked: true, reason: 'Windows locked.', supported: true });

    expect(effects).toEqual([
      'suspend-camera',
      'suspend-stream',
      'suspend-microphone',
      'revoke-control',
    ]);
    expect(useSessionLock.getState().locked).toBe(true);

    const calls = deps();
    await applySessionLockEffects(effects, 'Windows locked.', calls);
    expect(calls.suspendMicrophone).toHaveBeenCalledTimes(1);
    expect(calls.suspendCamera).toHaveBeenCalledTimes(1);
    expect(calls.suspendStream).toHaveBeenCalledTimes(1);
    expect(calls.revokeControl).toHaveBeenCalledTimes(1);
    expect(calls.suspendMicrophone).toHaveBeenCalledWith('Windows locked.');
  });

  it('ignores duplicate lock notifications without tearing anything down twice', async () => {
    const first = useSessionLock
      .getState()
      .apply({ locked: true, reason: 'Windows locked.', supported: true });
    const second = useSessionLock
      .getState()
      .apply({ locked: true, reason: 'Windows locked again.', supported: true });

    expect(first).toHaveLength(4);
    expect(second).toEqual([]);
    expect(useSessionLock.getState().reason).toBe('Windows locked.');
  });

  it('unlocks into a recovery notice and never emits a resume effect', () => {
    useSessionLock
      .getState()
      .apply({ locked: true, reason: 'Windows locked.', supported: true });
    const effects = useSessionLock
      .getState()
      .apply({ locked: false, reason: 'Windows unlocked.', supported: true });

    expect(effects).toEqual(['show-recovery']);
    expect(useSessionLock.getState()).toMatchObject({
      locked: false,
      recovery: true,
    });
    expect(effects.some((effect) => effect.includes('resume'))).toBe(false);
  });

  it('starts safely when the app launches while Windows is already locked', () => {
    const effects = useSessionLock.getState().apply({
      locked: true,
      reason: 'Windows was already locked.',
      supported: true,
    });
    expect(effects).toContain('suspend-microphone');
    expect(useSessionLock.getState().locked).toBe(true);
  });

  it('continues every safety teardown when one path throws', async () => {
    const calls = deps();
    calls.suspendCamera = vi.fn(() => {
      throw new Error('camera already gone');
    });

    await applySessionLockEffects(
      ['suspend-camera', 'suspend-stream', 'suspend-microphone', 'revoke-control'],
      'Windows locked.',
      calls,
    );

    expect(calls.suspendCamera).toHaveBeenCalledTimes(1);
    expect(calls.suspendStream).toHaveBeenCalledTimes(1);
    expect(calls.suspendMicrophone).toHaveBeenCalledTimes(1);
    expect(calls.revokeControl).toHaveBeenCalledTimes(1);
  });

  it('does not call any media or control path on unlock recovery', async () => {
    const calls = deps();
    await applySessionLockEffects(['show-recovery'], 'Windows unlocked.', calls);
    expect(calls.suspendMicrophone).not.toHaveBeenCalled();
    expect(calls.suspendCamera).not.toHaveBeenCalled();
    expect(calls.suspendStream).not.toHaveBeenCalled();
    expect(calls.revokeControl).not.toHaveBeenCalled();
  });

  it('keeps the recovery notice until the user dismisses it', () => {
    useSessionLock.getState().apply({ locked: true, reason: 'locked', supported: true });
    useSessionLock.getState().apply({ locked: false, reason: 'unlocked', supported: true });
    expect(useSessionLock.getState().recovery).toBe(true);
    useSessionLock.getState().dismissRecovery();
    expect(useSessionLock.getState().recovery).toBe(false);
  });

  it('treats monitoring unavailable as a fail-closed state, not an unlock', () => {
    const effects = useSessionLock.getState().apply({
      // Unknown must never be accepted as an unlocked payload.
      locked: false,
      monitoring: 'unavailable',
      reason: 'WTS registration failed.',
      supported: false,
    });

    expect(effects).toEqual([
      'suspend-camera',
      'suspend-stream',
      'suspend-microphone',
      'revoke-control',
    ]);
    expect(useSessionLock.getState()).toMatchObject({
      locked: true,
      blocked: true,
      monitoring: 'unavailable',
      supported: false,
      recovery: false,
    });
  });

  it('tears down again when monitoring becomes unhealthy after being active', async () => {
    useSessionLock.getState().apply({ locked: false, monitoring: 'active', reason: null });
    const effects = useSessionLock.getState().apply({
      locked: true,
      monitoring: 'unavailable',
      reason: 'The lock watcher stopped.',
      supported: false,
    });
    const calls = deps();
    await applySessionLockEffects(effects, 'The lock watcher stopped.', calls);

    expect(calls.suspendMicrophone).toHaveBeenCalledTimes(1);
    expect(calls.suspendCamera).toHaveBeenCalledTimes(1);
    expect(calls.suspendStream).toHaveBeenCalledTimes(1);
    expect(calls.revokeControl).toHaveBeenCalledTimes(1);
  });

  it('recovers monitoring without restoring media or control', () => {
    useSessionLock.getState().apply({
      locked: true,
      monitoring: 'unavailable',
      reason: 'WTS registration failed.',
      supported: false,
    });
    const effects = useSessionLock.getState().apply({
      locked: false,
      monitoring: 'active',
      reason: 'Windows lock monitoring recovered.',
      supported: true,
    });

    expect(effects).toEqual(['show-recovery']);
    expect(useSessionLock.getState()).toMatchObject({
      locked: false,
      blocked: false,
      monitoring: 'active',
      recovery: true,
    });
  });

  it('keeps media blocked while monitoring is still starting', () => {
    const effects = useSessionLock.getState().apply({
      locked: false,
      monitoring: 'starting',
      reason: 'Checking lock monitoring.',
    });

    expect(effects).toEqual([]);
    expect(useSessionLock.getState()).toMatchObject({
      blocked: true,
      monitoring: 'starting',
      recovery: false,
    });
  });
});
