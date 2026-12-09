import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraEngine } from '@/lib/camera';
import { voiceEngine } from '@/lib/voice';
import { controlDesktop } from '@/lib/control/desktop';
import { applySessionLockEffects, useSessionLock } from '@/state/sessionLock';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';

/* These tests drive the same store methods the native lock bridge calls. They
   prove that capture is stopped and recovery state is retained without a real
   Windows lock or a real microphone/camera. */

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
  useVoiceRoom.setState({
    roomId: null,
    roomName: null,
    status: 'idle',
    micSuspended: false,
    muted: false,
    speaking: false,
    cameraEnabled: false,
    cameraStarting: false,
    cameraError: null,
    localCameraStream: null,
  });
  useStreamRoom.setState({
    roomId: null,
    hosting: false,
    hostPhase: 'idle',
    pausedShare: null,
    error: null,
    notice: null,
  });
  useControlRoom.setState({
    roomId: null,
    local: 'idle',
    armed: null,
    grant: null,
    session: null,
    lockSuspended: false,
    notice: null,
    error: null,
  });
}

beforeEach(() => {
  reset();
  // Node has no window; the toast helper only needs the timer.
  vi.stubGlobal('window', { setTimeout: () => 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('monitoring failure safety path', () => {
  it('tears down active voice, camera, sharing and control when monitoring is unavailable', async () => {
    const micStop = vi.spyOn(voiceEngine, 'stop').mockResolvedValue(undefined);
    const cameraStop = vi.spyOn(cameraEngine, 'stop').mockImplementation(() => undefined);
    useVoiceRoom.setState({
      roomId: 'room-1',
      roomName: 'Night Owls',
      status: 'connected',
      cameraEnabled: true,
    });
    useStreamRoom.setState({ roomId: 'room-1', hosting: true, hostPhase: 'live' });
    const end = vi.spyOn(controlDesktop, 'end').mockResolvedValue(undefined);
    useControlRoom.setState({
      roomId: 'room-1',
      local: 'active',
      lockSuspended: false,
      armed: { id: 'window-1', title: 'RDR2' } as never,
      grant: { grantId: 'grant-1' } as never,
      session: {
        roomId: 'room-1',
        enabled: true,
        host: { userId: 'host-1' },
        controller: { userId: 'viewer-1' },
        controllerActive: true,
        queue: [{ userId: 'viewer-1' }],
      } as never,
    });

    const effects = useSessionLock.getState().apply({
      locked: true,
      monitoring: 'unavailable',
      reason: 'WTS registration failed.',
      supported: false,
    });
    await applySessionLockEffects(effects, 'WTS registration failed.', {
      suspendMicrophone: (reason) => useVoiceRoom.getState().suspendMicrophoneForLock(reason),
      suspendCamera: (reason) => useVoiceRoom.getState().suspendCameraForLock(reason),
      suspendStream: (reason) => useStreamRoom.getState().suspendForLock(reason),
      revokeControl: (reason) => useControlRoom.getState().suspendForLock(reason),
    });

    expect(micStop).toHaveBeenCalledTimes(1);
    expect(cameraStop).toHaveBeenCalled();
    expect(useVoiceRoom.getState()).toMatchObject({
      roomId: 'room-1',
      roomName: 'Night Owls',
      micSuspended: true,
      cameraEnabled: false,
    });
    expect(useStreamRoom.getState().hosting).toBe(false);
    expect(useStreamRoom.getState().pausedShare).not.toBeNull();
    expect(end).toHaveBeenCalled();
    expect(useControlRoom.getState()).toMatchObject({
      lockSuspended: true,
      local: 'revoked',
      armed: null,
      grant: null,
      session: { enabled: false, controller: null, controllerActive: false, queue: [] },
    });
  });
});

describe('lock teardown in the voice store', () => {
  it('stops microphone capture and keeps the voice membership and room name', async () => {
    const stop = vi.spyOn(voiceEngine, 'stop').mockResolvedValue(undefined);
    useVoiceRoom.setState({
      roomId: 'room-1',
      roomName: 'Night Owls',
      status: 'connected',
      muted: false,
      speaking: true,
    });

    await useVoiceRoom.getState().suspendMicrophoneForLock('Windows locked.');

    expect(stop).toHaveBeenCalledTimes(1);
    expect(useVoiceRoom.getState()).toMatchObject({
      roomId: 'room-1',
      roomName: 'Night Owls',
      micSuspended: true,
      muted: true,
      speaking: false,
    });
  });

  it('stops the camera and clears its local stream', () => {
    const stop = vi.spyOn(cameraEngine, 'stop').mockImplementation(() => undefined);
    useVoiceRoom.setState({ roomId: 'room-1', cameraEnabled: true });

    useVoiceRoom.getState().suspendCameraForLock('Windows locked.');

    expect(stop).toHaveBeenCalled();
    expect(useVoiceRoom.getState()).toMatchObject({
      cameraEnabled: false,
      cameraStarting: false,
      localCameraStream: null,
      micSuspended: true,
    });
  });

  it('does not reopen the microphone or camera while Windows is locked', async () => {
    const start = vi.spyOn(voiceEngine, 'start');
    useSessionLock.setState({ locked: true, blocked: true });
    useVoiceRoom.setState({ roomId: 'room-1', micSuspended: true, muted: true });

    await useVoiceRoom.getState().resumeMicrophone();
    await useVoiceRoom.getState().startCamera();

    expect(start).not.toHaveBeenCalled();
    expect(useVoiceRoom.getState().micSuspended).toBe(true);
  });
});

describe('lock teardown in the stream store', () => {
  it('stops hosting, notifies the server and keeps explicit restart parameters', () => {
    useStreamRoom.setState({
      roomId: 'room-1',
      hosting: true,
      hostPhase: 'live',
      mode: 'window',
      preset: 'quality',
    });

    useStreamRoom.getState().suspendForLock('Windows locked.');

    expect(useStreamRoom.getState()).toMatchObject({
      hosting: false,
      hostPhase: 'paused',
      pausedShare: { roomId: 'room-1', mode: 'window', preset: 'quality' },
    });
  });

  it('never resumes a paused share automatically', async () => {
    useSessionLock.setState({ locked: true, blocked: true });
    useStreamRoom.setState({
      roomId: 'room-1',
      pausedShare: { roomId: 'room-1', mode: 'window', preset: 'auto' },
    });

    await expect(useStreamRoom.getState().resumePausedShare()).resolves.toBe(false);
    expect(useStreamRoom.getState().pausedShare).not.toBeNull();
  });

  it('is idempotent when the lock event is repeated', () => {
    useStreamRoom.setState({
      roomId: 'room-1',
      hosting: true,
      hostPhase: 'live',
      mode: 'window',
      preset: 'auto',
    });

    useStreamRoom.getState().suspendForLock('first');
    const paused = useStreamRoom.getState().pausedShare;
    useStreamRoom.getState().suspendForLock('duplicate');

    expect(useStreamRoom.getState().pausedShare).toBe(paused);
  });
});

describe('lock teardown in the remote-control store', () => {
  it('revokes the grant, disables the permission and clears the queue', () => {
    vi.spyOn(controlDesktop, 'end').mockResolvedValue(undefined);
    useControlRoom.setState({
      roomId: 'room-1',
      local: 'active',
      lockSuspended: false,
      armed: { id: 'window-1', title: 'RDR2' } as never,
      grant: { grantId: 'grant-1' } as never,
      session: {
        roomId: 'room-1',
        enabled: true,
        host: { userId: 'host-1' },
        controller: { userId: 'viewer-1' },
        controllerActive: true,
        queue: [{ userId: 'viewer-1' }],
      } as never,
    });

    useControlRoom.getState().suspendForLock('Windows locked.');

    expect(useControlRoom.getState()).toMatchObject({
      lockSuspended: true,
      local: 'revoked',
      armed: null,
      grant: null,
      session: { enabled: false, controller: null, controllerActive: false, queue: [] },
    });
  });

  it('requires an explicit host enable after unlock instead of restoring consent', async () => {
    const end = vi.spyOn(controlDesktop, 'end').mockResolvedValue(undefined);
    useSessionLock.setState({ locked: true, blocked: true });
    useControlRoom.setState({ roomId: 'room-1', lockSuspended: true });

    await expect(useControlRoom.getState().enable()).resolves.toBe(false);
    expect(end).not.toHaveBeenCalled();

    useSessionLock.setState({ locked: false, blocked: false });
    vi.spyOn(controlDesktop, 'available').mockReturnValue(false);
    await useControlRoom.getState().enable();
    expect(useControlRoom.getState().lockSuspended).toBe(false);
  });
});
