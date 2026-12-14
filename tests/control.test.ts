import { describe, expect, it, vi } from 'vitest';
import type { ControlGrantView, VoiceIceCandidate } from '@shared/protocol';
import {
  CONTROL_KEY_MAP,
  isBlockedCombination,
  keyStrokeFor,
} from '@/lib/control/keys';
import {
  HeldInput,
  InjectionPump,
  InputBatcher,
  INPUT_PRESSES_PER_SECOND,
  InputReceiver,
  encodeInputMessage,
  parseInputMessage,
  type InputFrame,
} from '@/lib/control/input';
import {
  ControlControllerSession,
  ControlHostSession,
  type ControlClientSignal,
} from '@/lib/control/session';
import { chooseTargetId, streamTargetId } from '@/lib/control/targets';
import type { ControlTarget } from '@/lib/control/desktop';

/* Remote-control client tests. The peer connections and data channels are
   fakes, so these verify protocol handling, ordering, release behaviour and
   authorization rather than real network or Windows injection. */

const target = (id: string, title: string, minimized = false): ControlTarget => ({
  id,
  title,
  process: 'game.exe',
  minimized,
});

describe('control target selection', () => {
  const targets = [target('window-1', 'RDR2'), target('window-2', 'Meldrift Target')];

  it('keeps a still-open target selected', () => {
    expect(chooseTargetId(targets, 'window-1', '')).toBe('window-1');
  });

  it('replaces a target id that no longer exists instead of arming a dead window', () => {
    expect(chooseTargetId(targets, 'window-closed', '')).toBe('window-1');
    expect(chooseTargetId([targets[1]], 'window-closed', 'Meldrift')).toBe('window-2');
  });

  it('falls back to the captured window title, then the first visible window', () => {
    expect(chooseTargetId(targets, '', 'Playing RDR2')).toBe('window-1');
    expect(
      chooseTargetId([target('a', 'Minimised', true), target('b', 'Visible')], '', 'nothing'),
    ).toBe('b');
  });
});

describe('stream target selection', () => {
  const screen: ControlTarget = {
    id: 'desktop:0',
    title: 'Entire screen, 1 main display',
    process: 'Desktop',
    minimized: false,
  };
  const game = target('window-1', 'RDR2');
  const browser = target('window-2', 'YouTube — Brave');

  it('grants the shared window for a window stream', () => {
    expect(streamTargetId([screen, game, browser], 'YouTube — Brave', 'window', '')).toBe(
      'window-2',
    );
  });

  it('grants the shared display for a screen stream', () => {
    expect(streamTargetId([screen, game], 'Entire screen', 'desktop', '')).toBe('desktop:0');
  });

  it('falls back to the streamed title, then the first live target', () => {
    expect(streamTargetId([screen, game], 'Playing RDR2', 'window', '')).toBe('window-1');
    expect(streamTargetId([screen, game], 'nothing', 'window', '')).toBe('window-1');
  });
});

const grant: ControlGrantView = {
  roomId: 'room-1',
  grantId: 'grant-1',
  token: 'secret-token',
  hostUserId: 'host-1',
  controller: { userId: 'viewer-1', displayName: 'Rohan', avatarColor: '#7c4df2' },
  targetLabel: 'RDR2 · rdr2.exe',
  expiresAt: Date.now() + 60_000,
};

function frame(seq: number, overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    t: 'input',
    seq,
    sentAt: 0,
    keys: [],
    moves: [{ dx: 5, dy: -2 }],
    buttons: [],
    wheel: 0,
    ...overrides,
  };
}

describe('physical key mapping', () => {
  it('maps layout-independent physical keys to scan and virtual keys', () => {
    expect(keyStrokeFor('KeyW')).toEqual({ scan: 0x11, vk: 0x57, extended: false });
    expect(keyStrokeFor('ShiftLeft')).toEqual({ scan: 0x2a, vk: 0xa0, extended: false });
    expect(keyStrokeFor('ArrowUp')).toEqual({ scan: 0x48, vk: 0x26, extended: true });
    expect(keyStrokeFor('ControlRight')).toEqual({ scan: 0x1d, vk: 0xa3, extended: true });
    expect(keyStrokeFor('NumpadEnter')).toEqual({ scan: 0x1c, vk: 0x0d, extended: true });
    expect(keyStrokeFor('NotAKey')).toBeNull();
  });

  it('covers every letter, digit and function key', () => {
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      expect(keyStrokeFor(`Key${letter}`)).not.toBeNull();
    }
    for (let digit = 0; digit <= 9; digit += 1) {
      expect(keyStrokeFor(`Digit${digit}`)).not.toBeNull();
    }
    for (let index = 1; index <= 12; index += 1) {
      expect(keyStrokeFor(`F${index}`)).not.toBeNull();
    }
    expect(Object.keys(CONTROL_KEY_MAP).length).toBeGreaterThan(90);
  });

  it('blocks shortcuts that would escape the game or reach the shell', () => {
    expect(isBlockedCombination({ code: 'MetaLeft' })).toBe(true);
    expect(isBlockedCombination({ code: 'F11' })).toBe(true);
    expect(isBlockedCombination({ code: 'Tab', altKey: true })).toBe(true);
    expect(isBlockedCombination({ code: 'F4', altKey: true })).toBe(true);
    expect(isBlockedCombination({ code: 'Escape', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isBlockedCombination({ code: 'KeyW' })).toBe(false);
    expect(isBlockedCombination({ code: 'Tab' })).toBe(false);
    expect(isBlockedCombination({ code: 'Escape' })).toBe(false);
  });
});

describe('input message validation', () => {
  it('round-trips a bounded frame', () => {
    const message = frame(4, {
      keys: [{ scan: 0x11, vk: 0x57, extended: false, down: true }],
      buttons: [{ button: 1, down: true }],
      wheel: 120,
    });
    const parsed = parseInputMessage(encodeInputMessage(message));
    expect(parsed).toEqual(message);
  });

  it('rejects malformed, oversized and unknown values', () => {
    expect(parseInputMessage('not json')).toBeNull();
    expect(parseInputMessage('null')).toBeNull();
    expect(parseInputMessage(JSON.stringify({ t: 'wat' }))).toBeNull();
    expect(parseInputMessage(JSON.stringify(frame(0)))).toBeNull();
    expect(
      parseInputMessage(
        JSON.stringify(frame(1, { keys: [{ scan: 300, vk: 1, extended: false, down: true }] })),
      ),
    ).toBeNull();
    expect(
      parseInputMessage(
        JSON.stringify(frame(1, { buttons: [{ button: 4, down: true } as never] })),
      ),
    ).toBeNull();
    expect(parseInputMessage(JSON.stringify(frame(1, { wheel: 9_000 })))).toBeNull();
    expect(
      parseInputMessage(
        JSON.stringify(
          frame(1, { moves: Array.from({ length: 9 }, () => ({ dx: 1, dy: 1 })) }),
        ),
      ),
    ).toBeNull();
    expect(parseInputMessage('x'.repeat(4_100))).toBeNull();
    expect(
      parseInputMessage(JSON.stringify({ t: 'hello', grantId: 'g', token: 'x'.repeat(200) })),
    ).toBeNull();
  });
});

describe('input batching and release', () => {
  it('coalesces movement and keeps key order with increasing sequence numbers', () => {
    const batcher = new InputBatcher();
    batcher.addMove(5, 5);
    batcher.addMove(3, -2);
    batcher.addKey({ scan: 0x11, vk: 0x57, extended: false }, true);
    batcher.addKey({ scan: 0x11, vk: 0x57, extended: false }, false);

    const first = batcher.flush(10);
    expect(first?.seq).toBe(1);
    expect(first?.moves).toEqual([{ dx: 8, dy: 3 }]);
    expect(first?.keys.map((key) => key.down)).toEqual([true, false]);
    expect(batcher.flush(20)).toBeNull();

    batcher.addWheel(120);
    const second = batcher.flush(30);
    expect(second?.seq).toBe(2);
    expect(second?.wheel).toBe(120);
  });

  it('never exceeds the key cap in one frame', () => {
    const batcher = new InputBatcher();
    for (let index = 0; index < 30; index += 1) {
      batcher.addKey({ scan: (index % 80) + 1, vk: 0x41, extended: false }, true);
    }
    const flushed = batcher.flush(1);
    expect(flushed?.keys).toHaveLength(24);
  });

  it('releases exactly the keys and buttons still held', () => {
    const held = new HeldInput();
    expect(held.pressKey('KeyW', { scan: 0x11, vk: 0x57, extended: false })).toBe(true);
    expect(held.pressKey('KeyW', { scan: 0x11, vk: 0x57, extended: false })).toBe(false);
    expect(held.pressKey('ShiftLeft', { scan: 0x2a, vk: 0xa0, extended: false })).toBe(true);
    expect(held.pressButton(1)).toBe(true);
    expect(held.releaseKey('ShiftLeft')).toBe(true);

    const released = held.releaseAll();
    expect(released.keys).toEqual([
      { scan: 0x11, vk: 0x57, extended: false, down: false },
    ]);
    expect(released.buttons).toEqual([{ button: 1, down: false }]);
    expect(held.holding).toBe(false);
    expect(held.releaseAll()).toEqual({ keys: [], buttons: [] });
  });
});

describe('host input gate', () => {
  it('requires the grant token and strictly increasing sequence numbers', () => {
    const receiver = new InputReceiver('grant-1', 'secret-token');
    expect(receiver.accept(frame(1))).toBe('not-ready');
    expect(receiver.handshake({ grantId: 'grant-1', token: 'wrong' })).toBe(false);
    expect(receiver.handshake({ grantId: 'grant-1', token: 'secret-token' })).toBe(true);
    expect(receiver.handshake({ grantId: 'grant-1', token: 'secret-token' })).toBe(false);

    expect(receiver.accept(frame(1))).toBe('accepted');
    expect(receiver.accept(frame(1))).toBe('stale');
    expect(receiver.accept(frame(0))).toBe('stale');
    expect(receiver.accept(frame(2))).toBe('accepted');
  });

  it('throttles mouse-only frames but never drops a key transition', () => {
    const receiver = new InputReceiver('g', 't', 2);
    receiver.handshake({ grantId: 'g', token: 't' });
    expect(receiver.accept(frame(1))).toBe('accepted');
    expect(receiver.accept(frame(2))).toBe('accepted');
    expect(receiver.accept(frame(3))).toBe('throttled');

    const keyUp = frame(4, {
      keys: [{ scan: 0x11, vk: 0x57, extended: false, down: false }],
      moves: [],
    });
    expect(receiver.accept(keyUp)).toBe('accepted');
    expect(receiver.accept(frame(3))).toBe('stale');
  });

  it('caps key presses per second and still lets a release through', () => {
    // A modified controller could otherwise hold the injector busy with
    // key-downs. Key-ups must always pass, or a held key stays stuck.
    const receiver = new InputReceiver('g', 't', 600);
    receiver.handshake({ grantId: 'g', token: 't' });
    const press = (seq: number) =>
      frame(seq, {
        keys: [{ scan: 0x11, vk: 0x57, extended: false, down: true }],
        moves: [],
      });

    for (let seq = 1; seq <= INPUT_PRESSES_PER_SECOND; seq += 1) {
      expect(receiver.accept(press(seq))).toBe('accepted');
    }
    expect(receiver.accept(press(INPUT_PRESSES_PER_SECOND + 1))).toBe('throttled');

    const keyUp = frame(INPUT_PRESSES_PER_SECOND + 2, {
      keys: [{ scan: 0x11, vk: 0x57, extended: false, down: false }],
      moves: [],
    });
    expect(receiver.accept(keyUp)).toBe('accepted');
  });

  it('stops accepting input once the grant deadline passes', () => {
    // An open data channel sends no server message, so the deadline has to be
    // enforced here; otherwise input outlives the host's approval.
    const expired = new InputReceiver('g', 't', 600, Date.now() - 1);
    expect(expired.expired).toBe(true);
    expect(expired.handshake({ grantId: 'g', token: 't' })).toBe(false);
    expect(expired.accept(frame(1))).toBe('expired');

    const live = new InputReceiver('g', 't', 600, Date.now() + 60_000);
    expect(live.handshake({ grantId: 'g', token: 't' })).toBe(true);
    expect(live.accept(frame(1))).toBe('accepted');
  });
});

class FakeChannel {
  label: string;
  readyState = 'connecting';
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: string[] = [];

  constructor(label: string) {
    this.label = label;
  }

  send = vi.fn((data: string) => {
    this.sent.push(data);
  });

  close = vi.fn(() => {
    this.readyState = 'closed';
  });

  open(): void {
    this.readyState = 'open';
    this.onopen?.();
  }

  receive(data: string): void {
    this.onmessage?.({ data });
  }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  onicecandidate: ((event: { candidate: unknown | null }) => void) | null = null;
  ondatachannel: ((event: { channel: FakeChannel }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  channels: FakeChannel[] = [];
  addedCandidates: unknown[] = [];
  closed = false;
  config: RTCConfiguration;

  constructor(config: RTCConfiguration) {
    this.config = config;
    FakePeerConnection.instances.push(this);
  }

  createDataChannel = vi.fn((label: string) => {
    const channel = new FakeChannel(label);
    this.channels.push(channel);
    return channel as unknown as RTCDataChannel;
  });

  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'input-offer' }));
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'input-answer' }));

  setLocalDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.localDescription = description;
  });

  setRemoteDescription = vi.fn(async (description: { type: string; sdp: string }) => {
    this.remoteDescription = description;
  });

  addIceCandidate = vi.fn(async (candidate: unknown) => {
    this.addedCandidates.push(candidate);
  });

  close = vi.fn(() => {
    this.closed = true;
    this.connectionState = 'closed';
  });
}

function makePc(): (config: RTCConfiguration) => RTCPeerConnection {
  return (config) => new FakePeerConnection(config) as unknown as RTCPeerConnection;
}

describe('controller input connection', () => {
  function makeController() {
    FakePeerConnection.instances = [];
    const sent: ControlClientSignal[] = [];
    const onOpen = vi.fn();
    const onClosed = vi.fn();
    const onLatency = vi.fn();
    const session = new ControlControllerSession({
      iceServers: [],
      send: (signal) => sent.push(signal),
      onOpen,
      onClosed,
      onLatency,
      onError: vi.fn(),
      createPeerConnection: makePc(),
    });
    return { session, sent, onOpen, onClosed, onLatency };
  }

  it('offers to the host, sends the grant token, and measures round trip', async () => {
    const { session, sent, onOpen, onLatency } = makeController();
    await session.start(grant);

    const pc = FakePeerConnection.instances[0];
    expect(pc.config.bundlePolicy).toBe('max-bundle');
    expect(sent[0]).toEqual({
      t: 'control.offer',
      to: 'host-1',
      grantId: 'grant-1',
      sdp: 'input-offer',
    });

    const channel = pc.channels[0];
    channel.open();
    expect(onOpen).toHaveBeenCalled();
    const hello = JSON.parse(channel.sent[0]) as { t: string; grantId: string; token: string };
    expect(hello).toEqual({ t: 'hello', grantId: 'grant-1', token: 'secret-token' });

    expect(session.send(frame(1))).toBe(true);
    const frameMessage = JSON.parse(channel.sent[1]) as { t: string; seq: number };
    expect(frameMessage.t).toBe('input');
    expect(frameMessage.seq).toBe(1);

    channel.receive(JSON.stringify({ t: 'ack', seq: 1 }));
    expect(onLatency).toHaveBeenCalledWith(expect.any(Number));

    // Local ICE goes to the host, not back to the controller.
    pc.onicecandidate?.({ candidate: { candidate: 'candidate:local', sdpMid: '0', sdpMLineIndex: 0 } });
    const ice = sent.at(-1);
    expect(ice?.t).toBe('control.ice');
    expect(ice && ice.t === 'control.ice' && ice.to).toBe('host-1');

    session.stop();
    expect(channel.close).toHaveBeenCalled();
    expect(pc.closed).toBe(true);
  });

  it('drops mouse-only frames when the channel backs up, but keeps key transitions', async () => {
    const { session } = makeController();
    await session.start(grant);
    const channel = FakePeerConnection.instances[0].channels[0];
    channel.open();

    channel.bufferedAmount = 70_000;
    expect(session.send(frame(1))).toBe(false);
    expect(
      session.send(
        frame(2, {
          keys: [{ scan: 0x11, vk: 0x57, extended: false, down: false }],
        }),
      ),
    ).toBe(true);
    session.stop();
  });

  it('buffers ICE until the answer arrives and ignores other grants', async () => {
    const { session } = makeController();
    await session.start(grant);
    const candidate: VoiceIceCandidate = {
      candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    };
    await session.handleIce('other-grant', candidate);
    expect(FakePeerConnection.instances[0].addedCandidates).toHaveLength(0);

    await session.handleIce('grant-1', candidate);
    expect(FakePeerConnection.instances[0].addedCandidates).toHaveLength(0);
    await session.handleAnswer('grant-1', 'answer-sdp');
    expect(FakePeerConnection.instances[0].remoteDescription).toEqual({
      type: 'answer',
      sdp: 'answer-sdp',
    });
    expect(FakePeerConnection.instances[0].addedCandidates).toHaveLength(1);
    session.stop();
  });

  it('sends pointer movement on the unreliable channel and keys on the ordered one', async () => {
    const { session } = makeController();
    await session.start(grant);
    const pc = FakePeerConnection.instances[0];
    const input = pc.channels.find((item) => item.label === 'meldrift-input')!;
    const moves = pc.channels.find((item) => item.label === 'meldrift-move')!;
    expect(pc.createDataChannel).toHaveBeenCalledWith('meldrift-move', {
      ordered: false,
      maxRetransmits: 0,
    });
    input.open();
    moves.open();
    expect(JSON.parse(moves.sent[0])).toEqual({
      t: 'hello',
      grantId: 'grant-1',
      token: 'secret-token',
    });

    // A mouse-only frame is never resent, so a lost one cannot hold up the next.
    expect(session.send(frame(1))).toBe(true);
    expect(moves.sent).toHaveLength(2);
    expect(JSON.parse(moves.sent[1]).t).toBe('input');
    expect(JSON.parse(moves.sent[1]).seq).toBe(1);
    expect(input.sent).toHaveLength(1);

    // An absolute pointer position is movement too.
    expect(session.send(frame(2, { moves: [], to: { x: 100, y: 200 } }))).toBe(true);
    expect(moves.sent).toHaveLength(3);

    // A key press must keep its order, so it stays on the reliable channel.
    expect(
      session.send(
        frame(3, { keys: [{ scan: 0x11, vk: 0x57, extended: false, down: true }] }),
      ),
    ).toBe(true);
    expect(input.sent).toHaveLength(2);
    expect(moves.sent).toHaveLength(3);

    // A wheel tick is a click-like event and stays reliable as well.
    expect(session.send(frame(4, { moves: [], wheel: 1 }))).toBe(true);
    expect(input.sent).toHaveLength(3);
    session.stop();
  });
});

describe('host input connection', () => {
  function makeHost(onInput = vi.fn(async () => undefined)) {
    FakePeerConnection.instances = [];
    const sent: ControlClientSignal[] = [];
    const onActive = vi.fn();
    const onClosed = vi.fn();
    const session = new ControlHostSession({
      iceServers: [],
      grant,
      send: (signal) => sent.push(signal),
      onActive,
      onClosed,
      onInput,
      onError: vi.fn(),
      createPeerConnection: makePc(),
    });
    return { session, sent, onActive, onClosed, onInput };
  }

  async function connectChannel(session: ControlHostSession) {
    await session.handleOffer('grant-1', 'input-offer');
    const pc = FakePeerConnection.instances[0];
    const channel = new FakeChannel('meldrift-input');
    pc.ondatachannel?.({ channel });
    // The host receives an already-open channel from the browser.
    channel.open();
    return { pc, channel };
  }

  it('answers and only activates with the grant token', async () => {
    const { session, sent, onActive } = makeHost();
    await session.handleOffer('wrong-grant', 'input-offer');
    expect(FakePeerConnection.instances).toHaveLength(0);

    const { channel } = await connectChannel(session);
    expect(sent[0]).toEqual({
      t: 'control.answer',
      to: 'viewer-1',
      grantId: 'grant-1',
      sdp: 'input-answer',
    });

    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'wrong' }));
    expect(onActive).not.toHaveBeenCalled();
    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    expect(onActive).toHaveBeenCalledTimes(1);
    expect(session.isActive).toBe(true);
    session.close();
  });

  it('injects input, acknowledges after injection and ignores repeats', async () => {
    let finish: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const onInput = vi.fn(() => pending);
    const { session } = makeHost(onInput);
    const { channel } = await connectChannel(session);
    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));

    channel.receive(
      encodeInputMessage(
        frame(1, { keys: [{ scan: 0x11, vk: 0x57, extended: false, down: true }] }),
      ),
    );
    await Promise.resolve();
    expect(onInput).toHaveBeenCalledTimes(1);
    // No ack before the host has actually injected the frame.
    expect(channel.sent.some((message) => JSON.parse(message).t === 'ack')).toBe(false);

    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channel.sent.some((message) => JSON.parse(message).t === 'ack')).toBe(true);

    channel.receive(encodeInputMessage(frame(1)));
    await Promise.resolve();
    expect(onInput).toHaveBeenCalledTimes(1);
    session.close();
  });

  it('fails closed when the input channel closes', async () => {
    const { session, onClosed } = makeHost();
    const { channel } = await connectChannel(session);
    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    channel.onclose?.();
    expect(onClosed).toHaveBeenCalled();
    expect(session.isActive).toBe(false);
  });

  it('applies pointer movement from the unreliable channel only after the handshake', async () => {
    const onInput = vi.fn(async () => undefined);
    const { session } = makeHost(onInput);
    await session.handleOffer('grant-1', 'input-offer');
    const pc = FakePeerConnection.instances[0];
    const input = new FakeChannel('meldrift-input');
    pc.ondatachannel?.({ channel: input });
    input.open();
    const moves = new FakeChannel('meldrift-move');
    pc.ondatachannel?.({ channel: moves });
    moves.open();

    // Before the reliable channel proves the grant, nothing is injected.
    moves.receive(encodeInputMessage(frame(1)));
    await Promise.resolve();
    expect(onInput).not.toHaveBeenCalled();

    input.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    moves.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    moves.receive(encodeInputMessage(frame(2)));
    await Promise.resolve();
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ seq: 2 }));

    // A lost move is fine; a stale one is refused.
    moves.receive(encodeInputMessage(frame(2)));
    await Promise.resolve();
    expect(onInput).toHaveBeenCalledTimes(1);

    // Losing the move channel costs movement, never control itself.
    moves.onclose?.();
    expect(session.isActive).toBe(true);
    session.close();
  });

  it('ignores messages on other channel labels', async () => {
    const { session } = makeHost();
    await session.handleOffer('grant-1', 'input-offer');
    const pc = FakePeerConnection.instances[0];
    const other = new FakeChannel('not-input');
    pc.ondatachannel?.({ channel: other });
    expect(other.close).toHaveBeenCalled();
    session.close();
  });
});

describe('injection pump', () => {
  it('serialises frames and resolves only after injection', async () => {
    const events: string[] = [];
    let releaseFirst: () => void = () => {};
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const pump = new InjectionPump(
      async (item) => {
        events.push(`start:${item.seq}`);
        if (item.seq === 1) await first;
        events.push(`end:${item.seq}`);
      },
      vi.fn(),
    );

    const one = pump.push(frame(1));
    const two = pump.push(frame(2));
    await Promise.resolve();
    expect(events).toEqual(['start:1']);

    releaseFirst();
    await one;
    await two;
    expect(events).toEqual(['start:1', 'end:1', 'start:2', 'end:2']);
  });

  it('clears queued input when control is revoked so nothing runs after unlock', async () => {
    const events: string[] = [];
    let releaseFirst: () => void = () => {};
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const pump = new InjectionPump(
      async (item) => {
        events.push(`start:${item.seq}`);
        if (item.seq === 1) await first;
        events.push(`end:${item.seq}`);
      },
      vi.fn(),
    );

    const active = pump.push(frame(1));
    await Promise.resolve();
    const queued = pump.push(frame(2));
    pump.clear();
    await queued;
    releaseFirst();
    await active;

    // Sequence 2 was resolved by clear(), never injected after the grant died.
    expect(events).toEqual(['start:1', 'end:1']);
    expect(pump.depth).toBe(0);
  });
});

describe('mouse look and pause messages', () => {
  it('tells the controller when the host pointer hides, once per change', async () => {
    FakePeerConnection.instances = [];
    const host = new ControlHostSession({
      iceServers: [],
      grant,
      send: () => undefined,
      onActive: vi.fn(),
      onClosed: vi.fn(),
      onInput: vi.fn(async () => undefined),
      onError: vi.fn(),
      createPeerConnection: makePc(),
    });
    await host.handleOffer('grant-1', 'input-offer');
    const channel = new FakeChannel('meldrift-input');
    FakePeerConnection.instances[0].ondatachannel?.({ channel });
    channel.open();

    // Nothing is said before the controller proved its grant.
    host.setCursorHidden(true);
    expect(channel.sent).toHaveLength(0);

    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    host.setCursorHidden(true);
    host.setCursorHidden(true);
    host.setCursorHidden(false);
    const cursor = channel.sent.map((raw) => JSON.parse(raw) as { t: string; hidden?: boolean });
    expect(cursor.filter((message) => message.t === 'cursor')).toEqual([
      { t: 'cursor', hidden: true },
      { t: 'cursor', hidden: false },
    ]);
    host.close();
  });

  it('passes the controller pause to the host only after the handshake', async () => {
    FakePeerConnection.instances = [];
    const onControllerPause = vi.fn();
    const host = new ControlHostSession({
      iceServers: [],
      grant,
      send: () => undefined,
      onActive: vi.fn(),
      onClosed: vi.fn(),
      onInput: vi.fn(async () => undefined),
      onError: vi.fn(),
      onControllerPause,
      createPeerConnection: makePc(),
    });
    await host.handleOffer('grant-1', 'input-offer');
    const channel = new FakeChannel('meldrift-input');
    FakePeerConnection.instances[0].ondatachannel?.({ channel });
    channel.open();

    channel.receive(JSON.stringify({ t: 'pause', paused: true }));
    expect(onControllerPause).not.toHaveBeenCalled();
    channel.receive(JSON.stringify({ t: 'hello', grantId: 'grant-1', token: 'secret-token' }));
    channel.receive(JSON.stringify({ t: 'pause', paused: true }));
    channel.receive(JSON.stringify({ t: 'pause', paused: 'yes' }));
    channel.receive(JSON.stringify({ t: 'pause', paused: false }));
    expect(onControllerPause.mock.calls).toEqual([[true], [false]]);
    host.close();
  });

  it('gives the controller the host pointer state and sends its pause', async () => {
    FakePeerConnection.instances = [];
    const onCursor = vi.fn();
    const controller = new ControlControllerSession({
      iceServers: [],
      send: () => undefined,
      onOpen: vi.fn(),
      onClosed: vi.fn(),
      onLatency: vi.fn(),
      onError: vi.fn(),
      onCursor,
      createPeerConnection: makePc(),
    });
    await controller.start(grant);
    const channel = FakePeerConnection.instances[0].channels[0];
    channel.open();
    channel.receive(JSON.stringify({ t: 'cursor', hidden: true }));
    expect(onCursor).toHaveBeenCalledWith(true);

    controller.sendPause(true);
    expect(JSON.parse(channel.sent.at(-1) ?? '{}')).toEqual({ t: 'pause', paused: true });
    controller.stop();
  });
});
