import { create } from 'zustand';
import type {
  ClientEvent,
  ServerEvent,
  StreamMode,
  StreamParticipantView,
  StreamPreset,
  StreamSessionView,
} from '@shared/protocol';
import { STREAM_MAX_VIEWERS } from '@shared/protocol';
import { getVoiceTransport } from '@/lib/voice/transport';
import { toIceServers } from '@/lib/voice/model';
import { useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { lockGuardMessage, useSessionLock } from '@/state/sessionLock';
import {
  adaptEncoding,
  describeCaptureError,
  displayCaptureConstraints,
  initialEncodeState,
  isCaptureCancelled,
  modeLabel,
  nextPlayoutDelay,
  systemAudioTrack,
  ownAudioExcluded,
  type CaptureCeiling,
  type EncodeState,
  type ReceiverStatsSummary,
  type StreamQualityReason,
} from '@/lib/stream/model';
import { diagnostics } from '@/lib/diagnostics';
import {
  StreamHostSession,
  StreamViewerSession,
  type VideoConnectionState,
} from '@/lib/stream/session';

/* --------------------------------------------------------------------------
   Room game streaming.

   The host captures through WebView2's getDisplayMedia (Windows Graphics
   Capture behind the scenes), then offers one video-only WebRTC connection to
   each viewer. Voice has separate peer connections in state/voiceRoom.ts, so
   starting or stopping video can never renegotiate or tear down audio.

   Capture is user-initiated and only runs while the host is in the room. A
   track that ends (window closed, user presses the browser's Stop sharing)
   clears the stream instead of showing a frozen frame.
   -------------------------------------------------------------------------- */

export type HostPhase = 'idle' | 'starting' | 'live' | 'paused' | 'error';
export type ViewerPhase = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error';

/** Enough state to offer an explicit restart, never an automatic one. */
export interface PausedShare {
  roomId: string;
  mode: StreamMode;
  preset: StreamPreset;
}

export interface HostRuntime {
  bitrateKbps: number;
  fps: number;
  width: number | null;
  height: number | null;
  /** Measured time packets wait in the host's send queue, in ms. */
  sendDelayMs: number | null;
  encoder: string | null;
  codec: string | null;
  quality: StreamQualityReason;
}

export interface ViewerRuntime {
  bitrateKbps: number;
  fps: number;
  width: number | null;
  height: number | null;
  dropped: number;
  /** Measured time a frame waits in the viewer's jitter buffer, in ms. */
  jitterBufferMs: number | null;
  codec: string | null;
  decoder: string | null;
}

export interface StreamRoomState {
  roomId: string | null;
  session: StreamSessionView | null;
  hosting: boolean;
  watching: boolean;
  hostPhase: HostPhase;
  viewerPhase: ViewerPhase;
  pausedShare: PausedShare | null;
  mode: StreamMode;
  preset: StreamPreset;
  error: string | null;
  notice: string | null;
  previewStream: MediaStream | null;
  remoteStream: MediaStream | null;
  captureLabel: string | null;
  /** True when this host's capture actually carried a Windows system-audio track. */
  hasSystemAudio: boolean;
  /** True when this viewer's stream includes the host's system audio. */
  hasRemoteAudio: boolean;
  /** Local-only mute for the shared audio; never mutes the microphone. */
  systemAudioMuted: boolean;
  setSystemAudioMuted: (muted: boolean) => void;
  viewers: StreamParticipantView[];
  hostRuntime: HostRuntime | null;
  viewerRuntime: ViewerRuntime | null;
  startHosting: (input: { roomId: string; mode: StreamMode; preset: StreamPreset }) => Promise<boolean>;
  switchSource: (input: { roomId: string; mode: StreamMode; preset: StreamPreset }) => Promise<boolean>;
  stopHosting: (reason?: string) => void;
  /** Stops capture without notifying viewers twice; keeps restart parameters. */
  suspendForLock: (reason: string) => void;
  /** Explicit user action only. Never called by unlock handling. */
  resumePausedShare: () => Promise<boolean>;
  watch: () => void;
  unwatch: () => void;
  setPreset: (preset: StreamPreset) => void;
  enterRoom: (roomId: string) => void;
  leaveRoom: () => void;
  sync: () => void;
  handleEvent: (event: ServerEvent) => void;
  onConnection: (status: 'connecting' | 'online' | 'reconnecting' | 'offline') => void;
  reset: () => void;
}

let hostSession: StreamHostSession | null = null;
let viewerSession: StreamViewerSession | null = null;
let captureStream: MediaStream | null = null;
let captureTrack: MediaStreamTrack | null = null;
let captureAudio: MediaStreamTrack | null = null;
let audioEndedHandler: (() => void) | null = null;
let hostGeneration = 0;
/** Adaptive low-latency playout buffer for this viewer connection. */
let viewerPlayoutMs = 20;
let stoppingCapture = false;
let encodeState: EncodeState = initialEncodeState('auto', { maxHeight: 720, maxFps: 30 });
let hostStartTimer: ReturnType<typeof setTimeout> | null = null;
let viewerStartTimer: ReturnType<typeof setTimeout> | null = null;
let hostStatsTimer: ReturnType<typeof setInterval> | null = null;
let viewerStatsTimer: ReturnType<typeof setInterval> | null = null;
let pendingRewatch = false;
let lastViewerBytes = 0;
let lastViewerSampleAt = 0;
let lastViewerDropped = 0;
let remoteAudioEndedHandler: (() => void) | null = null;
let trackEndedHandler: (() => void) | null = null;
/** Last upload estimate WebRTC measured, so a preset switch starts under it. */
let lastAvailableKbps: number | null = null;

function ceiling(): CaptureCeiling {
  const settings = useWorkspace.getState().settings;
  return { maxHeight: settings.streamHeight, maxFps: settings.streamFps };
}

function send(event: ClientEvent): boolean {
  return getVoiceTransport()?.send(event) ?? false;
}

function streamEvent(event: {
  t: 'stream.stop' | 'stream.watch' | 'stream.unwatch' | 'stream.sync';
  roomId: string;
}): boolean {
  return send(event);
}

function clearTimers(): void {
  if (hostStartTimer) clearTimeout(hostStartTimer);
  if (viewerStartTimer) clearTimeout(viewerStartTimer);
  if (hostStatsTimer) clearInterval(hostStatsTimer);
  if (viewerStatsTimer) clearInterval(viewerStatsTimer);
  hostStartTimer = null;
  viewerStartTimer = null;
  hostStatsTimer = null;
  viewerStatsTimer = null;
}

function detachTrack(): void {
  if (captureTrack && trackEndedHandler) {
    captureTrack.removeEventListener('ended', trackEndedHandler);
  }
  trackEndedHandler = null;
}

function stopCaptureStream(): void {
  detachTrack();
  if (captureAudio && audioEndedHandler) {
    captureAudio.removeEventListener('ended', audioEndedHandler);
  }
  audioEndedHandler = null;
  if (captureStream) {
    captureStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Already stopped.
      }
    });
  }
  captureStream = null;
  captureTrack = null;
  captureAudio = null;
}

function closeViewerSession(): void {
  remoteAudioEndedHandler?.();
  remoteAudioEndedHandler = null;
  viewerSession?.close();
  viewerSession = null;
  lastViewerDropped = 0;
  if (viewerStatsTimer) clearInterval(viewerStatsTimer);
  viewerStatsTimer = null;
  if (viewerStartTimer) clearTimeout(viewerStartTimer);
  viewerStartTimer = null;
  lastViewerBytes = 0;
  lastViewerSampleAt = 0;
}

function hostFailure(message: string): void {
  // Sharing can fail before there is a stage to show `error` on (the server
  // refused the stream, or it never confirmed it). Without this toast the
  // dialog just closed and nothing said why.
  useUi.getState().pushToast(message, 'error');
  hostGeneration += 1;
  lastAvailableKbps = null;
  clearTimers();
  hostSession?.closeAll();
  hostSession = null;
  stoppingCapture = true;
  stopCaptureStream();
  stoppingCapture = false;
  useStreamRoom.setState({
    hosting: false,
    hostPhase: 'error',
    error: message,
    previewStream: null,
    captureLabel: null,
    hasSystemAudio: false,
    systemAudioMuted: false,
    hostRuntime: null,
    session: null,
    viewers: [],
    pausedShare: null,
  });
}

function teardownHost(options: { notifyServer: boolean; reason?: string }): void {
  hostGeneration += 1;
  const state = useStreamRoom.getState();
  clearTimers();
  hostSession?.closeAll();
  hostSession = null;
  stoppingCapture = true;
  stopCaptureStream();
  stoppingCapture = false;
  lastAvailableKbps = null;
  if (options.notifyServer && state.roomId) {
    streamEvent({ t: 'stream.stop', roomId: state.roomId });
  }
  useStreamRoom.setState({
    hosting: false,
    hostPhase: options.reason ? 'error' : 'idle',
    error: options.reason ?? null,
    previewStream: null,
    remoteStream: null,
    captureLabel: null,
    hostRuntime: null,
    session: null,
    viewers: [],
    watching: false,
    viewerPhase: 'idle',
    hasSystemAudio: false,
    hasRemoteAudio: false,
    systemAudioMuted: false,
    pausedShare: null,
  });
}

function failViewer(message: string): void {
  const state = useStreamRoom.getState();
  if (state.roomId) streamEvent({ t: 'stream.unwatch', roomId: state.roomId });
  closeViewerSession();
  pendingRewatch = false;
  useStreamRoom.setState({
    watching: false,
    viewerPhase: 'error',
    viewerRuntime: null,
    remoteStream: null,
    error: message,
  });
}

async function captureDisplay(mode: StreamMode): Promise<MediaStream> {
  const includeSystemAudio = useWorkspace.getState().settings.shareSystemAudio;
  // Capture always runs at the Settings ceiling, never at the preset's size: the
  // encoder scales and rate-limits per viewer, so a preset switch is instant.
  const constraints = displayCaptureConstraints(mode, ceiling(), { includeSystemAudio });
  const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  if (stream.getVideoTracks().length === 0) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('The selected source did not provide a video track.');
  }
  return stream;
}

/**
 * Second attempt to keep voice chat out of the shared desktop audio, for a
 * runtime that ignored the constraint at capture time but accepts it on the
 * live track. If it still is not applied, the host is told rather than letting
 * viewers silently hear the call echoed back through the stream.
 */
async function excludeOwnAudio(track: MediaStreamTrack): Promise<void> {
  try {
    await track.applyConstraints({
      ...track.getConstraints(),
      restrictOwnAudio: true,
    } as MediaTrackConstraints);
  } catch {
    // Reported below from the track's actual settings.
  }
  if (track !== captureAudio || ownAudioExcluded(track)) return;
  useUi
    .getState()
    .pushToast(
      'This version of WebView2 cannot keep voice chat out of shared desktop audio, so viewers may hear the call. Turn stream audio off or update WebView2.',
      'info',
    );
}

function applyHostTrack(stream: MediaStream, mode: StreamMode, preset: StreamPreset): void {
  const track = stream.getVideoTracks()[0];
  // `motion` tells the encoder this is gameplay, not a slide: it prefers frame
  // rate and low latency over still-image sharpness.
  try {
    track.contentHint = 'motion';
  } catch {
    // contentHint is advisory.
  }
  captureStream = stream;
  captureTrack = track;
  captureAudio = systemAudioTrack(stream);
  if (captureAudio) {
    // The loopback follows the default output device; if Windows moves or
    // removes it the track ends, which is reported instead of pretending to
    // still send audio.
    audioEndedHandler = () => {
      if (stoppingCapture) return;
      captureAudio = null;
      useStreamRoom.setState({ hasSystemAudio: false });
      useUi
        .getState()
        .pushToast('System audio stopped — the output device changed or was disconnected.', 'info');
    };
    captureAudio.addEventListener('ended', audioEndedHandler);
    if (!ownAudioExcluded(captureAudio)) {
      void excludeOwnAudio(captureAudio);
    }
  }
  // Windows puts a "share system audio" box in its picker and leaves it
  // unchecked. The desktop app asks Chromium to tick it
  // (--system-audio-capture-default_checked). When the runtime still returns
  // video only, say so once instead of letting viewers wonder why the game is
  // silent.
  if (
    mode === 'desktop' &&
    !captureAudio &&
    useWorkspace.getState().settings.shareSystemAudio
  ) {
    useUi
      .getState()
      .pushToast(
        'Windows did not share the desktop sound, so viewers will not hear the game. Share the display again and turn on "Share system audio" in the Windows picker.',
        'info',
      );
  }
  stoppingCapture = false;
  trackEndedHandler = () => {
    if (stoppingCapture) return;
    const state = useStreamRoom.getState();
    if (!state.hosting) return;
    teardownHost({ notifyServer: true, reason: 'The shared window or display closed, so streaming stopped.' });
  };
  track.addEventListener('ended', trackEndedHandler);
  const settings = track.getSettings();
  useStreamRoom.setState({
    mode,
    preset,
    previewStream: stream,
    captureLabel: track.label || modeLabel(mode),
    hasSystemAudio: Boolean(captureAudio),
    systemAudioMuted: false,
    hostRuntime: {
      bitrateKbps: 0,
      fps: settings.frameRate ?? 0,
      width: settings.width ?? null,
      height: settings.height ?? null,
      sendDelayMs: null,
      encoder: null,
      codec: null,
      quality: 'unknown',
    },
  });
}

function startHostStats(): void {
  if (hostStatsTimer) clearInterval(hostStatsTimer);
  hostStatsTimer = setInterval(() => {
    const state = useStreamRoom.getState();
    if (!hostSession || !state.hosting) return;
    void hostSession.collectStats().then(async (stats) => {
      if (!hostSession || !useStreamRoom.getState().hosting) return;
      if (stats.sample.availableOutgoingKbps !== undefined) {
        lastAvailableKbps = stats.sample.availableOutgoingKbps;
      }
      const analysis = adaptEncoding(
        encodeState,
        stats.sample,
        useStreamRoom.getState().preset,
        ceiling(),
        hostSession.viewerCount,
      );
      encodeState = analysis.state;
      await hostSession.applyEncoding(encodeState, useStreamRoom.getState().preset);
      diagnostics.record('video.fps', stats.framesPerSecond ?? 0);
      diagnostics.record('video.bitrate', stats.bitrateKbps);
      if (stats.sendDelayMs !== null) diagnostics.record('video.sendDelay', stats.sendDelayMs);
      useStreamRoom.setState({
        hostRuntime: {
          bitrateKbps: stats.bitrateKbps,
          fps: stats.framesPerSecond ?? 0,
          width: stats.frameWidth,
          height: stats.frameHeight,
          sendDelayMs: stats.sendDelayMs,
          encoder: stats.encoder,
          codec: stats.codec,
          quality: stats.quality,
        },
      });
    });
  }, 2000);
}

function startViewerStats(): void {
  if (viewerStatsTimer) clearInterval(viewerStatsTimer);
  viewerStatsTimer = setInterval(() => {
    if (!viewerSession) return;
    void viewerSession.collectStats().then((stats: ReceiverStatsSummary | null) => {
      if (!stats || !viewerSession) return;
      const now = performance.now();
      const elapsed = lastViewerSampleAt ? (now - lastViewerSampleAt) / 1000 : 2;
      const deltaBytes = Math.max(0, stats.bytesReceived - lastViewerBytes);
      lastViewerBytes = stats.bytesReceived;
      lastViewerSampleAt = now;
      diagnostics.record('video.fps', stats.framesPerSecond ?? 0);
      diagnostics.record('video.bitrate', elapsed > 0 ? Math.round((deltaBytes * 8) / elapsed / 1000) : 0);
      diagnostics.record('video.jitter', stats.jitterMs);
      diagnostics.record('video.dropped', stats.framesDropped);
      if (stats.jitterBufferMs !== null) {
        diagnostics.record('video.jitterBuffer', Math.round(stats.jitterBufferMs));
      }
      // Adapt the playout buffer instead of pinning it to zero: zero is the
      // lowest latency but stutters as soon as a packet is late.
      const droppedDelta = Math.max(0, stats.framesDropped - lastViewerDropped);
      lastViewerDropped = stats.framesDropped;
      const nextPlayout = nextPlayoutDelay(viewerPlayoutMs, {
        jitterMs: stats.jitterMs,
        droppedFrames: droppedDelta,
      });
      if (nextPlayout !== viewerPlayoutMs) {
        viewerPlayoutMs = nextPlayout;
        viewerSession?.setPlayoutDelay(nextPlayout);
      }
      useStreamRoom.setState({
        viewerRuntime: {
          bitrateKbps: elapsed > 0 ? Math.round((deltaBytes * 8) / elapsed / 1000) : 0,
          fps: stats.framesPerSecond ?? 0,
          width: stats.frameWidth,
          height: stats.frameHeight,
          dropped: stats.framesDropped,
          jitterBufferMs: stats.jitterBufferMs,
          codec: stats.codec,
          decoder: stats.decoder,
        },
      });
    });
  }, 2000);
}

export const useStreamRoom = create<StreamRoomState>((set, get) => ({
  roomId: null,
  session: null,
  hosting: false,
  watching: false,
  hostPhase: 'idle',
  viewerPhase: 'idle',
  pausedShare: null,
  mode: 'window',
  preset: 'auto',
  error: null,
  notice: null,
  previewStream: null,
  remoteStream: null,
  captureLabel: null,
  hasSystemAudio: false,
  hasRemoteAudio: false,
  systemAudioMuted: false,
  viewers: [],
  hostRuntime: null,
  viewerRuntime: null,

  /**
   * Mutes the shared system audio for everyone, for this stream only. The
   * microphone is untouched: voice is a separate connection and stays live.
   */
  setSystemAudioMuted: (muted) => {
    if (captureAudio) captureAudio.enabled = !muted;
    set({ systemAudioMuted: muted });
  },

  startHosting: async ({ roomId, mode, preset }) => {
    const current = get();
    if (current.hosting) return false;
    if (useSessionLock.getState().blocked) {
      useUi.getState().pushToast(lockGuardMessage('Screen sharing'), 'info');
      return false;
    }
    const transport = getVoiceTransport();
    if (!transport) {
      useUi.getState().pushToast('Sign in to share a screen', 'error');
      return false;
    }
    const workspace = useWorkspace.getState();
    const room = workspace.rooms.find((item) => item.id === roomId);
    const group = workspace.groups.find((item) => item.id === roomId);
    if (!room && !group) {
      useUi.getState().pushToast('That conversation is not available', 'error');
      return false;
    }

    clearTimers();
    set({
      roomId,
      hosting: true,
      hostPhase: 'starting',
      watching: false,
      viewerPhase: 'idle',
      mode,
      preset,
      error: null,
      notice: null,
      session: null,
      viewers: [],
      hostRuntime: null,
      previewStream: null,
      remoteStream: null,
      hasSystemAudio: false,
      hasRemoteAudio: false,
      systemAudioMuted: false,
      pausedShare: null,
    });
    lastAvailableKbps = null;
    encodeState = initialEncodeState(preset, ceiling());
    const generation = (hostGeneration += 1);

    let stream: MediaStream;
    try {
      stream = await captureDisplay(mode);
    } catch (error) {
      // Closing the picker is a normal cancel, not a failure: no error state
      // and no toast, so one click cancels the whole share flow.
      if (isCaptureCancelled(error)) {
        set({ hosting: false, hostPhase: 'idle', error: null, notice: null });
        return false;
      }
      const message = describeCaptureError(error);
      set({ hosting: false, hostPhase: 'error', error: message });
      useUi.getState().pushToast(message, 'error');
      return false;
    }

    // The lock handler increments the generation and stops any capture that was
    // already open. Never install the stream returned by a picker that outlived
    // the lock transition.
    if (generation !== hostGeneration || useSessionLock.getState().blocked) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Already stopped.
        }
      });
      if (useSessionLock.getState().blocked) {
        set({ hosting: false, hostPhase: 'paused', notice: lockGuardMessage('Screen sharing') });
      }
      return false;
    }

    applyHostTrack(stream, mode, preset);
    if (generation !== hostGeneration) {
      stopCaptureStream();
      return false;
    }
    hostSession = new StreamHostSession({
      iceServers: toIceServers(transport.iceServers, {
        stunUrl: useWorkspace.getState().settings.voiceStunUrl,
        turnUrl: useWorkspace.getState().settings.voiceTurnUrl,
        turnUsername: useWorkspace.getState().settings.voiceTurnUsername,
        turnCredential: useWorkspace.getState().settings.voiceTurnCredential,
      }),
      stream: () => captureStream,
      audio: () => captureAudio,
      send: (event) => {
        const activeRoom = get().roomId;
        if (!activeRoom) return;
        send({ ...event, roomId: activeRoom } as ClientEvent);
      },
      // Per-viewer transport state is surfaced through the host's stats and
      // the viewer's own overlay; no roster mutation is needed on every ICE tick.
      onViewerState: () => undefined,
      onError: (message) => useUi.getState().pushToast(message, 'error'),
    });
    await hostSession.applyEncoding(encodeState, preset);
    if (generation !== hostGeneration || useSessionLock.getState().blocked) {
      hostSession?.closeAll();
      hostSession = null;
      stoppingCapture = true;
      stopCaptureStream();
      stoppingCapture = false;
      return false;
    }
    startHostStats();

    if (!send({ t: 'stream.start', roomId, mode, preset })) {
      hostFailure('The server connection dropped before streaming could start.');
      return false;
    }

    hostStartTimer = setTimeout(() => {
      if (get().hostPhase === 'starting') {
        hostFailure('The server did not confirm the stream. Check the connection and try again.');
      }
    }, 12_000);
    return true;
  },

  switchSource: async ({ roomId, mode, preset }) => {
    const current = get();
    if (!current.hosting || !hostSession) {
      return get().startHosting({ roomId, mode, preset });
    }
    if (current.hostPhase !== 'live') return false;
    const generation = hostGeneration;

    let stream: MediaStream;
    try {
      // The picker opens while the old stream keeps running; cancelling it
      // leaves the existing stream untouched.
      stream = await captureDisplay(mode);
    } catch (error) {
      if (!isCaptureCancelled(error)) {
        useUi.getState().pushToast(describeCaptureError(error), 'info');
      }
      return false;
    }

    if (generation !== hostGeneration || useSessionLock.getState().blocked || !hostSession) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Already stopped.
        }
      });
      return false;
    }

    const oldStream = captureStream;
    detachTrack();
    applyHostTrack(stream, mode, preset);
    const track = stream.getVideoTracks()[0];
    await hostSession.replaceTrack(track);
    // A source change can add or remove loopback audio (window ↔ display).
    await hostSession.replaceAudioTrack(captureAudio);
    encodeState = initialEncodeState(preset, ceiling(), {
      availableKbps: lastAvailableKbps,
      viewers: hostSession.viewerCount,
    });
    await hostSession.applyEncoding(encodeState, preset);
    send({ t: 'stream.start', roomId, mode, preset });
    if (oldStream && oldStream !== stream) {
      stoppingCapture = true;
      oldStream.getTracks().forEach((item) => {
        try {
          item.stop();
        } catch {
          // Already stopped.
        }
      });
      stoppingCapture = false;
    }
    useUi.getState().pushToast(`Sharing ${modeLabel(mode).toLowerCase()}`, 'success');
    return true;
  },

  stopHosting: (reason) => {
    const wasHosting = get().hosting;
    teardownHost({ notifyServer: wasHosting, reason: reason || undefined });
    if (wasHosting && !reason) useUi.getState().pushToast('Stream stopped');
  },

  suspendForLock: (reason) => {
    const state = get();
    if (!state.hosting) {
      if (state.pausedShare) set({ notice: reason, hostPhase: 'paused' });
      return;
    }
    const paused: PausedShare = {
      roomId: state.roomId ?? '',
      mode: state.mode,
      preset: state.preset,
    };
    // Notify the server and close every viewer connection before releasing the
    // capture. A locked host must not leave a frozen or black live stream.
    teardownHost({ notifyServer: true });
    set({
      pausedShare: paused,
      hostPhase: 'paused',
      notice: reason,
      error: null,
    });
  },

  resumePausedShare: async () => {
    const state = get();
    const paused = state.pausedShare;
    if (!paused || useSessionLock.getState().blocked) return false;
    if (paused.roomId !== state.roomId) {
      set({ pausedShare: null });
      return false;
    }
    return get().startHosting(paused);
  },

  watch: () => {
    const state = get();
    const session = state.session;
    const transport = getVoiceTransport();
    if (!session || !transport || session.host.userId === transport.selfId) return;
    if (
      state.watching &&
      state.viewerPhase !== 'reconnecting' &&
      state.viewerPhase !== 'error'
    ) {
      return;
    }

    closeViewerSession();
    pendingRewatch = false;
    set({
      watching: true,
      viewerPhase: 'connecting',
      viewerRuntime: null,
      remoteStream: null,
      error: null,
      notice: null,
    });
    if (!streamEvent({ t: 'stream.watch', roomId: session.roomId })) {
      failViewer('The server connection dropped before the stream could start.');
      return;
    }
    viewerStartTimer = setTimeout(() => {
      if (get().viewerPhase === 'connecting') {
        failViewer('The stream did not connect. The host may be offline or the network may be blocking it.');
      }
    }, 20_000);
  },

  unwatch: () => {
    const roomId = get().roomId;
    if (roomId) streamEvent({ t: 'stream.unwatch', roomId });
    closeViewerSession();
    pendingRewatch = false;
    set({
      watching: false,
      viewerPhase: 'idle',
      viewerRuntime: null,
      remoteStream: null,
      hasRemoteAudio: false,
      systemAudioMuted: false,
      notice: null,
      error: null,
    });
  },

  setPreset: (preset) => {
    if (!get().hosting) {
      set({ preset });
      return;
    }
    const roomId = get().roomId;
    encodeState = initialEncodeState(preset, ceiling(), {
      availableKbps: lastAvailableKbps,
      viewers: hostSession?.viewerCount ?? 1,
    });
    set({ preset });
    if (roomId) send({ t: 'stream.preset', roomId, preset });
    if (hostSession) void hostSession.applyEncoding(encodeState, preset);
  },

  enterRoom: (roomId) => {
    const state = get();
    if (state.roomId === roomId) {
      get().sync();
      return;
    }
    if (state.hosting) get().stopHosting();
    if (state.watching) get().unwatch();
    clearTimers();
    hostFailureCleanup();
    set({
      roomId,
      session: null,
      hosting: false,
      watching: false,
      hostPhase: 'idle',
      viewerPhase: 'idle',
      pausedShare: null,
      error: null,
      notice: null,
      previewStream: null,
      remoteStream: null,
      captureLabel: null,
      hasSystemAudio: false,
      hasRemoteAudio: false,
      systemAudioMuted: false,
      viewers: [],
      hostRuntime: null,
      viewerRuntime: null,
    });
    get().sync();
  },

  leaveRoom: () => {
    const state = get();
    if (state.hosting) get().stopHosting();
    if (state.watching) get().unwatch();
    clearTimers();
    hostFailureCleanup();
    pendingRewatch = false;
    set({
      roomId: null,
      session: null,
      hosting: false,
      watching: false,
      hostPhase: 'idle',
      viewerPhase: 'idle',
      pausedShare: null,
      error: null,
      notice: null,
      previewStream: null,
      remoteStream: null,
      captureLabel: null,
      hasSystemAudio: false,
      hasRemoteAudio: false,
      systemAudioMuted: false,
      viewers: [],
      hostRuntime: null,
      viewerRuntime: null,
    });
  },

  sync: () => {
    const roomId = get().roomId;
    if (!roomId) return;
    streamEvent({ t: 'stream.sync', roomId });
  },

  handleEvent: (event) => {
    switch (event.t) {
      case 'stream.started': {
        const state = get();
        if (event.session.roomId !== state.roomId) return;
        const selfId = getVoiceTransport()?.selfId;
        const isHost = event.session.host.userId === selfId;
        set({
          session: event.session,
          viewers: event.session.viewers,
          mode: event.session.mode,
          preset: event.session.preset,
        });
        if (isHost && state.hosting) {
          if (hostStartTimer) clearTimeout(hostStartTimer);
          hostStartTimer = null;
          set({ hostPhase: 'live', error: null });
        } else if (state.watching) {
          if (viewerStartTimer) clearTimeout(viewerStartTimer);
          viewerStartTimer = null;
          if (pendingRewatch) {
            // The previous socket lost its viewer membership; re-join it and
            // let the host offer again rather than keeping a dead connection.
            pendingRewatch = false;
            get().watch();
          } else {
            set({ viewerPhase: state.viewerPhase === 'live' ? 'live' : 'connecting' });
          }
        }
        return;
      }
      case 'stream.stopped': {
        const state = get();
        if (state.roomId && event.roomId !== state.roomId) return;
        const reason = event.reason ?? 'The stream ended.';
        if (state.hosting) {
          // The server already considers the stream over (host socket loss or
          // a restart); release the capture immediately and say why.
          teardownHost({ notifyServer: false, reason });
        } else if (state.watching) {
          closeViewerSession();
          pendingRewatch = false;
          set({
            watching: false,
            viewerPhase: 'idle',
            remoteStream: null,
            viewerRuntime: null,
            session: null,
            notice: reason,
            error: null,
          });
        } else {
          pendingRewatch = false;
          set({ session: null, viewers: [] });
        }
        return;
      }
      case 'stream.viewers': {
        if (event.roomId !== get().roomId) return;
        set({ viewers: event.viewers });
        return;
      }
      case 'stream.viewer.joined': {
        const state = get();
        if (!state.hosting || !hostSession || event.roomId !== state.roomId) return;
        set({
          viewers: state.viewers.some((viewer) => viewer.userId === event.viewer.userId)
            ? state.viewers
            : [...state.viewers, event.viewer],
        });
        void hostSession.addViewer(event.viewer.userId);
        return;
      }
      case 'stream.viewer.left': {
        const state = get();
        if (!state.hosting) return;
        hostSession?.closePeer(event.userId);
        set({ viewers: state.viewers.filter((viewer) => viewer.userId !== event.userId) });
        return;
      }
      case 'stream.offer': {
        const state = get();
        if (!state.watching || event.roomId !== state.roomId) return;
        if (!viewerSession) {
          const transport = getVoiceTransport();
          if (!transport) return;
          viewerSession = new StreamViewerSession({
            iceServers: toIceServers(transport.iceServers, {
              stunUrl: useWorkspace.getState().settings.voiceStunUrl,
              turnUrl: useWorkspace.getState().settings.voiceTurnUrl,
              turnUsername: useWorkspace.getState().settings.voiceTurnUsername,
              turnCredential: useWorkspace.getState().settings.voiceTurnCredential,
            }),
            send: (signal) => {
              const roomId = get().roomId;
              if (roomId) send({ ...signal, roomId } as ClientEvent);
            },
            onTrack: (remote) => {
              // If the host stops sharing audio (or the track ends), the viewer
              // must not keep claiming audio is available.
              remoteAudioEndedHandler?.();
              const audioTrack = remote.getAudioTracks()[0] ?? null;
              if (audioTrack) {
                const onEnded = () => {
                  if (useStreamRoom.getState().remoteStream?.getAudioTracks().includes(audioTrack)) {
                    useStreamRoom.setState({ hasRemoteAudio: false });
                  }
                };
                audioTrack.addEventListener('ended', onEnded);
                remoteAudioEndedHandler = () => {
                  audioTrack.removeEventListener('ended', onEnded);
                  remoteAudioEndedHandler = null;
                };
              }
              const live = useStreamRoom.getState().viewerPhase === 'live';
              if (!live) {
                lastViewerBytes = 0;
                lastViewerSampleAt = 0;
              }
              set({
                remoteStream: remote,
                // A renegotiation (for example the host adding system audio)
                // replaces the stream object but must not flash "connecting".
                viewerPhase: live ? 'live' : 'connecting',
                hasRemoteAudio: remote.getAudioTracks().length > 0,
              });
              if (!live) startViewerStats();
            },
            onState: (connection: VideoConnectionState) => {
              if (connection === 'connected') {
                if (viewerStartTimer) clearTimeout(viewerStartTimer);
                viewerStartTimer = null;
                // A fresh connection starts from the low-latency buffer again.
                viewerPlayoutMs = 20;
                lastViewerDropped = 0;
                set({ viewerPhase: 'live', error: null });
              } else if (connection === 'reconnecting') {
                set({ viewerPhase: 'reconnecting' });
              } else if (connection === 'failed') {
                set({ viewerPhase: 'error', error: 'The stream connection failed.' });
              }
            },
            onError: (message) => useUi.getState().pushToast(message, 'error'),
          });
        }
        void viewerSession.handleOffer(event.from, event.sdp);
        return;
      }
      case 'stream.answer': {
        if (event.roomId !== get().roomId || !hostSession) return;
        void hostSession.handleAnswer(event.from, event.sdp);
        return;
      }
      case 'stream.ice': {
        if (event.roomId !== get().roomId) return;
        if (get().hosting) void hostSession?.handleIce(event.from, event.candidate);
        else void viewerSession?.handleIce(event.from, event.candidate);
        return;
      }
      case 'stream.error': {
        if (event.roomId && event.roomId !== get().roomId) return;
        const state = get();
        if (state.hostPhase === 'starting') {
          hostFailure(event.error);
        } else if (state.viewerPhase === 'connecting') {
          failViewer(event.error);
        } else {
          useUi.getState().pushToast(event.error, 'error');
        }
        return;
      }
      default:
        return;
    }
  },

  onConnection: (status) => {
    const state = get();
    if (!state.roomId) return;
    if (status !== 'online') {
      if (state.hosting) {
        teardownHost({
          notifyServer: false,
          reason: 'Your connection dropped, so sharing stopped. Start a new stream when you reconnect.',
        });
      }
      if (state.watching) {
        closeViewerSession();
        pendingRewatch = true;
        set({
          viewerPhase: 'reconnecting',
          remoteStream: null,
          viewerRuntime: null,
        });
      }
      return;
    }
    get().sync();
  },

  reset: () => {
    const state = get();
    if (state.hosting) teardownHost({ notifyServer: true });
    closeViewerSession();
    pendingRewatch = false;
    clearTimers();
    hostFailureCleanup();
    set({
      roomId: null,
      session: null,
      hosting: false,
      watching: false,
      hostPhase: 'idle',
      viewerPhase: 'idle',
      pausedShare: null,
      error: null,
      notice: null,
      previewStream: null,
      remoteStream: null,
      captureLabel: null,
      hasSystemAudio: false,
      hasRemoteAudio: false,
      systemAudioMuted: false,
      viewers: [],
      hostRuntime: null,
      viewerRuntime: null,
    });
  },
}));

/** Stops any capture that survived a state transition, without touching voice. */
function hostFailureCleanup(): void {
  hostSession?.closeAll();
  hostSession = null;
  stoppingCapture = true;
  stopCaptureStream();
  stoppingCapture = false;
}

export const STREAM_VIEWER_LIMIT = STREAM_MAX_VIEWERS;
