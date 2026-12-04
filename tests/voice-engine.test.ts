import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceEngine } from '@/lib/voice';

/* The microphone engine is the one place in the voice path that owns real
   capture resources. These tests use fake Web Audio objects to prove that a
   leave/rejoin while `getUserMedia` is still opening cannot install — or leak —
   the abandoned capture. That leak was real: the older stream was overwritten
   and never stopped, so the microphone stayed live after leaving voice. */

class FakeTrack {
  kind = 'audio';
  label = 'Fake microphone';
  enabled = true;
  stopped = false;
  addEventListener(): void {}
  stop(): void {
    this.stopped = true;
  }
}

interface FakeStream extends MediaStream {
  tracks: FakeTrack[];
}

function fakeStream(): FakeStream {
  const track = new FakeTrack();
  return {
    tracks: [track],
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as FakeStream;
}

class FakeAudioContext {
  state = 'running';
  createMediaStreamSource() {
    return { connect: () => undefined, disconnect: () => undefined };
  }
  createGain() {
    return {
      gain: { value: 1 },
      connect: () => undefined,
      disconnect: () => undefined,
    };
  }
  createAnalyser() {
    return {
      fftSize: 1024,
      smoothingTimeConstant: 0,
      connect: () => undefined,
      disconnect: () => undefined,
      getByteTimeDomainData: (buffer: Uint8Array) => buffer.fill(128),
    };
  }
  createMediaStreamDestination() {
    return {
      stream: fakeStream(),
      connect: () => undefined,
      disconnect: () => undefined,
    };
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

const options = {
  deviceId: 'default',
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  gain: 100,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function installFakes() {
  const pending: Array<(stream: MediaStream) => void> = [];
  const getUserMedia = vi.fn(
    () =>
      new Promise<MediaStream>((resolve) => {
        pending.push(resolve);
      }),
  );
  vi.stubGlobal('window', { AudioContext: FakeAudioContext });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  return { pending, getUserMedia };
}

describe('microphone capture lifecycle', () => {
  it('stops a capture that resolves after a newer start replaced it', async () => {
    const { pending } = installFakes();
    const engine = new VoiceEngine();

    const first = engine.start(options);
    // Let the first attempt reach getUserMedia, then supersede it mid-flight.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = engine.start(options);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending).toHaveLength(2);

    const staleStream = fakeStream();
    pending[0](staleStream);
    await first;
    // The abandoned capture must be shut down, not left running.
    expect(staleStream.tracks[0].stopped).toBe(true);

    const liveStream = fakeStream();
    pending[1](liveStream);
    await second;
    expect(engine.mediaStream).toBe(liveStream);
    expect(liveStream.tracks[0].stopped).toBe(false);

    await engine.stop();
    expect(liveStream.tracks[0].stopped).toBe(true);
  });

  it('does not install a capture that resolves after stop()', async () => {
    const { pending } = installFakes();
    const engine = new VoiceEngine();

    const starting = engine.start(options);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stopping = engine.stop();
    const lateStream = fakeStream();
    pending[0](lateStream);

    await starting;
    await stopping;

    expect(lateStream.tracks[0].stopped).toBe(true);
    expect(engine.mediaStream).toBeNull();
  });
});
