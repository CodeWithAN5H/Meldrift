import type { ControlGrantView, VoiceIceCandidate } from '@shared/protocol';
import { candidateInit } from '@/lib/voice/model';
import {
  INPUT_MAX_BUFFERED_BYTES,
  InputReceiver,
  encodeInputMessage,
  parseInputMessage,
  type InputFrame,
} from './input';

/* --------------------------------------------------------------------------
   Control transport.

   Input uses its own RTCPeerConnection with two data channels: one reliable
   and ordered for keys, buttons and wheel ticks, and one unreliable and
   unordered for pointer movement. It is deliberately separate from video and
   voice:

   - a voice negotiation can never affect input, and vice versa;
   - the controller is the offerer (the host always offers video), so a person
     can control without watching and a video restart cannot drop input;
   - the host answers only while it holds a grant for that controller, checks
     the grant token in the channel's hello message, and destroys the whole
     connection on revoke. Late frames therefore have nowhere to go.

   Nothing here trusts the network for authorization: the server decides who may
   signal, and the host independently checks the grant and sequence numbers.
   -------------------------------------------------------------------------- */

export type ControlClientSignal =
  | { t: 'control.offer'; to: string; grantId: string; sdp: string }
  | { t: 'control.answer'; to: string; grantId: string; sdp: string }
  | {
      t: 'control.ice';
      to: string;
      grantId: string;
      candidate: VoiceIceCandidate;
    };

export interface ControllerDeps {
  iceServers: RTCIceServer[];
  send: (signal: ControlClientSignal) => void;
  onOpen: () => void;
  onClosed: (reason: string) => void;
  onLatency: (ms: number) => void;
  onError: (message: string) => void;
  /** The host explained why input did not reach its PC. */
  onNotice?: (text: string) => void;
  /** The host PC hid or showed its pointer (a game entering or leaving mouse look). */
  onCursor?: (hidden: boolean) => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
}

export interface HostControlDeps {
  iceServers: RTCIceServer[];
  grant: ControlGrantView;
  send: (signal: ControlClientSignal) => void;
  /** The verified input channel is open and the token matched. */
  onActive: () => void;
  /** The channel died without a revoke; the host must invalidate the grant. */
  onClosed: (reason: string) => void;
  onInput: (frame: InputFrame) => Promise<void>;
  /** The controller paused or resumed sending input. */
  onControllerPause?: (paused: boolean) => void;
  onError: (message: string) => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
}

function mapState(state: RTCPeerConnectionState): string | null {
  if (state === 'failed' || state === 'closed') return 'The control connection failed.';
  return null;
}

export class ControlControllerSession {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  /** Unreliable, unordered channel for pointer movement only. */
  private moveChannel: RTCDataChannel | null = null;
  private grant: ControlGrantView | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteSet = false;
  private open = false;
  private closedByUs = false;
  private sent = new Map<number, number>();

  constructor(private readonly deps: ControllerDeps) {}

  get isOpen(): boolean {
    return this.open;
  }

  async start(grant: ControlGrantView): Promise<void> {
    this.stop();
    this.closedByUs = false;
    this.grant = grant;

    const config: RTCConfiguration = {
      iceServers: this.deps.iceServers,
      bundlePolicy: 'max-bundle',
    };
    const create = this.deps.createPeerConnection;
    const pc = create ? create(config) : new RTCPeerConnection(config);
    this.pc = pc;

    pc.onicecandidate = (event) => {
      if (!event.candidate || !this.grant) return;
      this.deps.send({
        t: 'control.ice',
        // Candidates belong to the host's peer, never to the controller.
        to: this.grant.hostUserId,
        grantId: this.grant.grantId,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
          usernameFragment: event.candidate.usernameFragment,
        },
      });
    };
    pc.onconnectionstatechange = () => {
      const failure = mapState(pc.connectionState);
      if (failure && !this.closedByUs) {
        this.deps.onError(failure);
        this.stop();
      }
    };

    const channel = pc.createDataChannel('meldrift-input', { ordered: true });
    this.channel = channel;
    channel.onopen = () => {
      if (!this.grant) return;
      channel.send(
        encodeInputMessage({
          t: 'hello',
          grantId: this.grant.grantId,
          token: this.grant.token,
        }),
      );
      this.open = true;
      this.deps.onOpen();
    };
    channel.onclose = () => {
      if (this.closedByUs) return;
      const wasOpen = this.open;
      this.open = false;
      if (wasOpen) this.deps.onClosed('The control channel closed.');
    };
    channel.onmessage = (event) => {
      const message = parseInputMessage(event.data);
      if (message?.t === 'notice') {
        this.deps.onNotice?.(message.text);
        return;
      }
      if (message?.t === 'cursor') {
        this.deps.onCursor?.(message.hidden);
        return;
      }
      if (!message || message.t !== 'ack') return;
      const sentAt = this.sent.get(message.seq);
      if (sentAt === undefined) return;
      this.sent.delete(message.seq);
      this.deps.onLatency(Math.max(0, Math.round(performance.now() - sentAt)));
    };

    // Pointer movement gets its own unreliable channel. A lost move is useless
    // by the time it could be resent, and resending it holds up every move
    // behind it. Keys, buttons and the wheel stay on the ordered channel above,
    // where a lost release could leave a key held down in the game.
    const moves = pc.createDataChannel('meldrift-move', {
      ordered: false,
      maxRetransmits: 0,
    });
    this.moveChannel = moves;
    moves.onopen = () => {
      if (!this.grant) return;
      moves.send(
        encodeInputMessage({
          t: 'hello',
          grantId: this.grant.grantId,
          token: this.grant.token,
        }),
      );
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
      if (!sdp) throw new Error('empty offer');
      this.deps.send({
        t: 'control.offer',
        // The host is the only possible target; the server verifies it.
        to: grant.hostUserId,
        grantId: grant.grantId,
        sdp,
      });
    } catch {
      this.deps.onError('The control channel offer could not be created.');
      this.stop();
    }
  }

  async handleAnswer(grantId: string, sdp: string): Promise<void> {
    if (!this.pc || !this.grant || grantId !== this.grant.grantId) return;
    try {
      await this.pc.setRemoteDescription({ type: 'answer', sdp });
      this.remoteSet = true;
      for (const candidate of this.pendingIce.splice(0)) {
        await this.pc.addIceCandidate(candidate).catch(() => undefined);
      }
    } catch {
      this.deps.onError('The host rejected the control channel.');
      this.stop();
    }
  }

  async handleIce(grantId: string, candidate: VoiceIceCandidate): Promise<void> {
    if (!this.pc || !this.grant || grantId !== this.grant.grantId) return;
    const init = candidateInit(candidate);
    if (!this.remoteSet) {
      this.pendingIce.push(init);
      return;
    }
    try {
      await this.pc.addIceCandidate(init);
    } catch {
      // Candidate for an abandoned negotiation.
    }
  }

  /** Sends one frame. Returns false when the channel is not usable. */
  send(frame: InputFrame): boolean {
    if (!this.open) return false;
    const pointerOnly =
      frame.keys.length === 0 &&
      frame.buttons.length === 0 &&
      frame.wheel === 0 &&
      (frame.moves.length > 0 || Boolean(frame.to));
    const moves = this.moveChannel;
    if (pointerOnly && moves && moves.readyState === 'open') {
      if (moves.bufferedAmount > INPUT_MAX_BUFFERED_BYTES) return false;
      try {
        moves.send(encodeInputMessage(frame));
        this.trackSent(frame.seq);
        return true;
      } catch {
        // Fall back to the reliable channel rather than lose the movement.
      }
    }
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') return false;
    const transitional = frame.keys.length > 0 || frame.buttons.length > 0;
    if (!transitional && channel.bufferedAmount > INPUT_MAX_BUFFERED_BYTES) return false;
    try {
      channel.send(encodeInputMessage(frame));
      this.trackSent(frame.seq);
      return true;
    } catch {
      return false;
    }
  }

  /** Remembers when a frame was sent, so an ack can measure the round trip. */
  private trackSent(seq: number): void {
    this.sent.set(seq, performance.now());
    if (this.sent.size > 120) {
      const oldest = this.sent.keys().next().value;
      if (oldest !== undefined) this.sent.delete(oldest);
    }
  }

  /** Tells the host this player paused or resumed sending input. */
  sendPause(paused: boolean): void {
    const channel = this.channel;
    if (!this.open || !channel || channel.readyState !== 'open') return;
    try {
      channel.send(encodeInputMessage({ t: 'pause', paused }));
    } catch {
      // The host only loses the "paused" label.
    }
  }

  stop(): void {
    this.closedByUs = true;
    this.open = false;
    this.remoteSet = false;
    this.pendingIce = [];
    this.sent.clear();
    const channel = this.channel;
    this.channel = null;
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.onmessage = null;
      try {
        channel.close();
      } catch {
        // Already closed.
      }
    }
    const moves = this.moveChannel;
    this.moveChannel = null;
    if (moves) {
      moves.onopen = null;
      try {
        moves.close();
      } catch {
        // Already closed.
      }
    }
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Already closed.
      }
    }
    this.grant = null;
  }
}

export class ControlHostSession {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  /** Unreliable, unordered channel for pointer movement only. */
  private moveChannel: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteSet = false;
  private readonly receiver: InputReceiver;
  private readonly moveReceiver: InputReceiver;
  private closedByUs = false;
  private active = false;
  /** Acks are sent at most four times a second (see receive). */
  private lastAckAt = 0;

  constructor(private readonly deps: HostControlDeps) {
    // The deadline is enforced on every frame, not only while signalling:
    // an open channel sends no server message, so nothing else would stop it.
    this.receiver = new InputReceiver(
      deps.grant.grantId,
      deps.grant.token,
      undefined,
      deps.grant.expiresAt ?? null,
    );
    // Movement has its own sequence space and its own frame budget, because it
    // arrives on its own channel.
    this.moveReceiver = new InputReceiver(
      deps.grant.grantId,
      deps.grant.token,
      undefined,
      deps.grant.expiresAt ?? null,
    );
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Called only after the host has armed the target and sent the approval. */
  async handleOffer(grantId: string, sdp: string): Promise<void> {
    if (grantId !== this.deps.grant.grantId) {
      this.deps.onError('A control offer arrived for an expired grant.');
      return;
    }

    if (!this.pc) {
      const config: RTCConfiguration = {
        iceServers: this.deps.iceServers,
        bundlePolicy: 'max-bundle',
      };
      const create = this.deps.createPeerConnection;
      const pc = create ? create(config) : new RTCPeerConnection(config);
      this.pc = pc;
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        this.deps.send({
          t: 'control.ice',
          to: this.deps.grant.controller.userId,
          grantId: this.deps.grant.grantId,
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
            usernameFragment: event.candidate.usernameFragment,
          },
        });
      };
      pc.ondatachannel = (event) => this.attach(event.channel);
      pc.onconnectionstatechange = () => {
        const failure = mapState(pc.connectionState);
        if (failure && !this.closedByUs) this.fail(failure);
      };
    }

    try {
      await this.pc.setRemoteDescription({ type: 'offer', sdp });
      this.remoteSet = true;
      for (const candidate of this.pendingIce.splice(0)) {
        await this.pc.addIceCandidate(candidate).catch(() => undefined);
      }
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      const localSdp = this.pc.localDescription?.sdp ?? answer.sdp ?? '';
      if (!localSdp) throw new Error('empty answer');
      this.deps.send({
        t: 'control.answer',
        to: this.deps.grant.controller.userId,
        grantId: this.deps.grant.grantId,
        sdp: localSdp,
      });
    } catch {
      this.fail('The control channel could not be answered.');
    }
  }

  async handleIce(grantId: string, candidate: VoiceIceCandidate): Promise<void> {
    if (grantId !== this.deps.grant.grantId || !this.pc) return;
    const init = candidateInit(candidate);
    if (!this.remoteSet) {
      this.pendingIce.push(init);
      return;
    }
    try {
      await this.pc.addIceCandidate(init);
    } catch {
      // Candidate for an abandoned negotiation.
    }
  }

  private attach(channel: RTCDataChannel): void {
    if (channel.label === 'meldrift-move') {
      // Movement only: losing a message costs a few pixels of cursor travel,
      // never a held key. A closed move channel therefore does not end control.
      this.moveChannel = channel;
      channel.onmessage = (event) => {
        void this.receiveMove(event.data);
      };
      channel.onclose = () => {
        if (this.moveChannel === channel) this.moveChannel = null;
      };
      return;
    }
    if (channel.label !== 'meldrift-input') {
      channel.close();
      return;
    }
    this.channel = channel;
    channel.onmessage = (event) => {
      void this.receive(event.data);
    };
    channel.onclose = () => {
      if (!this.closedByUs) this.fail('The controller’s input channel closed.');
    };
  }

  private async receive(raw: unknown): Promise<void> {
    const message = parseInputMessage(raw);
    if (!message) return;

    if (message.t === 'hello') {
      if (!this.receiver.handshake(message)) return;
      this.active = true;
      this.deps.onActive();
      return;
    }
    if (message.t === 'pause') {
      if (this.active) this.deps.onControllerPause?.(message.paused);
      return;
    }
    if (message.t !== 'input') return;

    const verdict = this.receiver.accept(message);
    if (verdict === 'expired') {
      this.fail('The control grant expired. Ask the host to grant control again.');
      return;
    }
    if (verdict !== 'accepted') return;
    await this.apply(message);
  }

  /**
   * Injects one accepted frame and acknowledges it. The ack goes on the
   * reliable channel even for a movement frame, so the latency read-out keeps
   * working while the player only moves the mouse.
   */
  private async apply(frame: InputFrame): Promise<void> {
    try {
      await this.deps.onInput(frame);
    } catch (error) {
      const text =
        error instanceof Error
          ? error.message
          : typeof error === 'string' && error
            ? error
            : 'The host could not apply remote input.';
      this.deps.onError(text);
      // The controller would otherwise just see clicks doing nothing.
      this.notifyController(text);
      return;
    }
    this.sendAck(frame.seq);
  }

  private sendAck(seq: number): void {
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') return;
    // One ack carries the round trip. Acking every input frame (up to ~125 a
    // second) doubled the messages for no more accuracy and made the
    // controller re-render its room at mouse rate.
    const now = performance.now();
    if (now - this.lastAckAt < 250) return;
    this.lastAckAt = now;
    try {
      channel.send(encodeInputMessage({ t: 'ack', seq }));
    } catch {
      // Ack loss only affects the latency display.
    }
  }

  /** Pointer movement from the unreliable channel. */
  private async receiveMove(raw: unknown): Promise<void> {
    const message = parseInputMessage(raw);
    if (!message) return;
    if (message.t === 'hello') {
      this.moveReceiver.handshake(message);
      return;
    }
    if (message.t !== 'input') return;
    // The reliable channel proves the grant first; a move never arrives before it.
    if (!this.active) return;
    const verdict = this.moveReceiver.accept(message);
    if (verdict === 'expired') {
      this.fail('The control grant expired. Ask the host to grant control again.');
      return;
    }
    if (verdict !== 'accepted') return;
    await this.apply(message);
  }

  private lastNotice = '';
  private lastNoticeAt = 0;
  private cursorHidden: boolean | null = null;

  /** Tells the controller when the host's pointer is hidden or shown again. */
  setCursorHidden(hidden: boolean): void {
    if (!this.active || hidden === this.cursorHidden) return;
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') return;
    try {
      channel.send(encodeInputMessage({ t: 'cursor', hidden }));
      this.cursorHidden = hidden;
    } catch {
      // Sent again on the next change of state.
    }
  }

  /** Tells the controller why input was refused, at most once every 3 s per text. */
  private notifyController(text: string): void {
    const now = Date.now();
    if (text === this.lastNotice && now - this.lastNoticeAt < 3_000) return;
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') return;
    this.lastNotice = text;
    this.lastNoticeAt = now;
    try {
      channel.send(encodeInputMessage({ t: 'notice', text }));
    } catch {
      // A lost notice only affects the controller's explanation.
    }
  }

  private fail(reason: string): void {
    if (this.closedByUs) return;
    this.active = false;
    this.deps.onClosed(reason);
    this.close();
  }

  close(): void {
    this.closedByUs = true;
    this.active = false;
    const channel = this.channel;
    this.channel = null;
    if (channel) {
      channel.onmessage = null;
      channel.onclose = null;
      try {
        channel.close();
      } catch {
        // Already closed.
      }
    }
    const moves = this.moveChannel;
    this.moveChannel = null;
    if (moves) {
      moves.onmessage = null;
      moves.onclose = null;
      try {
        moves.close();
      } catch {
        // Already closed.
      }
    }
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.ondatachannel = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Already closed.
      }
    }
    this.pendingIce = [];
  }
}
