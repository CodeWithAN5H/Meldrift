import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraEngine, describeCameraError } from '@/lib/camera';

/* Camera capture is deliberately separate from the voice engine and only runs
   when the store's explicit camera action calls it. These fakes verify the
   lifecycle guarantees that matter for privacy: no capture on construction,
   late permission results are stopped, and an unplugged track turns the engine
   off. They do not prove a physical camera or WebRTC video works. */

class FakeTrack {
  kind = 'video';
  label = 'Fake camera';
  readyState: MediaStreamTrackState = 'live';
  stopped = false;
  listeners: Array<() => void> = [];

  addEventListener(type: string, listener: () => void): void {
    if (type === 'ended') this.listeners.push(listener);
  }

  stop(): void {
    this.stopped = true;
    this.readyState = 'ended';
  }

  end(): void {
    this.readyState = 'ended';
    this.listeners.forEach((listener) => listener());
  }
}

interface FakeStream extends MediaStream {
  tracks: FakeTrack[];
}

function fakeStream(track = new FakeTrack()): { stream: FakeStream; track: FakeTrack } {
  return {
    track,
    stream: {
      tracks: [track],
      getVideoTracks: () => [track],
      getTracks: () => [track],
    } as unknown as FakeStream,
  };
}

const constraints = {
  audio: false,
  video: {
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
    frameRate: { ideal: 30, max: 30 },
    facingMode: 'user',
  },
};

function installCamera() {
  const pending: Array<{
    resolve: (stream: MediaStream) => void;
    reject: (error: unknown) => void;
  }> = [];
  const getUserMedia = vi.fn(
    () =>
      new Promise<MediaStream>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  return { pending, getUserMedia };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('camera capture lifecycle', () => {
  it('does not open a camera until start is called, and asks for video only', async () => {
    const { pending, getUserMedia } = installCamera();
    const engine = new CameraEngine();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(engine.active).toBe(false);

    const starting = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getUserMedia).toHaveBeenCalledWith(constraints);

    const { stream } = fakeStream();
    pending[0].resolve(stream);
    await starting;
    expect(engine.mediaStream).toBe(stream);
    expect(engine.active).toBe(true);

    engine.stop();
    expect(stream.tracks[0].stopped).toBe(true);
    expect(engine.active).toBe(false);
  });

  it('stops a permission result that arrives after stop()', async () => {
    const { pending } = installCamera();
    const engine = new CameraEngine();
    const starting = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    engine.stop();
    const late = fakeStream();
    pending[0].resolve(late.stream);
    await starting;

    expect(late.track.stopped).toBe(true);
    expect(engine.mediaStream).toBeNull();
  });

  it('stops the abandoned capture when a newer camera start replaces it', async () => {
    const { pending } = installCamera();
    const engine = new CameraEngine();
    const first = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const stale = fakeStream();
    pending[0].resolve(stale.stream);
    await first;
    expect(stale.track.stopped).toBe(true);

    const live = fakeStream();
    pending[1].resolve(live.stream);
    await second;
    expect(engine.mediaStream).toBe(live.stream);
    engine.stop();
  });

  it('reports an unplugged camera once and leaves capture off', async () => {
    const { pending } = installCamera();
    const engine = new CameraEngine();
    const onTrackEnded = vi.fn();
    engine.onTrackEnded = onTrackEnded;
    const starting = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const { stream, track } = fakeStream();
    pending[0].resolve(stream);
    await starting;

    track.end();
    expect(onTrackEnded).toHaveBeenCalledTimes(1);
    expect(engine.mediaStream).toBeNull();
    expect(engine.active).toBe(false);
  });

  it('throws when a stream has no video track and cleans it up', async () => {
    const { pending } = installCamera();
    const engine = new CameraEngine();
    const starting = engine.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const track = new FakeTrack();
    const stream = {
      getVideoTracks: () => [],
      getTracks: () => [track],
    } as unknown as MediaStream;
    pending[0].resolve(stream);

    await expect(starting).rejects.toMatchObject({ name: 'NotFoundError' });
    expect(track.stopped).toBe(true);
    expect(engine.mediaStream).toBeNull();
  });

  it('describes permission and device failures without a fake fallback', () => {
    expect(describeCameraError(new DOMException('x', 'NotAllowedError'))).toContain('denied');
    expect(describeCameraError(new DOMException('x', 'NotFoundError'))).toContain('No camera');
    expect(describeCameraError(new DOMException('x', 'NotReadableError'))).toContain('busy');
    expect(describeCameraError(new Error('boom'))).toBe('boom');
  });
});
