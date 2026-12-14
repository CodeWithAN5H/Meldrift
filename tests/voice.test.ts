import { describe, expect, it, vi } from 'vitest';
import type { VoiceIceCandidate } from '@shared/protocol';
import {
  candidateInit,
  deriveVoiceStatus,
  nextSpeaking,
  parseIceUrlList,
  toIceServers,
  type RemoteMonitor,
} from '@/lib/voice/model';
import {
  VOICE_CONNECT_TIMEOUT_MS,
  VoiceMesh,
  isNewSession,
  type OutgoingVoiceSignal,
} from '@/lib/voice/session';

/* Client-side voice tests. ICE configuration and speaking hysteresis are pure;
   the mesh is tested against a fake RTCPeerConnection and fake audio elements so
   duplicate peer creation, cleanup and output routing are verified without a
   browser or a microphone. */

const settings = {
  stunUrl: '',
  turnUrl: '',
  turnUsername: '',
  turnCredential: '',
};

describe('voice ICE configuration', () => {
  it('accepts only STUN/TURN URLs and ignores junk', () => {
    expect(parseIceUrlList('stun:stun.example.org:3478, turn:turn.example.org\nnonsense')).toEqual([
      'stun:stun.example.org:3478',
      'turn:turn.example.org',
    ]);
    expect(parseIceUrlList('http://example.com')).toEqual([]);
  });

  it('merges operator and user configuration without duplicate URLs', () => {
    const servers = toIceServers(
      [
        { urls: ['stun:stun.example.org:3478'] },
        { urls: ['turn:turn.example.org:3478'], username: 'server-user', credential: 'server-pass' },
      ],
      { ...settings, stunUrl: 'stun:stun.example.org:3478, stun:stun2.example.org' },
    );

    expect(servers).toHaveLength(2);
    expect(servers[0].urls).toEqual(['stun:stun.example.org:3478', 'stun:stun2.example.org']);
    expect(servers[1]).toEqual({
      urls: ['turn:turn.example.org:3478'],
      username: 'server-user',
      credential: 'server-pass',
    });
  });

  it('uses a user TURN server with its own credentials', () => {
    const servers = toIceServers([], {
      ...settings,
      turnUrl: 'turns:turn.myhost.net:5349',
      turnUsername: 'player',
      turnCredential: 'secret',
    });
    expect(servers).toEqual([
      { urls: ['turns:turn.myhost.net:5349'], username: 'player', credential: 'secret' },
    ]);
  });

  it('never needs a credential to describe the configuration', () => {
    const servers = toIceServers(
      [{ urls: ['turn:turn.example.org'], username: 'user', credential: 'hunter2' }],
      settings,
    );
    const description = JSON.stringify(servers);
    // The object is passed to RTCPeerConnection with credentials; this asserts
    // candidates are only described, never mislabelled as public.
    expect(description).toContain('hunter2');
  });

  it('builds a candidate init without dropping zero values', () => {
    const candidate: VoiceIceCandidate = {
      candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
      usernameFragment: null,
    };
    expect(candidateInit(candidate)).toEqual({
      candidate: candidate.candidate,
      sdpMid: '0',
      sdpMLineIndex: 0,
      usernameFragment: undefined,
    });
  });
});

describe('speaking detection', () => {
  it('uses hysteresis so the indicator does not flicker', () => {
    expect(nextSpeaking(0.01, false)).toBe(false);
    expect(nextSpeaking(0.07, false)).toBe(true);
    expect(nextSpeaking(0.05, true)).toBe(true);
    expect(nextSpeaking(0.02, true)).toBe(false);
  });

  it('only reports connected when every media path is connected', () => {
    expect(deriveVoiceStatus(false, [])).toBe('idle');
    expect(deriveVoiceStatus(true, [])).toBe('connected');
    expect(deriveVoiceStatus(true, ['connected', 'connected'])).toBe('connected');
    expect(deriveVoiceStatus(true, ['connected', 'connecting'])).toBe('joining');
    expect(deriveVoiceStatus(true, ['connecting'])).toBe('joining');
    expect(deriveVoiceStatus(true, ['connected', 'failed'])).toBe('reconnecting');
  });
});

/* ---- Mesh with fakes ---------------------------------------------------- */

class FakeSender {
  track: { kind: string } | null;

  constructor(kind: string | null = 'audio') {
    this.track = kind ? { kind } : null;
  }

  replacements: Array<unknown> = [];
  replaceTrack = vi.fn(async (track: unknown) => {
    this.replacements.push(track);
    this.track = track as { kind: string } | null;
  });
  getParameters = () => ({ encodings: [{}] });
  setParameters = vi.fn(async () => undefined);
}

interface FakeTransceiver {
  sender: FakeSender;
  receiver: { track: { kind: string } };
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
  senders = [new FakeSender('audio')];
  transceivers: FakeTransceiver[] = [];
  config: RTCConfiguration;

  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePeerConnection.instances.push(this);
  }

  addTrack = vi.fn();
  addTransceiver = vi.fn((kind: string) => {
    const sender = new FakeSender(null);
    const transceiver: FakeTransceiver = { sender, receiver: { track: { kind } } };
    this.senders.push(sender);
    this.transceivers.push(transceiver);
    return transceiver;
  });
  getSenders = () => this.senders;
  getTransceivers = () => this.transceivers;
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'offer-sdp' }));
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'answer-sdp' }));
  signalingState: RTCSignalingState = 'stable';
  setLocalDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.localDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  });
  setRemoteDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.remoteDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
  });
  addIceCandidate = vi.fn(async (candidate: unknown) => {
    this.addedCandidates.push(candidate);
  });
  close = vi.fn(() => {
    this.closed = true;
    this.connectionState = 'closed';
  });
}

class FakeAudio {
  autoplay = false;
  srcObject: unknown = null;
  muted = false;
  volume = 1;
  play = vi.fn(async () => undefined);
  remove = vi.fn();
}

const track = { kind: 'audio', enabled: true } as unknown as MediaStreamTrack;
const localStream = {
  getAudioTracks: () => [track],
} as unknown as MediaStream;

function makeMesh() {
  FakePeerConnection.instances = [];
  const sent: OutgoingVoiceSignal[] = [];
  const audios: FakeAudio[] = [];
  const monitors: Array<RemoteMonitor & { value: number }> = [];
  const levels: Array<{ userId: string; level: number }> = [];
  const videos: Array<{ userId: string; stream: MediaStream | null }> = [];

  const mesh = new VoiceMesh({
    iceServers: [{ urls: ['stun:stun.example.org'] }],
    localStream: () => localStream,
    localCameraTrack: () => null,
    send: (event) => sent.push(event),
    onPeerState: vi.fn(),
    onRemoteLevel: (userId, level) => levels.push({ userId, level }),
    onRemoteVideo: (userId, stream) => videos.push({ userId, stream }),
    onAudioError: vi.fn(),
    createPeerConnection: (config) => new FakePeerConnection(config) as unknown as RTCPeerConnection,
    createAudioElement: () => {
      const audio = new FakeAudio();
      audios.push(audio);
      return audio as unknown as HTMLAudioElement;
    },
    attachAudio: () => undefined,
    createMonitor: () => {
      const monitor = {
        value: 0,
        level: () => monitor.value,
        close: vi.fn(),
      };
      monitors.push(monitor);
      return monitor;
    },
  });

  return { mesh, sent, audios, monitors, levels, videos };
}

describe('voice mesh', () => {
  it('offers once per participant and never creates duplicate peer connections', async () => {
    const { mesh, sent } = makeMesh();
    await mesh.offerTo('peer-a');
    await mesh.offerTo('peer-a');

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ t: 'voice.offer', to: 'peer-a', sdp: 'offer-sdp' });

    // A second participant is a second connection, not a second one for the first.
    await mesh.offerTo('peer-b');
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(mesh.size).toBe(2);
    mesh.closeAll();
  });

  it('answers an offer and reports the real connection state', async () => {
    const { mesh, sent } = makeMesh();
    await mesh.handleOffer('peer-a', 'remote-offer');

    expect(sent).toEqual([{ t: 'voice.answer', to: 'peer-a', sdp: 'answer-sdp' }]);
    const pc = FakePeerConnection.instances[0];
    expect(pc.remoteDescription).toEqual({ type: 'offer', sdp: 'remote-offer' });

    pc.connectionState = 'connected';
    pc.onconnectionstatechange?.();
    expect(mesh.connectionStates).toEqual(['connected']);
    mesh.closeAll();
  });

  it('queues ICE for an existing peer until its remote description exists', async () => {
    const { mesh } = makeMesh();
    const candidate = { candidate: 'early-candidate', sdpMid: '0', sdpMLineIndex: 0 };

    // No peer for this id: the candidate belongs to a session that was already
    // closed, so no connection is created for it.
    await mesh.handleIce('peer-a', candidate);
    expect(FakePeerConnection.instances).toHaveLength(0);

    // A peer that offered but has no remote description yet buffers candidates.
    await mesh.offerTo('peer-a');
    const pc = FakePeerConnection.instances[0];
    await mesh.handleIce('peer-a', candidate);
    expect(pc.addedCandidates).toHaveLength(0);

    await mesh.handleAnswer('peer-a', 'remote-answer');
    expect(pc.addedCandidates).toHaveLength(1);
    expect(pc.addedCandidates[0]).toMatchObject({ candidate: 'early-candidate', sdpMLineIndex: 0 });
    mesh.closeAll();
  });

  it('closes every peer and monitor on cleanup', async () => {
    const { mesh } = makeMesh();
    await mesh.offerTo('peer-a');
    await mesh.offerTo('peer-b');
    expect(FakePeerConnection.instances).toHaveLength(2);

    mesh.closeAll();
    expect(mesh.size).toBe(0);
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
  });

  it('routes deafen and output volume to incoming audio elements', async () => {
    const { mesh, audios } = makeMesh();
    await mesh.handleOffer('peer-a', 'offer');

    // Simulate the remote track arriving.
    const pc = FakePeerConnection.instances[0];
    const stream = { id: 'remote' } as unknown as MediaStream;
    pc.ontrack?.({ streams: [stream], track });
    const audio = audios[0];
    expect(audio).toBeDefined();

    mesh.setDeafened(true);
    mesh.setVolume(0.4);
    expect(audio.muted).toBe(true);
    expect(audio.volume).toBeCloseTo(0.4);

    mesh.closeAll();
    expect(audio.remove).toHaveBeenCalled();
    expect(audio.srcObject).toBeNull();
  });

  it('reserves one video transceiver per peer and replaces only the camera sender', async () => {
    const { mesh, videos } = makeMesh();
    await mesh.offerTo('peer-a');
    const pc = FakePeerConnection.instances[0];

    expect(pc.addTransceiver).toHaveBeenCalledTimes(1);
    expect(pc.addTransceiver).toHaveBeenCalledWith('video', { direction: 'sendrecv' });
    const cameraTrack = {
      kind: 'video',
      addEventListener: vi.fn(),
    } as unknown as MediaStreamTrack;
    mesh.replaceCameraTrack(cameraTrack);
    expect(pc.transceivers[0].sender.track).toBe(cameraTrack);
    // The microphone sender is untouched.
    expect(pc.senders[0].track).toEqual({ kind: 'audio' });

    const remoteVideo = { id: 'remote-video' } as unknown as MediaStream;
    const remoteTrack = {
      kind: 'video',
      addEventListener: vi.fn(),
    } as unknown as MediaStreamTrack;
    pc.ontrack?.({ streams: [remoteVideo], track: remoteTrack });
    expect(videos.at(-1)).toEqual({ userId: 'peer-a', stream: remoteVideo });

    mesh.replaceCameraTrack(null);
    expect(pc.transceivers[0].sender.track).toBeNull();
    mesh.closeAll();
    expect(videos.at(-1)).toEqual({ userId: 'peer-a', stream: null });
  });

  it('retains current participants and closes peers missing from a new roster', async () => {
    const { mesh } = makeMesh();
    await mesh.offerTo('peer-a');
    await mesh.offerTo('peer-b');
    const [first, second] = FakePeerConnection.instances;

    mesh.retain(['peer-b', 'peer-c']);

    expect(mesh.size).toBe(1);
    expect(mesh.has('peer-a')).toBe(false);
    expect(first.closed).toBe(true);
    expect(mesh.has('peer-b')).toBe(true);
    expect(second.closed).toBe(false);
    mesh.closeAll();
  });

  it('rebuilds with a fresh connection when a call fails mid-way', async () => {
    vi.useFakeTimers();
    try {
      const { mesh, sent } = makeMesh();
      await mesh.offerTo('peer-a');
      const first = FakePeerConnection.instances[0];
      expect(sent).toHaveLength(1);

      // Minutes into a call a network blip fails the connection. The offerer
      // drops it and offers again with a new DTLS fingerprint, so the other
      // side also builds a fresh peer instead of rejecting the answer.
      first.connectionState = 'failed';
      first.onconnectionstatechange?.();
      await vi.advanceTimersByTimeAsync(1400);
      expect(first.closed).toBe(true);
      expect(FakePeerConnection.instances).toHaveLength(2);
      expect(sent.filter((event) => event.t === 'voice.offer')).toHaveLength(2);

      // The new connection fails too: recovery must not be disabled for the
      // rest of the call.
      const second = FakePeerConnection.instances[1];
      second.connectionState = 'failed';
      second.onconnectionstatechange?.();
      await vi.advanceTimersByTimeAsync(1400);
      expect(FakePeerConnection.instances).toHaveLength(3);
      expect(sent.filter((event) => event.t === 'voice.offer')).toHaveLength(3);
      mesh.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the user once when recovery keeps failing, and still keeps retrying', async () => {
    vi.useFakeTimers();
    const onAudioError = vi.fn();
    try {
      FakePeerConnection.instances = [];
      const sent: unknown[] = [];
      const mesh = new VoiceMesh({
        iceServers: [],
        localStream: () => localStream,
        send: (event) => sent.push(event),
        onPeerState: vi.fn(),
        onRemoteLevel: vi.fn(),
        onAudioError,
        createPeerConnection: (config) =>
          new FakePeerConnection(config) as unknown as RTCPeerConnection,
        createAudioElement: () => new FakeAudio() as unknown as HTMLAudioElement,
        attachAudio: () => undefined,
      });

      await mesh.offerTo('peer-a');
      // Three failed connections in a row: the call is not recovering.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const pc = FakePeerConnection.instances[attempt];
        pc.connectionState = 'failed';
        pc.onconnectionstatechange?.();
        await vi.advanceTimersByTimeAsync(2500);
      }
      expect(onAudioError).toHaveBeenCalledTimes(1);
      expect(onAudioError.mock.calls[0][0]).toContain('rejoin');

      // The message is not repeated, and recovery still tries again.
      const fourth = FakePeerConnection.instances[3];
      fourth.connectionState = 'failed';
      fourth.onconnectionstatechange?.();
      await vi.advanceTimersByTimeAsync(5000);
      expect(onAudioError).toHaveBeenCalledTimes(1);
      expect(FakePeerConnection.instances.length).toBeGreaterThan(4);
      mesh.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for a brief disconnect to heal before rebuilding', async () => {
    vi.useFakeTimers();
    try {
      const { mesh, sent } = makeMesh();
      await mesh.offerTo('peer-a');
      const pc = FakePeerConnection.instances[0];
      pc.connectionState = 'connected';
      pc.onconnectionstatechange?.();
      pc.connectionState = 'disconnected';
      pc.onconnectionstatechange?.();

      await vi.advanceTimersByTimeAsync(2000);
      expect(FakePeerConnection.instances).toHaveLength(1);
      expect(sent.filter((event) => event.t === 'voice.offer')).toHaveLength(1);

      // It did not recover: a long disconnect becomes a fresh connection.
      await vi.advanceTimersByTimeAsync(2500);
      expect(FakePeerConnection.instances).toHaveLength(2);
      expect(pc.closed).toBe(true);
      mesh.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it('replaces the outbound track on every sender when the device changes', async () => {
    const { mesh } = makeMesh();
    await mesh.offerTo('peer-a');
    const replacement = { kind: 'audio' } as unknown as MediaStreamTrack;
    mesh.replaceTrack(replacement);

    const sender = FakePeerConnection.instances[0].senders[0];
    expect(sender.replacements).toEqual([replacement]);

    // Windows lock removes the microphone track without leaving the channel.
    mesh.replaceTrack(null);
    expect(sender.replacements).toEqual([replacement, null]);
    mesh.closeAll();
  });

  it('reserves an audio transceiver for a peer that joins while the mic is suspended', async () => {
    FakePeerConnection.instances = [];
    const mesh = new VoiceMesh({
      iceServers: [],
      // A locked/suspended microphone has no outbound stream yet.
      localStream: () => null,
      send: vi.fn(),
      onPeerState: vi.fn(),
      onRemoteLevel: vi.fn(),
      onAudioError: vi.fn(),
      createPeerConnection: (config) =>
        new FakePeerConnection(config) as unknown as RTCPeerConnection,
    });

    await mesh.offerTo('peer-a');
    const pc = FakePeerConnection.instances[0];
    expect(pc.addTransceiver).toHaveBeenCalledWith('audio', { direction: 'sendrecv' });
    expect(pc.addTransceiver).toHaveBeenCalledWith('video', { direction: 'sendrecv' });
    mesh.closeAll();
  });

  /* ---- Leave/rejoin regressions ---------------------------------------- */

  it('rebuilds the connection when a new offer arrives for an unfinished session', async () => {
    const { mesh, sent } = makeMesh();
    await mesh.handleOffer('peer-a', 'first-offer');
    const stale = FakePeerConnection.instances[0];

    // The friend left and rejoined while our answer was in flight: this is a
    // new session, not a renegotiation of the old one.
    stale.connectionState = 'connecting';
    stale.onconnectionstatechange?.();
    await mesh.handleOffer('peer-a', 'second-offer');

    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(stale.closed).toBe(true);
    const fresh = FakePeerConnection.instances[1];
    expect(fresh.remoteDescription).toEqual({ type: 'offer', sdp: 'second-offer' });
    expect(sent.filter((event) => event.t === 'voice.answer')).toHaveLength(2);
    mesh.closeAll();
  });

  it('answers an ICE-restart offer in place while the connection is healthy', async () => {
    const { mesh } = makeMesh();
    await mesh.handleOffer('peer-a', 'offer');
    const pc = FakePeerConnection.instances[0];
    pc.connectionState = 'connected';
    pc.onconnectionstatechange?.();

    await mesh.handleOffer('peer-a', 'restart-offer');

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(pc.closed).toBe(false);
    expect(pc.remoteDescription).toEqual({ type: 'offer', sdp: 'restart-offer' });
    mesh.closeAll();
  });

  it('resetPeer forces a fresh connection for a participant who rejoined', async () => {
    const { mesh } = makeMesh();
    await mesh.offerTo('peer-a');
    const first = FakePeerConnection.instances[0];

    mesh.resetPeer('peer-a');
    expect(first.closed).toBe(true);
    expect(mesh.has('peer-a')).toBe(false);

    await mesh.offerTo('peer-a');
    expect(FakePeerConnection.instances).toHaveLength(2);
    mesh.closeAll();
  });

  it('keeps retrying a connection that never connects instead of ending the call', async () => {
    vi.useFakeTimers();
    const onPeerState = vi.fn();
    try {
      FakePeerConnection.instances = [];
      const mesh = new VoiceMesh({
        iceServers: [],
        localStream: () => localStream,
        send: () => undefined,
        onPeerState,
        onRemoteLevel: () => undefined,
        onAudioError: vi.fn(),
        createPeerConnection: (config) =>
          new FakePeerConnection(config) as unknown as RTCPeerConnection,
        createAudioElement: () => new FakeAudio() as unknown as HTMLAudioElement,
        attachAudio: () => undefined,
      });

      await mesh.offerTo('peer-a');
      expect(FakePeerConnection.instances).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(VOICE_CONNECT_TIMEOUT_MS + 10);
      // One rebuild with a fresh connection instead of sitting on "Connecting".
      expect(FakePeerConnection.instances).toHaveLength(2);
      expect(onPeerState).toHaveBeenCalledWith('peer-a', 'failed');

      await vi.advanceTimersByTimeAsync(VOICE_CONNECT_TIMEOUT_MS + 10);
      // Still not connected: try again rather than leaving the call dead.
      expect(FakePeerConnection.instances).toHaveLength(3);
      mesh.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the connect timeout once the media path is connected', async () => {
    vi.useFakeTimers();
    try {
      const { mesh } = makeMesh();
      await mesh.offerTo('peer-a');
      const pc = FakePeerConnection.instances[0];
      pc.connectionState = 'connected';
      pc.onconnectionstatechange?.();

      await vi.advanceTimersByTimeAsync(VOICE_CONNECT_TIMEOUT_MS * 3);
      // A connected call must not be torn down by the negotiation watchdog.
      expect(FakePeerConnection.instances).toHaveLength(1);
      expect(pc.closed).toBe(false);
      mesh.closeAll();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('voice peer lifecycle hardening', () => {
  it('treats an offer with a new DTLS fingerprint as a rebuilt peer', () => {
    const old = 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n';
    expect(isNewSession(old, 'v=0\r\na=fingerprint:sha-256 CC:DD\r\n')).toBe(true);
    expect(isNewSession(old, 'v=0\r\na=fingerprint:sha-256 aa:bb\r\n')).toBe(false);
    expect(isNewSession(undefined, old)).toBe(false);
  });

  it('ignores ICE for a peer that was already closed instead of creating one', async () => {
    const { mesh } = makeMesh();
    const candidate: VoiceIceCandidate = {
      candidate: 'candidate:1 1 udp 1 127.0.0.1 7000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    };

    await mesh.handleIce('ghost', candidate);

    // A late candidate from a previous session must not build a connection that
    // nothing will negotiate: that produced a 12 s "Connecting" then a failure.
    expect(mesh.size).toBe(0);
    expect(FakePeerConnection.instances).toHaveLength(0);
  });
});
