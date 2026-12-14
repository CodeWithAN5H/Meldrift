import type { VoiceIceCandidate } from '@shared/protocol';
import { candidateInit, levelFromRms, type RemoteMonitor, type VoiceConnectionState } from './model';

/* --------------------------------------------------------------------------
   WebRTC voice mesh

   One RTCPeerConnection per remote participant, Opus audio, DTLS-SRTP. The
   browser (WebView2's Chromium) owns echo cancellation, noise suppression,
   gain control, jitter buffering and Opus, which is why voice runs in the
   WebView rather than in Rust: it is the mature, maintained WebRTC stack and
   it costs no extra runtime.

   Offer direction is deterministic: the participant who joins later offers to
   everyone already in the channel. The existing participants answer. That
   removes glare entirely without a perfect-negotiation implementation, and it
   makes re-joining idempotent because a duplicate participant is replaced
   before any peer is created.
   -------------------------------------------------------------------------- */

export type OutgoingVoiceSignal =
  | { t: 'voice.offer'; to: string; sdp: string }
  | { t: 'voice.answer'; to: string; sdp: string }
  | { t: 'voice.ice'; to: string; candidate: VoiceIceCandidate };

export interface MeshDeps {
  iceServers: RTCIceServer[];
  localStream: () => MediaStream | null;
  /** Camera track is optional and never captured by the mesh itself. */
  localCameraTrack?: () => MediaStreamTrack | null;
  send: (event: OutgoingVoiceSignal) => void;
  onPeerState: (userId: string, state: VoiceConnectionState) => void;
  onRemoteLevel: (userId: string, level: number) => void;
  /** Video arrives on the existing peer connection, never a second one. */
  onRemoteVideo?: (userId: string, stream: MediaStream | null) => void;
  onAudioError: (message: string) => void;
  /** Optional: how long the media path took to connect, for diagnostics. */
  onPeerConnected?: (userId: string, ms: number) => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  createAudioElement?: () => HTMLAudioElement;
  attachAudio?: (audio: HTMLAudioElement) => void;
  createMonitor?: (stream: MediaStream) => RemoteMonitor;
}

interface Peer {
  userId: string;
  pc: RTCPeerConnection;
  /** True for the participant who joined later and therefore creates offers. */
  offerer: boolean;
  audio: HTMLAudioElement | null;
  monitor: RemoteMonitor | null;
  pending: RTCIceCandidateInit[];
  remoteSet: boolean;
  /** An offer has already been sent; a duplicate join must not renegotiate. */
  offered: boolean;
  state: VoiceConnectionState;
  restarting: boolean;
  restartTimer: ReturnType<typeof setTimeout> | null;
  /** Bounds how long "Connecting" may last before the peer is rebuilt. */
  connectTimer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
}

const MONITOR_INTERVAL_MS = 120;
const MAX_OPUS_BITRATE = 48_000;
/**
 * A join that never reaches `connected` must not sit on "Connecting" forever.
 * After this long the peer is rebuilt (fresh ICE) once, then reported as failed
 * with a retry path, which is what a leave/rejoin cycle needs.
 */
export const VOICE_CONNECT_TIMEOUT_MS = 12_000;
/** A brief `disconnected` blip may heal itself; only then rebuild the peer. */
const DISCONNECT_GRACE_MS = 3_500;
/** Rebuild backoff base; capped at 15 s so recovery never gives up. */
const REBUILD_BASE_MS = 400;
/** Rebuilds in a row before the user is told the call is not recovering. */
const PERSISTENT_FAILURE_ATTEMPTS = 3;

function fingerprintOf(sdp: string | undefined): string | null {
  if (!sdp) return null;
  const match = /^a=fingerprint:(.+)$/im.exec(sdp);
  return match ? match[1].trim().toLowerCase() : null;
}

/** True when an incoming offer belongs to a rebuilt peer, not a renegotiation. */
export function isNewSession(currentRemote: string | undefined, offer: string): boolean {
  const before = fingerprintOf(currentRemote);
  const after = fingerprintOf(offer);
  return Boolean(before && after && before !== after);
}

let sharedContext: AudioContext | null = null;

function audioContext(): AudioContext {
  if (!sharedContext) {
    const Ctor: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedContext = new Ctor({ latencyHint: 'interactive' });
  }
  if (sharedContext.state === 'suspended') void sharedContext.resume();
  return sharedContext;
}

/** Default remote-speech detector: the level of the audio we actually receive. */
function defaultMonitor(stream: MediaStream): RemoteMonitor {
  const context = audioContext();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.55;
  source.connect(analyser);
  const buffer = new Uint8Array(analyser.fftSize);
  return {
    level() {
      analyser.getByteTimeDomainData(buffer);
      let sum = 0;
      for (let index = 0; index < buffer.length; index += 1) {
        const value = (buffer[index] - 128) / 128;
        sum += value * value;
      }
      return levelFromRms(Math.sqrt(sum / buffer.length));
    },
    close() {
      source.disconnect();
      analyser.disconnect();
    },
  };
}

export class VoiceMesh {
  private peers = new Map<string, Peer>();
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private deafened = false;
  private volume = 1;
  private sinkDeviceId = 'default';

  constructor(private readonly deps: MeshDeps) {}

  get size(): number {
    return this.peers.size;
  }

  get connectionStates(): VoiceConnectionState[] {
    return [...this.peers.values()].map((peer) => peer.state);
  }

  has(userId: string): boolean {
    return this.peers.has(userId);
  }

  async offerTo(userId: string): Promise<void> {
    const peer = this.ensurePeer(userId, true);
    if (peer.remoteSet || peer.offered) return;
    try {
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      await this.tune(peer);
      const sdp = peer.pc.localDescription?.sdp ?? offer.sdp ?? '';
      if (sdp) {
        this.deps.send({ t: 'voice.offer', to: userId, sdp });
        peer.offered = true;
      }
    } catch {
      this.fail(peer, 'The voice offer could not be created');
    }
  }

  async handleOffer(from: string, sdp: string): Promise<void> {
    const existing = this.peers.get(from);
    // A new offer for a peer that is not healthy is a NEW session, not a
    // renegotiation: reusing the old RTCPeerConnection is what left a rejoin
    // stuck on "Connecting", because its remote description already belonged
    // to the previous join. Only a connected peer may receive a valid
    // ICE-restart offer in place.
    if (
      existing &&
      (existing.state === 'failed' ||
        (existing.remoteSet && existing.state !== 'connected') ||
        // A different DTLS fingerprint means the other side rebuilt its peer
        // (it reconnected to the server). Applying that offer to the old,
        // still-"connected" peer fails and left the whole room stuck on
        // "Reconnecting" until everyone rejoined.
        isNewSession(existing.pc.remoteDescription?.sdp, sdp))
    ) {
      this.closePeer(from);
    }
    const peer = this.ensurePeer(from, false);
    try {
      await peer.pc.setRemoteDescription({ type: 'offer', sdp });
      peer.remoteSet = true;
      await this.flush(peer);
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      await this.tune(peer);
      const localSdp = peer.pc.localDescription?.sdp ?? answer.sdp ?? '';
      if (localSdp) this.deps.send({ t: 'voice.answer', to: from, sdp: localSdp });
    } catch {
      this.fail(peer, 'The voice answer could not be created');
    }
  }

  async handleAnswer(from: string, sdp: string): Promise<void> {
    const peer = this.peers.get(from);
    if (!peer) return;
    // A late or duplicate answer for an offer we no longer have pending is
    // harmless; applying it would throw and mark a healthy peer failed.
    if (peer.pc.signalingState !== 'have-local-offer') return;
    try {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp });
      peer.remoteSet = true;
      await this.flush(peer);
    } catch {
      this.fail(peer, 'The voice answer was rejected');
    }
  }

  async handleIce(from: string, candidate: VoiceIceCandidate): Promise<void> {
    // A candidate can arrive after a leave/rejoin closed the peer. Creating a
    // peer for it would build a connection that nothing will ever negotiate:
    // it would sit on "Connecting" until the timeout and then report a failure
    // for a session the user already left. Ignore it instead.
    const peer = this.peers.get(from);
    if (!peer) return;
    const init = candidateInit(candidate);
    if (!peer.remoteSet) {
      peer.pending.push(init);
      return;
    }
    try {
      await peer.pc.addIceCandidate(init);
    } catch {
      // A candidate that belongs to an abandoned negotiation is not fatal.
    }
  }

  replaceTrack(track: MediaStreamTrack | null): void {
    for (const peer of this.peers.values()) {
      const sender = this.audioSender(peer.pc);
      if (sender) void sender.replaceTrack(track).catch(() => undefined);
    }
  }

  /**
   * Finds the microphone sender even when its current track is null. Looking at
   * `sender.track.kind` fails after a lock suspension replaces the track with
   * null, which would leave the microphone permanently detached on resume.
   */
  private audioSender(pc: RTCPeerConnection): RTCRtpSender | null {
    const transceivers = pc.getTransceivers?.() ?? [];
    const audio = transceivers.find((item) => item.receiver.track?.kind === 'audio');
    if (audio) return audio.sender;
    return pc.getSenders().find((item) => item.track?.kind === 'audio') ?? null;
  }

  /**
   * Applies the opt-in camera track to every already-negotiated video
   * transceiver. Passing null disables the camera without renegotiating the
   * peer or touching microphone audio, streaming or control.
   */
  replaceCameraTrack(track: MediaStreamTrack | null): void {
    for (const peer of this.peers.values()) {
      const sender = this.videoSender(peer.pc);
      if (!sender) continue;
      void sender.replaceTrack(track).catch(() => undefined);
      if (track) void this.tuneCamera(sender);
    }
  }

  setDeafened(deafened: boolean): void {
    this.deafened = deafened;
    for (const peer of this.peers.values()) {
      if (peer.audio) peer.audio.muted = deafened;
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    for (const peer of this.peers.values()) {
      if (peer.audio) peer.audio.volume = this.volume;
    }
  }

  setSinkDevice(deviceId: string): void {
    this.sinkDeviceId = deviceId;
    for (const peer of this.peers.values()) {
      if (peer.audio) void this.applySink(peer.audio);
    }
  }

  closePeer(userId: string): void {
    const peer = this.peers.get(userId);
    if (!peer) return;
    this.peers.delete(userId);
    if (peer.restartTimer) clearTimeout(peer.restartTimer);
    if (peer.connectTimer) clearTimeout(peer.connectTimer);
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = null;
    try {
      peer.pc.close();
    } catch {
      // Already closed.
    }
    peer.monitor?.close();
    if (peer.audio) {
      peer.audio.srcObject = null;
      peer.audio.remove();
    }
    this.deps.onRemoteVideo?.(userId, null);
    if (this.peers.size === 0) this.stopMonitor();
  }

  closeAll(): void {
    for (const userId of [...this.peers.keys()]) this.closePeer(userId);
  }

  /**
   * Drops peers that are no longer in the server's roster. A reconnect can
   * replace the whole roster while peers from the old socket are still open;
   * those must not keep an audio element, monitor and connection alive.
   */
  retain(userIds: Iterable<string>): void {
    const keep = new Set(userIds);
    for (const userId of [...this.peers.keys()]) {
      if (!keep.has(userId)) this.closePeer(userId);
    }
  }

  /**
   * Forces a fresh negotiation for one participant. Used when the roster says
   * someone rejoined: their media session is new, so the old peer is unusable.
   */
  resetPeer(userId: string): void {
    this.failures.delete(userId);
    this.closePeer(userId);
  }

  /** Re-offers to a peer whose negotiation timed out, if it is still listed. */
  async retry(userId: string): Promise<void> {
    const peer = this.peers.get(userId);
    if (peer && peer.state === 'connected') return;
    this.closePeer(userId);
    await this.offerTo(userId);
  }

  /* ---- internals ------------------------------------------------------- */

  private ensurePeer(userId: string, offerer: boolean): Peer {
    const existing = this.peers.get(userId);
    if (existing) return existing;

    const create = this.deps.createPeerConnection;
    const pc = create
      ? create({ iceServers: this.deps.iceServers })
      : new RTCPeerConnection({ iceServers: this.deps.iceServers, bundlePolicy: 'max-bundle' });

    const stream = this.deps.localStream();
    const track = stream?.getAudioTracks()[0] ?? null;
    if (track) {
      pc.addTrack(track, stream ?? new MediaStream([track]));
    } else {
      // While Windows is locked the microphone is stopped, but the voice
      // membership stays connected. Reserve the audio m-line so resuming the
      // microphone replaces a track instead of needing a renegotiation.
      pc.addTransceiver?.('audio', { direction: 'sendrecv' });
    }

    // Reserve the camera m-line once, before the first offer. Replacing the
    // sender track later needs no renegotiation, so toggling camera cannot
    // disturb audio or an active screen stream.
    const videoTransceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
    const cameraTrack = this.deps.localCameraTrack?.() ?? null;
    if (cameraTrack) {
      void videoTransceiver.sender.replaceTrack(cameraTrack).catch(() => undefined);
      void this.tuneCamera(videoTransceiver.sender);
    }

    const peer: Peer = {
      userId,
      pc,
      offerer,
      audio: null,
      monitor: null,
      pending: [],
      remoteSet: false,
      offered: false,
      state: 'new',
      restarting: false,
      restartTimer: null,
      connectTimer: null,
      createdAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    this.peers.set(userId, peer);
    this.startConnectTimer(peer);

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const candidate: VoiceIceCandidate = {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
        usernameFragment: event.candidate.usernameFragment,
      };
      this.deps.send({ t: 'voice.ice', to: userId, candidate });
    };

    pc.ontrack = (event) => {
      if (event.track.kind === 'video') {
        const remote = event.streams[0] ?? new MediaStream([event.track]);
        this.deps.onRemoteVideo?.(userId, remote);
        event.track.addEventListener('ended', () => this.deps.onRemoteVideo?.(userId, null), {
          once: true,
        });
        return;
      }
      const remote = event.streams[0] ?? new MediaStream([event.track]);
      this.attachRemote(peer, remote);
    };

    pc.onconnectionstatechange = () => {
      const state = this.mapConnectionState(pc.connectionState);
      peer.state = state;
      this.deps.onPeerState(userId, state);
      if (state === 'connected') {
        this.failures.delete(userId);
        if (peer.connectTimer) clearTimeout(peer.connectTimer);
        peer.connectTimer = null;
        if (peer.restartTimer) clearTimeout(peer.restartTimer);
        peer.restartTimer = null;
        peer.restarting = false;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.deps.onPeerConnected?.(userId, Math.max(0, Math.round(now - peer.createdAt)));
      }
      // `failed` is final, `disconnected` may heal on its own: give that blip a
      // few seconds, then rebuild the connection instead of leaving the call
      // silent on "Reconnecting" until someone leaves and rejoins.
      if (state === 'failed') {
        this.scheduleRebuild(peer, 0, 'Voice could not reconnect. Leave and rejoin the voice channel.');
      } else if (state === 'reconnecting') {
        this.scheduleRebuild(
          peer,
          DISCONNECT_GRACE_MS,
          'Voice could not reconnect. Leave and rejoin the voice channel.',
        );
      }
    };

    this.startMonitor();
    return peer;
  }

  private attachRemote(peer: Peer, stream: MediaStream): void {
    if (peer.audio) {
      peer.audio.srcObject = stream;
      return;
    }
    const create = this.deps.createAudioElement ?? (() => new Audio());
    const audio = create();
    audio.autoplay = true;
    audio.srcObject = stream;
    audio.muted = this.deafened;
    audio.volume = this.volume;
    (this.deps.attachAudio ?? ((element) => document.body.appendChild(element)))(audio);
    peer.audio = audio;
    void this.applySink(audio);
    void audio.play().catch(() => undefined);

    const monitor = (this.deps.createMonitor ?? defaultMonitor)(stream);
    peer.monitor = monitor;
  }

  private async applySink(audio: HTMLAudioElement): Promise<void> {
    if (this.sinkDeviceId === 'default') return;
    const target = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof target.setSinkId !== 'function') return;
    try {
      await target.setSinkId(this.sinkDeviceId);
    } catch {
      this.deps.onAudioError('That speaker is no longer available. Using the system default.');
      this.sinkDeviceId = 'default';
    }
  }

  private async flush(peer: Peer): Promise<void> {
    const queued = peer.pending;
    peer.pending = [];
    for (const candidate of queued) {
      try {
        await peer.pc.addIceCandidate(candidate);
      } catch {
        // Stale candidate from a previous negotiation.
      }
    }
  }

  /** Opus is speech: ~48 kbps is transparent enough and DTX saves idle bandwidth. */
  private async tune(peer: Peer): Promise<void> {
    try {
      const sender = peer.pc.getSenders().find((item) => item.track?.kind === 'audio');
      if (!sender) return;
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      for (const encoding of params.encodings) {
        encoding.maxBitrate = MAX_OPUS_BITRATE;
        (encoding as RTCRtpEncodingParameters & { dtx?: boolean }).dtx = true;
      }
      await sender.setParameters(params);
    } catch {
      // Not all WebRTC implementations expose mutable sender parameters.
    }
  }

  private videoSender(pc: RTCPeerConnection): RTCRtpSender | null {
    const transceiver = pc
      .getTransceivers()
      .find((item) => item.receiver.track.kind === 'video' || item.sender.track?.kind === 'video');
    if (transceiver) return transceiver.sender;
    return pc.getSenders().find((item) => item.track?.kind === 'video') ?? null;
  }

  /** Camera is motion video: cap it below game-stream quality. */
  private async tuneCamera(sender: RTCRtpSender): Promise<void> {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      for (const encoding of params.encodings) {
        encoding.maxBitrate = 900_000;
        encoding.maxFramerate = 30;
        (encoding as RTCRtpEncodingParameters & { scaleResolutionDownBy?: number }).scaleResolutionDownBy = 1;
      }
      await sender.setParameters(params);
    } catch {
      // Sender parameters are advisory; capture still works without them.
    }
  }

  /** Failed rebuild attempts for a peer; cleared when it connects or resets. */
  private failures = new Map<string, number>();

  /**
   * Stops a broken media path from ending the call. Any failed negotiation or
   * failed connection drops the peer and sends a fresh offer with a new DTLS
   * fingerprint, so the other side accepts it as a new session too.
   *
   * An ICE-restart offer on the existing connection was not enough here: when
   * the answering side had already reached `failed` it rebuilt its own
   * connection, and the offerer rejected the answer with that new fingerprint.
   * One network blip after minutes of talking therefore left both sides on
   * "Reconnecting" until someone left and rejoined. Retries back off and never
   * stop on their own while the call is open.
   */
  private scheduleRebuild(peer: Peer, graceMs: number, message: string): void {
    if (!peer.offerer || peer.restarting) return;
    peer.restarting = true;
    const failures = this.failures.get(peer.userId) ?? 0;
    const backoff = Math.min(15_000, REBUILD_BASE_MS * 2 ** Math.min(failures, 5));
    const delay = Math.max(graceMs, backoff) + Math.random() * 300;
    peer.restartTimer = setTimeout(() => {
      peer.restartTimer = null;
      peer.restarting = false;
      if (this.peers.get(peer.userId) !== peer) return;
      if (peer.pc.connectionState === 'connected') return;
      if (!this.deps.localStream()) return;
      const count = failures + 1;
      this.failures.set(peer.userId, count);
      // The first attempts stay quiet: a short blip should recover without
      // noise. A call that is still broken after several attempts tells the
      // user what is wrong, then keeps retrying in the background.
      if (count === PERSISTENT_FAILURE_ATTEMPTS) this.deps.onAudioError(message);
      this.closePeer(peer.userId);
      void this.offerTo(peer.userId);
    }, delay);
  }

  private fail(peer: Peer, message: string): void {
    peer.state = 'failed';
    if (peer.connectTimer) clearTimeout(peer.connectTimer);
    peer.connectTimer = null;
    this.deps.onPeerState(peer.userId, 'failed');
    // Only the side that offers rebuilds, so both sides never offer at once;
    // the other side accepts the fresh offer as a new session.
    this.scheduleRebuild(peer, 0, message);
  }

  /**
   * One negotiation window per peer. On expiry the offering side reports the
   * reconnecting state and tries a fresh connection; the call keeps retrying
   * instead of ending on "Connecting".
   */
  private startConnectTimer(peer: Peer): void {
    if (peer.connectTimer) clearTimeout(peer.connectTimer);
    peer.connectTimer = setTimeout(() => {
      peer.connectTimer = null;
      if (this.peers.get(peer.userId) !== peer) return;
      if (peer.state === 'connected') return;
      // Only the offering side rebuilds. If both sides re-offered at the same
      // moment, the offers collided and the call ended in "Leave and rejoin".
      if (!peer.offerer) return;
      if (!this.deps.localStream()) {
        this.deps.onAudioError('The microphone stopped, so voice could not reconnect.');
        return;
      }
      this.deps.onPeerState(peer.userId, 'failed');
      this.failures.set(peer.userId, (this.failures.get(peer.userId) ?? 0) + 1);
      this.closePeer(peer.userId);
      void this.offerTo(peer.userId);
    }, VOICE_CONNECT_TIMEOUT_MS);
  }

  private mapConnectionState(state: RTCPeerConnectionState): VoiceConnectionState {
    switch (state) {
      case 'connected':
        return 'connected';
      case 'connecting':
        return 'connecting';
      case 'disconnected':
        return 'reconnecting';
      case 'failed':
        return 'failed';
      case 'closed':
        return 'failed';
      default:
        return 'new';
    }
  }

  private startMonitor(): void {
    if (this.monitorTimer) return;
    this.monitorTimer = setInterval(() => {
      for (const peer of this.peers.values()) {
        if (!peer.monitor) continue;
        this.deps.onRemoteLevel(peer.userId, peer.monitor.level());
      }
    }, MONITOR_INTERVAL_MS);
  }

  private stopMonitor(): void {
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.monitorTimer = null;
  }
}
