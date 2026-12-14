import { describe, expect, it, vi } from 'vitest';
import type { StreamPreset, VoiceIceCandidate } from '@shared/protocol';
import {
  adaptEncoding,
  captureBounds,
  describeCaptureError,
  displayCaptureConstraints,
  formatBitrate,
  initialEncodeState,
  readReceiverReport,
  readSenderReport,
  nextPlayoutDelay,
  ownAudioExcluded,
  systemAudioSupport,
  systemAudioTrack,
  viewerAudioEnabled,
  type EncodeState,
} from '@/lib/stream/model';
import {
  StreamHostSession,
  StreamViewerSession,
  type OutgoingStreamSignal,
} from '@/lib/stream/session';

/* Streaming tests. Capture constraint selection and adaptive encoding are pure;
   the host/viewer sessions run against a fake RTCPeerConnection so per-viewer
   offer creation, track replacement, encoding limits and cleanup are verified
   without a browser or a GPU. */

const ceiling = { maxHeight: 1080, maxFps: 60 };

describe('capture constraints', () => {
  it('caps presets by the host settings ceiling', () => {
    // Auto, Balanced and Quality are 1080p60 presets; the Settings ceiling caps them.
    expect(captureBounds('auto', { maxHeight: 1080, maxFps: 60 })).toEqual({
      width: 1920,
      height: 1080,
      fps: 60,
    });
    expect(captureBounds('auto', { maxHeight: 720, maxFps: 30 })).toEqual({
      width: 1280,
      height: 720,
      fps: 30,
    });
    expect(captureBounds('quality', { maxHeight: 720, maxFps: 30 })).toEqual({
      width: 1280,
      height: 720,
      fps: 30,
    });
    expect(captureBounds('quality', ceiling)).toEqual({ width: 1920, height: 1080, fps: 60 });
  });

  it('captures at the Settings ceiling, not at the preset size', () => {
    const type = displayCaptureConstraints('desktop', ceiling) as unknown as {
      video: {
        displaySurface: string;
        width: { ideal: number };
        height: { ideal: number };
        frameRate: { ideal: number; max: number };
      };
      monitorTypeSurfaces: string;
      surfaceSwitching: string;
      audio: boolean;
    };
    // Auto asks for 1080p60 capture when Settings allow it; the encoder alone
    // decides the real output size and frame rate for the chosen preset.
    expect(type.video.width.ideal).toBe(1920);
    expect(type.video.height.ideal).toBe(1080);
    expect(type.video.frameRate.ideal).toBe(60);
    expect(type.video.frameRate.max).toBe(60);

    const small = displayCaptureConstraints('window', { maxHeight: 720, maxFps: 30 }) as unknown as {
      video: { width: { ideal: number }; height: { ideal: number }; frameRate: { ideal: number } };
    };
    expect(small.video.width.ideal).toBe(1280);
    expect(small.video.height.ideal).toBe(720);
    expect(small.video.frameRate.ideal).toBe(30);
  });

  it('never offers desktop surfaces in window mode', () => {
    const window = displayCaptureConstraints('window', ceiling) as unknown as {
      video: { displaySurface: string };
      monitorTypeSurfaces: string;
      surfaceSwitching: string;
      audio: boolean;
    };
    expect(window.video.displaySurface).toBe('window');
    expect(window.monitorTypeSurfaces).toBe('exclude');
    expect(window.surfaceSwitching).toBe('exclude');
    expect(window.audio).toBe(false);

    const desktop = displayCaptureConstraints('desktop', ceiling) as unknown as {
      video: { displaySurface: string };
      monitorTypeSurfaces: string;
    };
    expect(desktop.video.displaySurface).toBe('monitor');
    expect(desktop.monitorTypeSurfaces).toBe('include');
  });

  it('requests loopback audio only for display capture', () => {
    const desktop = displayCaptureConstraints('desktop', ceiling, {
      includeSystemAudio: true,
    }) as unknown as {
      audio: { echoCancellation: boolean; autoGainControl: boolean } | false;
      systemAudio: string;
    };
    expect(desktop.systemAudio).toBe('include');
    expect(desktop.audio).not.toBe(false);
    if (desktop.audio) {
      // These are microphone features; applying them would mangle game sound.
      expect(desktop.audio.echoCancellation).toBe(false);
      expect(desktop.audio.autoGainControl).toBe(false);
    }
    expect(systemAudioSupport('desktop')).toBe('display-only');

    const window = displayCaptureConstraints('window', ceiling, {
      includeSystemAudio: true,
    }) as unknown as { audio: false; systemAudio: string };
    expect(window.audio).toBe(false);
    expect(window.systemAudio).toBe('exclude');
    expect(systemAudioSupport('window')).toBe('window-unavailable');
  });

  it('asks for desktop audio without Meldrift\'s own voice chat', () => {
    const desktop = displayCaptureConstraints('desktop', ceiling, {
      includeSystemAudio: true,
    }) as unknown as { audio: { restrictOwnAudio?: boolean } | false };
    expect(desktop.audio).not.toBe(false);
    if (desktop.audio) expect(desktop.audio.restrictOwnAudio).toBe(true);

    const track = (settings: Record<string, unknown>) =>
      ({ getSettings: () => settings }) as unknown as MediaStreamTrack;
    expect(ownAudioExcluded(track({ restrictOwnAudio: true }))).toBe(true);
    // Reported off, or unknown to this runtime: the caller must warn.
    expect(ownAudioExcluded(track({ restrictOwnAudio: false }))).toBe(false);
    expect(ownAudioExcluded(track({}))).toBe(false);
    expect(ownAudioExcluded(null)).toBe(false);
  });

  it('separates the loopback track from video and gates viewer playback', () => {
    const audio = { kind: 'audio' } as unknown as MediaStreamTrack;
    const videoOnly = { getAudioTracks: () => [] } as unknown as MediaStream;
    const withAudio = { getAudioTracks: () => [audio] } as unknown as MediaStream;

    expect(systemAudioTrack(null)).toBeNull();
    expect(systemAudioTrack(videoOnly)).toBeNull();
    expect(systemAudioTrack(withAudio)).toBe(audio);

    // The host's own preview is always muted; a viewer hears audio unless muted.
    expect(viewerAudioEnabled({ hasAudio: true, mutedByUser: false })).toBe(true);
    expect(viewerAudioEnabled({ hasAudio: true, mutedByUser: true })).toBe(false);
    expect(viewerAudioEnabled({ hasAudio: false, mutedByUser: false })).toBe(false);
  });

  it('describes capture failures without pretending capture worked', () => {
    // Chromium reports a closed picker and a denied permission the same way,
    // so the message must not sound like a fault either time.
    for (const text of ['Permission denied', 'Capture cancelled']) {
      expect(describeCaptureError(new DOMException(text, 'NotAllowedError'))).toContain(
        'cancelled',
      );
    }
    expect(
      describeCaptureError(new DOMException('Protected content', 'SecurityError')),
    ).toContain('DRM');
    expect(describeCaptureError(new DOMException('Gone', 'NotReadableError'))).toContain(
      'exclusive-fullscreen',
    );
  });
});

describe('adaptive playout', () => {
  it('raises the video buffer under loss or jitter and eases back when clean', () => {
    // Never below the floor, even on a perfectly clean link.
    expect(nextPlayoutDelay(20, { jitterMs: 5, droppedFrames: 0 })).toBe(20);
    // Jitter doubles the buffer, bounded by the ceiling.
    expect(nextPlayoutDelay(40, { jitterMs: 120, droppedFrames: 0 })).toBe(80);
    // Dropped frames are treated as evidence of underruns.
    expect(nextPlayoutDelay(40, { jitterMs: 10, droppedFrames: 1 })).toBe(80);
    // A stable link gives back 40% of the extra buffer per sample, so a short
    // jitter burst does not leave the viewer far behind for long.
    expect(nextPlayoutDelay(120, { jitterMs: 5, droppedFrames: 0 })).toBe(72);
    expect(nextPlayoutDelay(150, { jitterMs: 300, droppedFrames: 9 })).toBe(150);
  });
});

describe('adaptive encoding', () => {
  const start = initialEncodeState('auto', ceiling);

  it('tightens bitrate and scale under loss', () => {
    const result = adaptEncoding(
      start,
      { packetsSentDelta: 900, packetsLostDelta: 100, rttMs: 300 },
      'auto',
      ceiling,
    );
    expect(result.pressure).toBe(true);
    expect(result.state.bitrateKbps).toBeLessThan(start.bitrateKbps);
    expect(result.state.scale).toBeGreaterThan(1);
    expect(result.state.bitrateKbps).toBeGreaterThanOrEqual(500);
  });

  it('keeps frame rate first for smooth and resolution first for quality', () => {
    // A 720p ceiling leaves Smooth room to shrink before it touches frame rate.
    const smooth = initialEncodeState('smooth', { maxHeight: 720, maxFps: 30 });
    const afterSmooth = adaptEncoding(
      smooth,
      { packetsSentDelta: 800, packetsLostDelta: 200, availableOutgoingKbps: 300 },
      'smooth',
      { maxHeight: 720, maxFps: 30 },
    );
    expect(afterSmooth.state.maxFps).toBe(smooth.maxFps);
    expect(afterSmooth.state.scale).toBeGreaterThan(smooth.scale);

    const quality = initialEncodeState('quality', ceiling);
    let afterQuality: EncodeState = quality;
    for (let step = 0; step < 3; step += 1) {
      afterQuality = adaptEncoding(
        afterQuality,
        { packetsSentDelta: 800, packetsLostDelta: 200 },
        'quality',
        ceiling,
      ).state;
    }
    expect(afterQuality.maxFps).toBeLessThan(quality.maxFps);
  });

  it('recovers when the link is healthy, within preset bounds', () => {
    const tight: EncodeState = { bitrateKbps: 800, scale: 1.5, maxFps: 24 };
    const result = adaptEncoding(
      tight,
      { packetsSentDelta: 1000, packetsLostDelta: 0, availableOutgoingKbps: 20_000, rttMs: 20 },
      'auto',
      ceiling,
    );
    expect(result.pressure).toBe(false);
    expect(result.state.bitrateKbps).toBeGreaterThan(tight.bitrateKbps);
    expect(result.state.bitrateKbps).toBeLessThanOrEqual(6000);
    expect(result.state.scale).toBeLessThan(tight.scale);
    expect(result.state.maxFps).toBeGreaterThan(tight.maxFps);
  });

  it('eases off when the encoder, not the network, is the limit', () => {
    const tight: EncodeState = { bitrateKbps: 1800, scale: 1, maxFps: 30 };
    const result = adaptEncoding(
      tight,
      {
        packetsSentDelta: 1000,
        packetsLostDelta: 0,
        availableOutgoingKbps: 20_000,
        qualityLimitationReason: 'cpu',
      },
      'auto',
      ceiling,
    );
    // A CPU-limited encoder must not be told to send more data.
    expect(result.pressure).toBe(true);
    expect(result.reason).toBe('cpu');
    expect(result.state.scale).toBeGreaterThan(1);
  });

  it('starts under the measured upload and shares the ceiling between viewers', () => {
    // Auto 1080p60 6 Mbps, Balanced 10 Mbps, Quality 14 Mbps; 70% without a
    // measurement yet, so the send queue never fills in the first seconds.
    expect(initialEncodeState('auto', ceiling).bitrateKbps).toBe(4200);
    expect(initialEncodeState('balanced', ceiling).bitrateKbps).toBe(7000);
    expect(initialEncodeState('quality', ceiling).bitrateKbps).toBe(9800);
    // A measured upload sets the start at 70% of what the link reported.
    expect(initialEncodeState('quality', ceiling, { availableKbps: 5000 }).bitrateKbps).toBe(3500);
    // Two viewers share the host upload.
    expect(initialEncodeState('quality', ceiling, { viewers: 2 }).bitrateKbps).toBe(4900);
    expect(initialEncodeState('auto', ceiling, { viewers: 2, availableKbps: 8000 }).bitrateKbps).toBe(
      3000,
    );
  });

  it('never targets more than 85% of the measured upload', () => {
    const start: EncodeState = { bitrateKbps: 5000, scale: 1, maxFps: 60 };
    const result = adaptEncoding(
      start,
      { packetsSentDelta: 900, packetsLostDelta: 0, availableOutgoingKbps: 4000, rttMs: 40 },
      'auto',
      ceiling,
    );
    expect(result.pressure).toBe(true);
    expect(result.state.bitrateKbps).toBeLessThanOrEqual(3400);
  });

  it('holds the bitrate inside the hysteresis band instead of sawing', () => {
    const state: EncodeState = { bitrateKbps: 3000, scale: 1, maxFps: 60 };
    // 1.2x available is above the 1.10x cut and below the 1.35x rise threshold.
    const result = adaptEncoding(
      state,
      { packetsSentDelta: 900, packetsLostDelta: 0, availableOutgoingKbps: 3600, rttMs: 40 },
      'auto',
      ceiling,
    );
    expect(result.pressure).toBe(false);
    expect(result.state.bitrateKbps).toBe(3000);
  });

  it('keeps Auto at 720p or better for one viewer and caps Quality at 1.5x', () => {
    let auto = initialEncodeState('auto', ceiling);
    let quality = initialEncodeState('quality', ceiling);
    for (let step = 0; step < 12; step += 1) {
      auto = adaptEncoding(
        auto,
        { packetsSentDelta: 900, packetsLostDelta: 100, qualityLimitationReason: 'bandwidth' },
        'auto',
        ceiling,
      ).state;
      quality = adaptEncoding(
        quality,
        { packetsSentDelta: 900, packetsLostDelta: 100, qualityLimitationReason: 'bandwidth' },
        'quality',
        ceiling,
      ).state;
    }
    // 1080p capture × 1.5 is 720p, the floor for Auto.
    expect(auto.scale).toBeLessThanOrEqual(1.5);
    expect(quality.scale).toBeLessThanOrEqual(1.5);
    // Even at the floor the stream stays above the preset minimum bitrate.
    expect(auto.bitrateKbps).toBeGreaterThanOrEqual(800);
  });
});

describe('stats parsing and formatting', () => {
  it('reads outbound video counters and quality limitation', () => {
    const report = [
      {
        type: 'outbound-rtp',
        kind: 'video',
        packetsSent: 120,
        bytesSent: 90_000,
        framesEncoded: 60,
        frameWidth: 1280,
        frameHeight: 720,
        framesPerSecond: 30,
        encoderImplementation: 'ExternalEncoder',
        qualityLimitationReason: 'bandwidth',
        totalPacketSendDelay: 0.6,
        codecId: 'codec-1',
      },
      { type: 'codec', id: 'codec-1', mimeType: 'video/VP8' },
      { type: 'remote-inbound-rtp', kind: 'video', packetsLost: 4, roundTripTime: 0.12 },
      { type: 'candidate-pair', state: 'succeeded', availableOutgoingBitrate: 2_500_000 },
    ];
    const summary = readSenderReport(report, () => 'video/VP8');
    expect(summary.bytesSent).toBe(90_000);
    expect(summary.framesPerSecond).toBe(30);
    expect(summary.encoder).toBe('ExternalEncoder');
    expect(summary.qualityLimitationReason).toBe('bandwidth');
    expect(summary.codec).toBe('video/VP8');
    expect(summary.sample.rttMs).toBeCloseTo(120);
    expect(summary.sample.availableOutgoingKbps).toBe(2500);
    expect(summary.totalSendDelaySec).toBeCloseTo(0.6);
  });

  it('reads inbound video counters', () => {
    const summary = readReceiverReport(
      [
        {
          type: 'inbound-rtp',
          kind: 'video',
          bytesReceived: 50_000,
          packetsReceived: 100,
          packetsLost: 2,
          jitter: 0.01,
          framesDecoded: 120,
          framesDropped: 3,
          frameWidth: 1920,
          frameHeight: 1080,
          framesPerSecond: 60,
          decoderImplementation: 'ExternalDecoder',
          jitterBufferDelay: 0.3,
          jitterBufferEmittedCount: 60,
          codecId: 'codec-1',
        },
        { type: 'codec', id: 'codec-1', mimeType: 'video/H264' },
      ],
      () => 'video/H264',
    );
    // 0.3 s over 60 frames: a real 5 ms average in the jitter buffer.
    expect(summary.jitterBufferMs).toBeCloseTo(5);
    expect(summary.framesDropped).toBe(3);
    expect(summary.decoder).toBe('ExternalDecoder');
    expect(summary.codec).toBe('video/H264');
    expect(summary.jitterMs).toBeCloseTo(10);
  });

  it('accepts the [id, stat] iteration shape of a real RTCStatsReport', () => {
    const report: Array<[string, Record<string, unknown>]> = [
      [
        'IT01V1',
        { type: 'outbound-rtp', kind: 'video', bytesSent: 12_000, framesEncoded: 30, framesPerSecond: 30 },
      ],
    ];
    const summary = readSenderReport(report as unknown as Iterable<{ type: string }>);
    expect(summary.bytesSent).toBe(12_000);
    expect(summary.framesPerSecond).toBe(30);

    const inbound = readReceiverReport([
      ['IT02V1', { type: 'inbound-rtp', kind: 'video', bytesReceived: 9000, framesDropped: 2 }],
    ] as unknown as Iterable<{ type: string }>);
    expect(inbound.bytesReceived).toBe(9000);
    expect(inbound.framesDropped).toBe(2);
  });

  it('formats bitrate without inventing a number', () => {
    expect(formatBitrate(undefined)).toBe('—');
    expect(formatBitrate(0)).toBe('—');
    expect(formatBitrate(850)).toBe('850 kbps');
    expect(formatBitrate(2500)).toBe('2.5 Mbps');
  });
});

/* ---- Video peer connections with fakes ---------------------------------- */

class FakeSender {
  track: { kind: string } | null;
  replacements: unknown[] = [];
  parameters = { encodings: [{} as Record<string, unknown>] } as {
    encodings: Array<Record<string, unknown>>;
    degradationPreference?: string;
  };

  constructor(kind: string) {
    this.track = { kind };
  }

  replaceTrack = vi.fn(async (next: { kind: string } | null) => {
    this.replacements.push(next);
    this.track = next;
  });
  getParameters = () => this.parameters;
  setParameters = vi.fn(async (next: typeof this.parameters) => {
    this.parameters = next;
  });
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  onicecandidate: ((event: { candidate: unknown | null }) => void) | null = null;
  ontrack: ((event: { streams: MediaStream[]; track: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: { sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  addedCandidates: unknown[] = [];
  closed = false;
  senders = [new FakeSender('video')];
  config: RTCConfiguration;
  stats: unknown[] = [];

  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePeerConnection.instances.push(this);
  }

  addTrack = vi.fn();
  getSenders = () => this.senders;
  receivers: Array<{
    track: { kind: string };
    playoutDelayHint?: number;
    jitterBufferTarget?: number;
  }> = [];
  getReceivers = () => this.receivers;
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'video-offer' }));
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'video-answer' }));
  setLocalDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.localDescription = description;
  });
  setRemoteDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.remoteDescription = description;
  });
  addIceCandidate = vi.fn(async (candidate: unknown) => {
    this.addedCandidates.push(candidate);
  });
  getStats = vi.fn(async () => ({
    forEach: (callback: (stat: unknown) => void) => this.stats.forEach(callback),
    [Symbol.iterator]: () => this.stats[Symbol.iterator](),
  }));
  close = vi.fn(() => {
    this.closed = true;
    this.connectionState = 'closed';
  });
}

const videoTrack = { kind: 'video' } as unknown as MediaStreamTrack;
const videoStream = {
  getVideoTracks: () => [videoTrack],
} as unknown as MediaStream;

function makeHost() {
  FakePeerConnection.instances = [];
  const sent: OutgoingStreamSignal[] = [];
  const host = new StreamHostSession({
    iceServers: [{ urls: ['stun:stun.example.org'] }],
    stream: () => videoStream,
    send: (event) => sent.push(event),
    onViewerState: vi.fn(),
    onError: vi.fn(),
    createPeerConnection: (config) => new FakePeerConnection(config) as unknown as RTCPeerConnection,
  });
  return { host, sent };
}

describe('host video sessions', () => {
  it('replaces a re-joining viewer connection instead of stacking duplicates', async () => {
    const { host, sent } = makeHost();
    await host.addViewer('viewer-a');
    await host.addViewer('viewer-a');
    await host.addViewer('viewer-b');

    // A retry gets a fresh offer, but the previous connection for that viewer is closed.
    expect(FakePeerConnection.instances).toHaveLength(3);
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    expect(FakePeerConnection.instances.filter((pc) => !pc.closed)).toHaveLength(2);
    expect(sent.filter((event) => event.t === 'stream.offer')).toHaveLength(3);
    expect(host.viewerCount).toBe(2);
    host.closeAll();
  });

  it('answers a viewer and buffers ICE until the remote description exists', async () => {
    const { host, sent } = makeHost();
    await host.addViewer('viewer-a');
    const candidate: VoiceIceCandidate = {
      candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    };
    await host.handleIce('viewer-a', candidate);
    const pc = FakePeerConnection.instances[0];
    expect(pc.addedCandidates).toHaveLength(0);

    await host.handleAnswer('viewer-a', 'answer-sdp');
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' });
    expect(pc.addedCandidates).toHaveLength(1);
    expect(sent.some((event) => event.t === 'stream.offer')).toBe(true);
    host.closeAll();
  });

  it('replaces the track on every viewer without recreating connections', async () => {
    const { host } = makeHost();
    await host.addViewer('viewer-a');
    await host.addViewer('viewer-b');
    const replacement = { kind: 'video', label: 'new game window' } as unknown as MediaStreamTrack;
    await host.replaceTrack(replacement);

    expect(FakePeerConnection.instances).toHaveLength(2);
    for (const pc of FakePeerConnection.instances) {
      expect(pc.senders[0].replacements).toEqual([replacement]);
    }
    host.closeAll();
  });

  it('applies bitrate, frame rate and scale without renegotiation', async () => {
    const { host } = makeHost();
    await host.addViewer('viewer-a');
    const pc = FakePeerConnection.instances[0];
    await host.applyEncoding({ bitrateKbps: 1500, scale: 1.5, maxFps: 24 }, 'quality');

    const sender = pc.senders[0];
    expect(sender.setParameters).toHaveBeenCalled();
    expect(sender.parameters.encodings[0].maxBitrate).toBe(1_500_000);
    expect(sender.parameters.encodings[0].maxFramerate).toBe(24);
    expect(sender.parameters.encodings[0].scaleResolutionDownBy).toBe(1.5);
    expect(sender.parameters.degradationPreference).toBe('maintain-resolution');
    expect(pc.createOffer).toHaveBeenCalledTimes(1);
    host.closeAll();
  });

  it('sums sender stats and closes only the removed viewer', async () => {
    const { host } = makeHost();
    await host.addViewer('viewer-a');
    await host.addViewer('viewer-b');
    FakePeerConnection.instances[0].stats = [
      {
        type: 'outbound-rtp',
        kind: 'video',
        packetsSent: 100,
        bytesSent: 10_000,
        framesEncoded: 30,
        totalPacketSendDelay: 0.2,
      },
    ];
    FakePeerConnection.instances[1].stats = [
      {
        type: 'outbound-rtp',
        kind: 'video',
        packetsSent: 100,
        bytesSent: 10_000,
        framesEncoded: 30,
        totalPacketSendDelay: 0.2,
      },
    ];
    const stats = await host.collectStats();
    expect(stats.bytesSent).toBe(20_000);
    expect(stats.bitrateKbps).toBe(80);
    expect(stats.framesEncoded).toBe(60);
    // 0.4 s of queue time over 200 packets: 2 ms average in the send queue.
    expect(stats.sendDelayMs).toBe(2);

    host.closePeer('viewer-a');
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    expect(FakePeerConnection.instances[1].closed).toBe(false);
    host.closeAll();
  });
});

describe('viewer video sessions', () => {
  function makeViewer() {
    FakePeerConnection.instances = [];
    const sent: OutgoingStreamSignal[] = [];
    const onTrack = vi.fn();
    const viewer = new StreamViewerSession({
      iceServers: [],
      send: (event) => sent.push(event),
      onTrack,
      onState: vi.fn(),
      onError: vi.fn(),
      createPeerConnection: (config) =>
        new FakePeerConnection(config) as unknown as RTCPeerConnection,
    });
    return { viewer, sent, onTrack };
  }

  it('answers the host offer, emits the track and closes cleanly', async () => {
    const { viewer, sent, onTrack } = makeViewer();
    await viewer.handleOffer('host', 'offer-sdp');

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(FakePeerConnection.instances[0].remoteDescription).toEqual({
      type: 'offer',
      sdp: 'offer-sdp',
    });
    expect(sent).toEqual([{ t: 'stream.answer', to: 'host', sdp: 'video-answer' }]);

    const stream = { id: 'remote-video' } as unknown as MediaStream;
    FakePeerConnection.instances[0].ontrack?.({ streams: [stream], track: videoTrack });
    expect(onTrack).toHaveBeenCalledWith(stream);

    viewer.close();
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });

  it('buffers ICE until the offer is applied', async () => {
    const { viewer } = makeViewer();
    await viewer.handleOffer('host', 'offer-sdp');
    await viewer.handleIce('host', {
      candidate: 'candidate:1 1 udp 1 127.0.0.1 6000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    });
    expect(FakePeerConnection.instances[0].addedCandidates).toHaveLength(1);
    viewer.close();
  });

  it('applies the low-latency playout buffer in the units the API expects', async () => {
    const { viewer } = makeViewer();
    await viewer.handleOffer('host', 'offer-sdp');
    const receiver = {
      track: { kind: 'video' },
      playoutDelayHint: 0,
      jitterBufferTarget: 0,
    };
    FakePeerConnection.instances[0].receivers.push(receiver);

    viewer.setPlayoutDelay(60);
    // jitterBufferTarget is milliseconds; playoutDelayHint is seconds.
    expect(receiver.jitterBufferTarget).toBe(60);
    expect(receiver.playoutDelayHint).toBeCloseTo(0.06);

    viewer.setPlayoutDelay(1);
    expect(receiver.jitterBufferTarget).toBe(20);
    viewer.close();
  });

  it('reads receiver statistics for the viewer overlay', async () => {
    const { viewer } = makeViewer();
    await viewer.handleOffer('host', 'offer-sdp');
    FakePeerConnection.instances[0].stats = [
      {
        type: 'inbound-rtp',
        kind: 'video',
        bytesReceived: 123_000,
        framesDecoded: 90,
        framesDropped: 1,
        frameWidth: 1280,
        frameHeight: 720,
        framesPerSecond: 30,
      },
    ];
    const stats = await viewer.collectStats();
    expect(stats?.bytesReceived).toBe(123_000);
    expect(stats?.framesDropped).toBe(1);
    expect(stats?.frameWidth).toBe(1280);
    // No jitter-buffer counters in this report: no number is invented.
    expect(stats?.jitterBufferMs).toBeNull();
    viewer.close();
  });
});

/* Keep the preset type honest if the protocol list changes. */
const presets: StreamPreset[] = ['auto', 'smooth', 'balanced', 'quality'];
it('supports every documented preset', () => {
  for (const preset of presets) {
    expect(initialEncodeState(preset, ceiling).bitrateKbps).toBeGreaterThan(0);
  }
});

/* The vitest environment is Node, so streams are minimal stubs. */
function audioTestStream(): MediaStream {
  const track = { kind: 'video', label: 'test display' } as unknown as MediaStreamTrack;
  return { getVideoTracks: () => [track], getAudioTracks: () => [] } as unknown as MediaStream;
}

describe('host system audio', () => {
  it('adds the loopback track alongside video when a viewer joins', async () => {
    FakePeerConnection.instances = [];
    const video = audioTestStream();
    const audio = { kind: 'audio', enabled: true, label: 'System audio' } as unknown as MediaStreamTrack;
    const host = new StreamHostSession({
      iceServers: [],
      stream: () => video,
      audio: () => audio,
      send: vi.fn(),
      onViewerState: vi.fn(),
      onError: vi.fn(),
      createPeerConnection: (config) =>
        new FakePeerConnection(config) as unknown as RTCPeerConnection,
    });

    await host.addViewer('viewer-a');
    const pc = FakePeerConnection.instances[0];
    expect(pc.addTrack).toHaveBeenCalledWith(audio, video);
    host.closeAll();
  });

  it('renegotiates when audio appears after the viewer connected', async () => {
    FakePeerConnection.instances = [];
    const video = audioTestStream();
    const sent: OutgoingStreamSignal[] = [];
    const audio = { kind: 'audio', enabled: true } as unknown as MediaStreamTrack;
    const host = new StreamHostSession({
      iceServers: [],
      stream: () => video,
      audio: () => null,
      send: (event) => sent.push(event),
      onViewerState: vi.fn(),
      onError: vi.fn(),
      createPeerConnection: (config) =>
        new FakePeerConnection(config) as unknown as RTCPeerConnection,
    });

    await host.addViewer('viewer-a');
    expect(sent.filter((event) => event.t === 'stream.offer')).toHaveLength(1);

    // Window capture → display capture: the connection has no audio sender yet.
    await host.replaceAudioTrack(audio);
    const pc = FakePeerConnection.instances[0];
    expect(pc.addTrack).toHaveBeenCalledWith(audio, video);
    expect(sent.filter((event) => event.t === 'stream.offer')).toHaveLength(2);
    host.closeAll();
  });

  it('swaps the track on an existing audio sender without renegotiating', async () => {
    FakePeerConnection.instances = [];
    const video = audioTestStream();
    const sent: OutgoingStreamSignal[] = [];
    const audio = { kind: 'audio', enabled: true } as unknown as MediaStreamTrack;
    const host = new StreamHostSession({
      iceServers: [],
      stream: () => video,
      audio: () => audio,
      send: (event) => sent.push(event),
      onViewerState: vi.fn(),
      onError: vi.fn(),
      createPeerConnection: (config) =>
        new FakePeerConnection(config) as unknown as RTCPeerConnection,
    });

    await host.addViewer('viewer-a');
    const pc = FakePeerConnection.instances[0];
    const audioSender = new FakeSender('audio');
    pc.senders.push(audioSender);
    const replacement = { kind: 'audio', enabled: true } as unknown as MediaStreamTrack;

    await host.replaceAudioTrack(replacement);
    expect(audioSender.replacements).toEqual([replacement]);
    expect(sent.filter((event) => event.t === 'stream.offer')).toHaveLength(1);
    host.closeAll();
  });
});
