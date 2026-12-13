import { create } from 'zustand';
import type { ClientEvent, ServerEvent, VoiceParticipantView } from '@shared/protocol';
import { describeMediaError, listAudioInputs, voiceEngine } from '@/lib/voice';
import { cameraEngine, describeCameraError, listVideoInputs } from '@/lib/camera';
import { VoiceMesh } from '@/lib/voice/session';
import {
  deriveVoiceStatus,
  nextSpeaking,
  toIceServers,
  type VoiceConnectionState,
  type VoiceStatus,
} from '@/lib/voice/model';
import { getVoiceTransport } from '@/lib/voice/transport';
import { useWorkspace } from '@/state/workspace';
import { useVoice } from '@/state/voice';
import { useUi } from '@/state/ui';
import { lockGuardMessage, useSessionLock } from '@/state/sessionLock';
import { useStreamRoom } from '@/state/streamRoom';
import { diagnostics } from '@/lib/diagnostics';

/* --------------------------------------------------------------------------
   Room voice.

   This store owns the microphone stream, the WebRTC mesh and the signaling
   exchange. It deliberately reports three different things separately:
     - signaling: joined / not joined in a room's voice channel,
     - media: each peer's real RTCPeerConnection state,
     - capture: the actual microphone state.
   The dock only says "connected" when the media path is connected, never just
   because a socket acknowledged something.
   -------------------------------------------------------------------------- */

export interface VoicePeer extends VoiceParticipantView {
  connection: VoiceConnectionState;
  /** True when the audio we are receiving right now contains speech. */
  audible: boolean;
}

interface VoiceRoomState {
  roomId: string | null;
  roomName: string | null;
  selfId: string | null;
  status: VoiceStatus;
  joining: boolean;
  error: string | null;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  /** Camera is opt-in and starts false on every join and reconnect. */
  cameraEnabled: boolean;
  /**
   * True after a lock or lock-monitoring safety pause. Voice membership may
   * stay connected, but no microphone track exists and no automatic path may
   * reopen it.
   */
  micSuspended: boolean;
  cameraStarting: boolean;
  cameraError: string | null;
  localCameraStream: MediaStream | null;
  remoteCameras: Record<string, MediaStream>;
  participants: Record<string, VoicePeer>;
  join: (roomId: string, name?: string) => Promise<void>;
  leave: (reason?: string) => void;
  toggleMuted: () => void;
  toggleDeafened: () => void;
  toggleCamera: () => Promise<void>;
  startCamera: () => Promise<void>;
  stopCamera: (reason?: string | null) => void;
  suspendMicrophoneForLock: (reason: string) => Promise<void>;
  suspendCameraForLock: (reason: string) => void;
  resumeMicrophone: () => Promise<void>;
  handleCameraDeviceChange: () => Promise<void>;
  /** Called by the push-to-talk binding: true means the mic may transmit. */
  applyTransmit: (live: boolean) => void;
  handleEvent: (event: ServerEvent) => void;
  onConnection: (status: 'connecting' | 'online' | 'reconnecting' | 'offline') => void;
  handleDeviceChange: () => Promise<void>;
}

let mesh: VoiceMesh | null = null;
let joined = false;
let joinTimer: ReturnType<typeof setTimeout> | null = null;
let levelUnsubscribe: (() => void) | null = null;
let localSpeaking = false;
let lastStateSent = 0;
let rejoinPending = false;
/**
 * Increments on every join and teardown. Async work (microphone capture, ICE
 * offers) captures the value it started with, so a leave/rejoin that happens
 * mid-await cannot install state belonging to the abandoned session. That race
 * is what let a fast rejoin end up joined on the server but not in the UI.
 */
let voiceGeneration = 0;

const SPEAKING_SEND_INTERVAL_MS = 250;

function clearJoinTimer(): void {
  if (joinTimer) clearTimeout(joinTimer);
  joinTimer = null;
}

function send(event: ClientEvent): boolean {
  return getVoiceTransport()?.send(event) ?? false;
}

function sendState(force = false): void {
  const state = useVoiceRoom.getState();
  if (!joined || !state.roomId) return;
  const now = Date.now();
  if (!force && now - lastStateSent < SPEAKING_SEND_INTERVAL_MS) return;
  lastStateSent = now;
  send({
    t: 'voice.state',
    roomId: state.roomId,
    muted: state.muted || state.micSuspended,
    deafened: state.deafened,
    speaking: state.speaking && !state.muted && !state.micSuspended,
    camera: state.cameraEnabled,
  });
}

function refreshStatus(): void {
  const state = useVoiceRoom.getState();
  if (!state.roomId) return;
  if (state.status === 'error') return;
  const connections = Object.values(state.participants).map((participant) => participant.connection);
  const next = deriveVoiceStatus(true, connections);
  if (next !== state.status) useVoiceRoom.setState({ status: next });
}

async function startCapture(): Promise<void> {
  const settings = useWorkspace.getState().settings;
  await voiceEngine.start({
    deviceId: settings.micDeviceId,
    noiseSuppression: settings.noiseSuppression,
    echoCancellation: settings.echoCancellation,
    autoGainControl: settings.autoGainControl,
    gain: settings.inputVolume,
  });
  const state = useVoiceRoom.getState();
  const pushToTalk = useWorkspace.getState().settings.pushToTalk;
  const held = useVoice.getState().pushToTalkHeld;
  const live = !state.muted && (!pushToTalk || held);
  voiceEngine.setMuted(!live);
  useVoice.setState({
    capturing: true,
    starting: false,
    activeInputLabel: voiceEngine.trackLabel,
    error: null,
  });
  await useVoice.getState().refreshInputs();
  voiceEngine.onTrackEnded = () => {
    if (!joined) return;
    useUi.getState().pushToast('Microphone disconnected — left voice', 'error');
    useVoiceRoom.getState().leave('The microphone was disconnected');
  };
}

function stopCapture(): void {
  voiceEngine.onTrackEnded = null;
  void useVoice.getState().stop();
}

function buildMesh(): VoiceMesh {
  const settings = useWorkspace.getState().settings;
  const transport = getVoiceTransport();
  return new VoiceMesh({
    iceServers: toIceServers(transport?.iceServers ?? [], {
      stunUrl: settings.voiceStunUrl,
      turnUrl: settings.voiceTurnUrl,
      turnUsername: settings.voiceTurnUsername,
      turnCredential: settings.voiceTurnCredential,
    }),
    localStream: () => voiceEngine.outboundStream,
    send: (event) => {
      const roomId = useVoiceRoom.getState().roomId;
      if (!roomId) return;
      send({ ...event, roomId } as ClientEvent);
    },
    onPeerState: (userId, connection) => {
      const state = useVoiceRoom.getState();
      const participant = state.participants[userId];
      if (!participant) return;
      useVoiceRoom.setState({
        participants: { ...state.participants, [userId]: { ...participant, connection } },
      });
      refreshStatus();
    },
    onRemoteLevel: (userId, level) => {
      const state = useVoiceRoom.getState();
      const participant = state.participants[userId];
      if (!participant) return;
      const audible = nextSpeaking(level, participant.audible);
      if (audible !== participant.audible) {
        useVoiceRoom.setState({
          participants: {
            ...state.participants,
            [userId]: { ...participant, audible },
          },
        });
      }
    },
    localCameraTrack: () => cameraEngine.videoTrack,
    onRemoteVideo: (userId, stream) => {
      const current = useVoiceRoom.getState().remoteCameras;
      const next = { ...current };
      if (stream) next[userId] = stream;
      else delete next[userId];
      useVoiceRoom.setState({ remoteCameras: next });
    },
    onAudioError: (message) => {
      useUi.getState().pushToast(message, 'error');
    },
    onPeerConnected: (_userId, ms) => {
      diagnostics.record('voice.peerConnect', ms);
    },
  });
}

function startLocalMeter(): void {
  levelUnsubscribe?.();
  localSpeaking = false;
  levelUnsubscribe = voiceEngine.subscribe((level) => {
    const state = useVoiceRoom.getState();
    if (!state.roomId || state.muted) {
      if (state.speaking) useVoiceRoom.setState({ speaking: false });
      return;
    }
    const speaking = nextSpeaking(level, state.speaking);
    if (speaking !== state.speaking) {
      useVoiceRoom.setState({ speaking });
      localSpeaking = speaking;
      sendState();
    }
  });
}

function teardown(reason: string | null): void {
  voiceGeneration += 1;
  clearJoinTimer();
  const state = useVoiceRoom.getState();
  if (state.roomId) send({ t: 'voice.leave', roomId: state.roomId });
  joined = false;
  mesh?.closeAll();
  mesh = null;
  levelUnsubscribe?.();
  levelUnsubscribe = null;
  localSpeaking = false;
  stopCapture();
  cameraEngine.onTrackEnded = null;
  cameraEngine.stop();
  lastStateSent = 0;
  useVoiceRoom.setState({
    roomId: null,
    roomName: null,
    selfId: null,
    status: reason ? 'error' : 'idle',
    joining: false,
    error: reason,
    speaking: false,
    cameraEnabled: false,
    cameraStarting: false,
    cameraError: null,
    localCameraStream: null,
    remoteCameras: {},
    participants: {},
    micSuspended: false,
  });
}

export const useVoiceRoom = create<VoiceRoomState>((set, get) => ({
  roomId: null,
  roomName: null,
  selfId: null,
  status: 'idle',
  joining: false,
  error: null,
  muted: false,
  deafened: false,
  speaking: false,
  cameraEnabled: false,
  cameraStarting: false,
  cameraError: null,
  localCameraStream: null,
  remoteCameras: {},
  participants: {},
  micSuspended: false,

  join: async (roomId, channelName) => {
    const current = get();
    if (current.roomId === roomId && (current.joining || joined)) return;
    // A locked workstation may keep the existing membership, but it must not
    // open a new microphone capture for a join that is only now starting.
    if (useSessionLock.getState().blocked) {
      useUi.getState().pushToast(lockGuardMessage('Voice'), 'info');
      return;
    }
    if (current.roomId) get().leave();

    const transport = getVoiceTransport();
    const room = useWorkspace.getState().rooms.find((item) => item.id === roomId);
    const channel = useWorkspace
      .getState()
      .servers.flatMap((server) => server.channels)
      .find((item) => item.id === roomId && item.kind === 'voice');
    const group = useWorkspace.getState().groups.find((item) => item.id === roomId);
    if (!transport) {
      useUi.getState().pushToast('Sign in and open a conversation to use voice.', 'info');
      return;
    }
    if (!room && !channel && !group) {
      useUi.getState().pushToast('That voice channel is not available on this server.', 'error');
      return;
    }

    const generation = (voiceGeneration += 1);
    set({
      roomId,
      roomName: channelName ?? channel?.name ?? group?.name ?? room?.name ?? 'Voice',
      selfId: transport.selfId,
      status: 'joining',
      joining: true,
      error: null,
      participants: {},
      speaking: false,
      cameraEnabled: false,
      cameraStarting: false,
      cameraError: null,
      localCameraStream: null,
      remoteCameras: {},
      micSuspended: false,
    });
    joined = false;

    try {
      await startCapture();
    } catch (error) {
      if (generation !== voiceGeneration) return;
      const message = describeMediaError(error);
      useUi.getState().pushToast(message, 'error');
      teardown(message);
      return;
    }
    // A leave (or a second join) that happened while the microphone was opening
    // wins: this attempt must not create a mesh or join the server.
    if (generation !== voiceGeneration) return;
    if (useSessionLock.getState().blocked) {
      await voiceEngine.stop();
      teardown('Meldrift paused voice while in a safety hold.');
      return;
    }

    mesh = buildMesh();
    const settings = useWorkspace.getState().settings;
    mesh.setDeafened(get().deafened);
    mesh.setVolume(settings.outputVolume / 100);
    mesh.setSinkDevice(settings.speakerDeviceId);
    startLocalMeter();

    if (!send({ t: 'voice.join', roomId })) {
      teardown('The server connection dropped before voice could start');
      return;
    }

    clearJoinTimer();
    joinTimer = setTimeout(() => {
      if (joined) return;
      teardown('The server did not answer the voice join');
      useUi.getState().pushToast('Voice join timed out', 'error');
    }, 15_000);
  },

  leave: (reason) => {
    if (!get().roomId && !mesh) {
      if (reason) set({ error: reason, status: 'error' });
      return;
    }
    // A screen share belongs to the voice room: leaving voice must also stop
    // the capture, or the room keeps receiving a picture from nobody.
    if (useStreamRoom.getState().hosting) useStreamRoom.getState().stopHosting();
    teardown(reason ?? null);
  },

  toggleMuted: () => {
    if (get().micSuspended) {
      // Unmuting after a lock is an explicit request to reopen capture; merely
      // flipping the flag would show a live microphone that is not there.
      if (get().muted) void get().resumeMicrophone();
      return;
    }
    const next = !get().muted;
    set({ muted: next, ...(next ? { speaking: false } : {}) });
    voiceEngine.setMuted(next);
    sendState(true);
  },

  toggleDeafened: () => {
    const next = !get().deafened;
    set({ deafened: next });
    mesh?.setDeafened(next);
    sendState(true);
  },

  toggleCamera: async () => {
    if (get().cameraEnabled) {
      get().stopCamera();
      return;
    }
    await get().startCamera();
  },

  startCamera: async () => {
    const state = get();
    if (!state.roomId || !joined) {
      useUi.getState().pushToast('Join voice before turning on the camera', 'info');
      return;
    }
    if (useSessionLock.getState().blocked) {
      useUi.getState().pushToast(lockGuardMessage('The camera'), 'info');
      return;
    }
    if (state.cameraEnabled || state.cameraStarting) return;

    cameraEngine.onTrackEnded = () => {
      const current = useVoiceRoom.getState();
      if (!current.cameraEnabled) return;
      current.stopCamera('The camera was disconnected');
      useUi.getState().pushToast('Camera disconnected', 'error');
    };
    const generation = voiceGeneration;
    set({ cameraStarting: true, cameraError: null });
    try {
      const stream = await cameraEngine.start();
      // A leave or newer join owns the state now; never clear its camera state
      // or install a track belonging to the abandoned session.
      if (generation !== voiceGeneration) return;
      if (useSessionLock.getState().blocked) {
        cameraEngine.stop();
        set({ cameraStarting: false, cameraEnabled: false, localCameraStream: null });
        return;
      }
      if (!stream || !joined) {
        cameraEngine.stop();
        set({ cameraStarting: false });
        return;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      if (!track) throw new DOMException('No camera track was produced', 'NotFoundError');
      mesh?.replaceCameraTrack(track);
      set({
        cameraEnabled: true,
        cameraStarting: false,
        cameraError: null,
        localCameraStream: stream,
      });
      sendState(true);
    } catch (error) {
      if (generation !== voiceGeneration) return;
      const message = describeCameraError(error);
      cameraEngine.stop();
      mesh?.replaceCameraTrack(null);
      set({
        cameraEnabled: false,
        cameraStarting: false,
        localCameraStream: null,
        cameraError: message,
      });
      sendState(true);
      useUi.getState().pushToast(message, 'error');
    }
  },

  suspendMicrophoneForLock: async (reason) => {
    const state = get();
    const wasCapturing = voiceEngine.active || state.micSuspended;
    voiceEngine.onTrackEnded = null;
    await voiceEngine.stop();
    // Remove the microphone sender from every peer while keeping the voice
    // membership, player roster and data channel intact. The next explicit
    // resume replaces this sender track without renegotiating the call.
    mesh?.replaceTrack(null);
    useVoice.setState({
      capturing: false,
      activeInputLabel: null,
      micEnabled: false,
      pushToTalkHeld: false,
    });
    set({
      micSuspended: true,
      muted: true,
      speaking: false,
    });
    if (wasCapturing && joined) sendState(true);
    void reason;
  },

  suspendCameraForLock: (reason) => {
    const state = get();
    if (state.cameraEnabled || state.cameraStarting || cameraEngine.active) {
      // The banner, not a camera error, explains the lock. Clearing the error
      // keeps a normal recovery from looking like a device failure.
      state.stopCamera();
    }
    set({ micSuspended: true });
    void reason;
  },

  resumeMicrophone: async () => {
    const state = get();
    if (useSessionLock.getState().blocked) return;
    if (!state.roomId) return;
    if (!joined) {
      // The socket may have dropped while locked. Rejoining is explicit and
      // starts in the muted/suspended state until the user speaks.
      await get().join(state.roomId, state.roomName ?? undefined);
      return;
    }
    try {
      await startCapture();
      if (useSessionLock.getState().blocked) {
        await voiceEngine.stop();
        mesh?.replaceTrack(null);
        set({ micSuspended: true, muted: true });
        return;
      }
      mesh?.replaceTrack(voiceEngine.outboundTrack);
      const settings = useWorkspace.getState().settings;
      const live = !settings.pushToTalk || useVoice.getState().pushToTalkHeld;
      voiceEngine.setMuted(!live);
      useVoice.setState({ micEnabled: true });
      set({ micSuspended: false, muted: false, speaking: false });
      sendState(true);
    } catch (error) {
      const message = describeMediaError(error);
      set({ error: message, micSuspended: true, muted: true });
      useUi.getState().pushToast(message, 'error');
    }
  },

  stopCamera: (reason = null) => {
    const state = get();
    const wasOn = state.cameraEnabled || state.cameraStarting || Boolean(cameraEngine.videoTrack);
    cameraEngine.onTrackEnded = null;
    cameraEngine.stop();
    mesh?.replaceCameraTrack(null);
    set({
      cameraEnabled: false,
      cameraStarting: false,
      localCameraStream: null,
      cameraError: reason,
    });
    if (wasOn && joined) sendState(true);
  },

  handleCameraDeviceChange: async () => {
    const state = get();
    if (!state.cameraEnabled || !state.roomId) return;
    const inputs = await listVideoInputs().catch(() => []);
    const track = cameraEngine.videoTrack;
    if (!track || track.readyState === 'ended' || inputs.length === 0) {
      get().stopCamera('The camera was disconnected');
      useUi.getState().pushToast('Camera disconnected — choose a new device', 'error');
    }
  },

  applyTransmit: (live) => {
    voiceEngine.setMuted(!live);
    const wasMuted = get().muted;
    const nextMuted = !live;
    if (wasMuted !== nextMuted) {
      set({ muted: nextMuted, ...(nextMuted ? { speaking: false } : {}) });
      sendState(true);
    }
  },

  handleEvent: (event) => {
    switch (event.t) {
      case 'voice.joined': {
        if (event.roomId !== get().roomId) return;
        clearJoinTimer();
        joined = true;
        set({ joining: false, status: 'joining', error: null });

        const participants: Record<string, VoicePeer> = {};
        for (const participant of event.participants) {
          const previous = get().participants[participant.userId];
          participants[participant.userId] = {
            ...participant,
            connection: previous?.connection ?? 'new',
            audible: false,
          };
        }
        set({ participants });
        // The acknowledgement is the authoritative roster: peers for people
        // who left while this socket was down must not survive it. Keep only
        // video streams whose participant still advertises an active camera.
        const remoteCameras: Record<string, MediaStream> = {};
        for (const [userId, stream] of Object.entries(get().remoteCameras)) {
          if (participants[userId]) remoteCameras[userId] = stream;
        }
        set({ remoteCameras });
        mesh?.retain(Object.keys(participants));
        refreshStatus();
        sendState(true);

        // Every roster member is someone this client joined after, so this
        // client offers. Peers are reset only for a genuine reconnect
        // (`rejoinPending`): a duplicate `voice.joined` acknowledgement must be
        // idempotent, and tearing down a healthy connection there would drop
        // audio that was already working. `offerTo` returns immediately for a
        // peer that already sent its offer.
        for (const participant of event.participants) {
          if (rejoinPending) mesh?.resetPeer(participant.userId);
          void mesh?.offerTo(participant.userId);
        }
        rejoinPending = false;
        return;
      }
      case 'voice.participant.joined': {
        if (event.roomId !== get().roomId) return;
        const state = get();
        const known = state.participants[event.participant.userId];
        if (known) {
          // The server only announces a join for a member it did not have, so a
          // name we already hold means the previous media session is gone. Drop
          // the old peer and let the new offer create a fresh connection.
          mesh?.resetPeer(event.participant.userId);
          const remoteCameras = { ...state.remoteCameras };
          delete remoteCameras[event.participant.userId];
          set({
            participants: {
              ...state.participants,
              [event.participant.userId]: {
                ...event.participant,
                connection: 'new',
                audible: false,
              },
            },
            remoteCameras,
          });
          refreshStatus();
          return;
        }
        set({
          participants: {
            ...state.participants,
            [event.participant.userId]: {
              ...event.participant,
              connection: 'new',
              audible: false,
            },
          },
        });
        refreshStatus();
        return;
      }
      case 'voice.participant.left': {
        if (event.roomId !== get().roomId) return;
        mesh?.closePeer(event.userId);
        const next = { ...get().participants };
        delete next[event.userId];
        const remoteCameras = { ...get().remoteCameras };
        delete remoteCameras[event.userId];
        set({ participants: next, remoteCameras });
        refreshStatus();
        return;
      }
      case 'voice.participant.state': {
        if (event.roomId !== get().roomId) return;
        const state = get();
        const participant = state.participants[event.userId];
        if (!participant) return;
        // Keep the receiver's stream when a camera turns off: replaceTrack(null)
        // reuses the same receiver track, so deleting it here would leave the
        // next camera-on state showing a permanent "connecting" placeholder.
        set({
          participants: {
            ...state.participants,
            [event.userId]: {
              ...participant,
              muted: event.muted,
              deafened: event.deafened,
              speaking: event.speaking,
              camera: event.camera,
            },
          },
        });
        return;
      }
      case 'voice.offer': {
        if (event.roomId !== get().roomId) return;
        void mesh?.handleOffer(event.from, event.sdp);
        return;
      }
      case 'voice.answer': {
        if (event.roomId !== get().roomId) return;
        void mesh?.handleAnswer(event.from, event.sdp);
        return;
      }
      case 'voice.ice': {
        if (event.roomId !== get().roomId) return;
        void mesh?.handleIce(event.from, event.candidate);
        return;
      }
      case 'voice.left': {
        if (event.roomId !== get().roomId) return;
        teardown(null);
        return;
      }
      case 'voice.error': {
        if (event.roomId && event.roomId !== get().roomId) return;
        useUi.getState().pushToast(event.error, 'error');
        if (!joined) teardown(event.error);
        return;
      }
      default:
        return;
    }
  },

  onConnection: (status) => {
    const state = get();
    if (!state.roomId) return;
    if (status === 'online') {
      if (useSessionLock.getState().blocked) {
        // The server socket recovered, but starting capture before unlock would
        // violate the lock guarantee. The banner offers an explicit rejoin.
        if (!joined) set({ status: 'reconnecting' });
        return;
      }
      if (!joined) {
        // The socket came back but the server lost voice membership on close.
        rejoinPending = true;
        set({ joining: true, status: 'reconnecting' });
        if (!send({ t: 'voice.join', roomId: state.roomId })) {
          teardown('The server could not be reached to rejoin voice');
          return;
        }
        clearJoinTimer();
        joinTimer = setTimeout(() => {
          if (joined) return;
          teardown('Voice did not recover after reconnecting');
          useUi.getState().pushToast('Voice could not reconnect', 'error');
        }, 15_000);
        return;
      }
      return;
    }
    if (joined || state.joining) {
      // Camera is sensitive and never survives a reconnect implicitly. Stop it
      // before dropping membership; rejoin will advertise camera:false.
      if (state.cameraEnabled || state.cameraStarting) {
        get().stopCamera('Camera turned off while reconnecting');
      }
      // The socket is gone, so the server has already dropped voice membership;
      // keep the peers (media may survive briefly) and rejoin when it returns.
      joined = false;
      clearJoinTimer();
      set({ status: 'reconnecting' });
    }
  },

  handleDeviceChange: async () => {
    const voice = useVoice.getState();
    await voice.refreshInputs();
    if (!get().roomId || !voiceEngine.active) return;

    const settings = useWorkspace.getState().settings;
    const inputs = await listAudioInputs().catch(() => []);
    const selectedExists =
      settings.micDeviceId === 'default' ||
      inputs.some((device) => device.deviceId === settings.micDeviceId);

    void get().handleCameraDeviceChange();
    if (selectedExists) return;

    useUi.getState().pushToast('Microphone changed — switching to the default device', 'info');
    // The settings subscription restarts capture and replaces the outbound
    // track on every peer; doing it here too would open two streams.
    await useWorkspace.getState().updateSettings({ micDeviceId: 'default' });
  },
}));

/* ---- Settings and device lifecycle ------------------------------------- */

useWorkspace.subscribe((state, previous) => {
  if (state.settings === previous.settings) return;
  const current = useVoiceRoom.getState();
  if (!current.roomId) return;
  if (useSessionLock.getState().blocked) return;

  if (state.settings.outputVolume !== previous.settings.outputVolume) {
    mesh?.setVolume(state.settings.outputVolume / 100);
  }
  if (state.settings.speakerDeviceId !== previous.settings.speakerDeviceId) {
    mesh?.setSinkDevice(state.settings.speakerDeviceId);
  }
  const captureChanged =
    state.settings.micDeviceId !== previous.settings.micDeviceId ||
    state.settings.noiseSuppression !== previous.settings.noiseSuppression ||
    state.settings.echoCancellation !== previous.settings.echoCancellation ||
    state.settings.autoGainControl !== previous.settings.autoGainControl;
  if (captureChanged) {
    void (async () => {
      try {
        await startCapture();
        if (useSessionLock.getState().blocked) {
          await voiceEngine.stop();
          mesh?.replaceTrack(null);
          return;
        }
        const track = voiceEngine.outboundTrack;
        if (track) mesh?.replaceTrack(track);
      } catch (error) {
        const message = describeMediaError(error);
        useUi.getState().pushToast(message, 'error');
        teardown(message);
      }
    })();
  }
});

if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    void useVoiceRoom.getState().handleDeviceChange();
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (useVoiceRoom.getState().roomId) useVoiceRoom.getState().leave();
  });
}

export { localSpeaking };
