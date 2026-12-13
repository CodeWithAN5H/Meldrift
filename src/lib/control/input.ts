/* --------------------------------------------------------------------------
   Input wire format and safety guards.

   Input travels over the WebRTC data channels of the control connection —
   never through the signaling server. Keys, buttons and wheel ticks use a
   reliable, ordered channel; pointer movement uses an unreliable, unordered
   one, where a lost message cannot hold up the ones behind it:

   - key/button transitions keep their order and are never dropped;
   - mouse movement is coalesced into one relative delta per frame to avoid
     flooding the network;
   - every frame carries a sequence number, and the host ignores anything not
     newer than the last accepted frame, so a late frame cannot act after a
     revoke (the session is also destroyed on revoke);
   - ordinary mouse-only frames are rate-limited; key/button frames are always
     processed so a released key can never be lost to a limiter.
   -------------------------------------------------------------------------- */

export const INPUT_MAX_KEYS = 24;
export const INPUT_MAX_MOVES = 8;
export const INPUT_MAX_BUTTONS = 12;
export const INPUT_MAX_DELTA = 4_000;
export const INPUT_MAX_WHEEL = 6_000;
/** Absolute pointer positions run 0..INPUT_MAX_POSITION on each axis. */
export const INPUT_MAX_POSITION = 65_535;
export const INPUT_MAX_NOTICE = 240;
export const INPUT_MAX_MESSAGE_BYTES = 4_096;
export const INPUT_MAX_BUFFERED_BYTES = 64_000;
export const INPUT_FRAMES_PER_SECOND = 600;
/**
 * Key/button presses accepted per second, summed over all frames. A person
 * cannot press that fast; the cap stops a modified controller from flooding the
 * host injector. Releases are never dropped by it.
 */
export const INPUT_PRESSES_PER_SECOND = 120;
/** The controller flushes mouse movement at most this often. */
export const INPUT_FLUSH_MS = 8;

export interface WireKey {
  scan: number;
  vk: number;
  extended: boolean;
  down: boolean;
}

export interface WireButton {
  button: 1 | 2 | 3;
  down: boolean;
}

export interface InputFrame {
  t: 'input';
  seq: number;
  /** Controller performance.now(), used only for round-trip measurement. */
  sentAt: number;
  keys: WireKey[];
  moves: Array<{ dx: number; dy: number }>;
  buttons: WireButton[];
  wheel: number;
  /**
   * Absolute pointer position on the shared picture (0..65535 per axis),
   * applied before buttons. Used for entire-screen control and whenever the
   * mouse is not captured; a captured game mouse sends relative `moves`.
   */
  to?: { x: number; y: number };
}

export type InputMessage =
  | { t: 'hello'; grantId: string; token: string }
  | InputFrame
  | { t: 'ack'; seq: number }
  /** Host → controller: why input is not reaching the host's PC. */
  | { t: 'notice'; text: string }
  /** Host → controller: an app hides the pointer (a game in mouse look). */
  | { t: 'cursor'; hidden: boolean }
  /** Controller → host: the controller paused or resumed sending input. */
  | { t: 'pause'; paused: boolean };

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isBool(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

/** Parses untrusted channel data, returning a sanitised message or null. */
export function parseInputMessage(raw: unknown): InputMessage | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > INPUT_MAX_MESSAGE_BYTES) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const message = value as Record<string, unknown>;

  if (message.t === 'hello') {
    if (typeof message.grantId !== 'string' || message.grantId.length > 64) return null;
    if (typeof message.token !== 'string' || message.token.length > 128) return null;
    return { t: 'hello', grantId: message.grantId, token: message.token };
  }

  if (message.t === 'ack') {
    if (!isInt(message.seq) || message.seq < 0) return null;
    return { t: 'ack', seq: message.seq };
  }

  if (message.t === 'notice') {
    if (typeof message.text !== 'string') return null;
    const text = message.text.trim().slice(0, INPUT_MAX_NOTICE);
    return text ? { t: 'notice', text } : null;
  }

  if (message.t === 'cursor') {
    return isBool(message.hidden) ? { t: 'cursor', hidden: message.hidden } : null;
  }

  if (message.t === 'pause') {
    return isBool(message.paused) ? { t: 'pause', paused: message.paused } : null;
  }

  if (message.t !== 'input') return null;
  if (!isInt(message.seq) || message.seq < 1 || message.seq > 2_147_483_647) return null;
  if (typeof message.sentAt !== 'number' || !Number.isFinite(message.sentAt)) return null;

  const keysRaw = Array.isArray(message.keys) ? message.keys : [];
  if (keysRaw.length > INPUT_MAX_KEYS) return null;
  const keys: WireKey[] = [];
  for (const entry of keysRaw) {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    if (!isInt(item.scan) || item.scan < 1 || item.scan > 0xff) return null;
    if (!isInt(item.vk) || item.vk < 1 || item.vk > 0xff) return null;
    if (!isBool(item.extended) || !isBool(item.down)) return null;
    keys.push({ scan: item.scan, vk: item.vk, extended: item.extended, down: item.down });
  }

  const movesRaw = Array.isArray(message.moves) ? message.moves : [];
  if (movesRaw.length > INPUT_MAX_MOVES) return null;
  const moves: Array<{ dx: number; dy: number }> = [];
  for (const entry of movesRaw) {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    if (!isInt(item.dx) || !isInt(item.dy)) return null;
    if (Math.abs(item.dx) > INPUT_MAX_DELTA || Math.abs(item.dy) > INPUT_MAX_DELTA) return null;
    moves.push({ dx: item.dx, dy: item.dy });
  }

  const buttonsRaw = Array.isArray(message.buttons) ? message.buttons : [];
  if (buttonsRaw.length > INPUT_MAX_BUTTONS) return null;
  const buttons: WireButton[] = [];
  for (const entry of buttonsRaw) {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    if (item.button !== 1 && item.button !== 2 && item.button !== 3) return null;
    if (!isBool(item.down)) return null;
    buttons.push({ button: item.button, down: item.down });
  }

  const wheel = message.wheel ?? 0;
  if (!isInt(wheel) || Math.abs(wheel) > INPUT_MAX_WHEEL) return null;

  let to: { x: number; y: number } | undefined;
  if (message.to !== undefined && message.to !== null) {
    if (typeof message.to !== 'object') return null;
    const point = message.to as Record<string, unknown>;
    if (!isInt(point.x) || !isInt(point.y)) return null;
    if (point.x < 0 || point.y < 0 || point.x > INPUT_MAX_POSITION || point.y > INPUT_MAX_POSITION) {
      return null;
    }
    to = { x: point.x, y: point.y };
  }

  const frame: InputFrame = { t: 'input', seq: message.seq, sentAt: message.sentAt, keys, moves, buttons, wheel };
  if (to) frame.to = to;
  return frame;
}

export function encodeInputMessage(message: InputMessage): string {
  return JSON.stringify(message);
}

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, Math.round(value)));
}

/* ---- Controller -------------------------------------------------------- */

/**
 * Accumulates input between animation frames. Mouse deltas are summed; key and
 * button transitions keep their order. A frame is capped so one slow flush can
 * never produce an oversized message.
 */
export class InputBatcher {
  private keys: WireKey[] = [];
  private buttons: WireButton[] = [];
  private movesDx = 0;
  private movesDy = 0;
  private hasMove = false;
  private wheel = 0;
  private to: { x: number; y: number } | null = null;
  private seq = 0;

  /**
   * Absolute pointer position, 0..1 on each axis of the shared picture. The
   * newest position wins; there is nothing to sum.
   */
  setPointer(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const scale = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * INPUT_MAX_POSITION);
    this.to = { x: scale(x), y: scale(y) };
  }

  addKey(stroke: { scan: number; vk: number; extended: boolean }, down: boolean): void {
    if (this.keys.length >= INPUT_MAX_KEYS) return;
    this.keys.push({ scan: stroke.scan, vk: stroke.vk, extended: stroke.extended, down });
  }

  addMove(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
    this.movesDx = clamp(this.movesDx + dx, INPUT_MAX_DELTA);
    this.movesDy = clamp(this.movesDy + dy, INPUT_MAX_DELTA);
    this.hasMove = true;
  }

  /** Used by release-all, where the key is already resolved to a scan code. */
  addWireKey(key: WireKey): void {
    if (this.keys.length >= INPUT_MAX_KEYS) return;
    this.keys.push({ ...key });
  }

  addWireButton(button: WireButton): void {
    if (this.buttons.length >= INPUT_MAX_BUTTONS) return;
    this.buttons.push({ ...button });
  }

  addButton(button: 1 | 2 | 3, down: boolean): void {
    if (this.buttons.length >= INPUT_MAX_BUTTONS) return;
    this.buttons.push({ button, down });
  }

  addWheel(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this.wheel = clamp(this.wheel + delta, INPUT_MAX_WHEEL);
  }

  get pending(): boolean {
    return (
      this.keys.length > 0 ||
      this.buttons.length > 0 ||
      this.hasMove ||
      this.wheel !== 0 ||
      this.to !== null
    );
  }

  /** Takes the next frame; returns null when nothing is pending. */
  flush(sentAt: number): InputFrame | null {
    if (!this.pending) return null;
    this.seq += 1;
    const frame: InputFrame = {
      t: 'input',
      seq: this.seq,
      sentAt,
      keys: this.keys.splice(0, INPUT_MAX_KEYS),
      moves: this.hasMove ? [{ dx: this.movesDx, dy: this.movesDy }] : [],
      buttons: this.buttons.splice(0, INPUT_MAX_BUTTONS),
      wheel: this.wheel,
    };
    if (this.to) frame.to = this.to;
    this.movesDx = 0;
    this.movesDy = 0;
    this.hasMove = false;
    this.wheel = 0;
    this.to = null;
    return frame;
  }

  reset(): void {
    this.keys = [];
    this.buttons = [];
    this.movesDx = 0;
    this.movesDy = 0;
    this.hasMove = false;
    this.wheel = 0;
    this.to = null;
    this.seq = 0;
  }
}

/** Tracks what the controller is holding, so release-all can be exact. */
export class HeldInput {
  private keys = new Map<string, { scan: number; vk: number; extended: boolean }>();
  private buttons = new Set<1 | 2 | 3>();

  pressKey(code: string, stroke: { scan: number; vk: number; extended: boolean }): boolean {
    if (this.keys.has(code)) return false;
    this.keys.set(code, stroke);
    return true;
  }

  releaseKey(code: string): boolean {
    return this.keys.delete(code);
  }

  pressButton(button: 1 | 2 | 3): boolean {
    if (this.buttons.has(button)) return false;
    this.buttons.add(button);
    return true;
  }

  releaseButton(button: 1 | 2 | 3): boolean {
    return this.buttons.delete(button);
  }

  get holding(): boolean {
    return this.keys.size > 0 || this.buttons.size > 0;
  }

  get keyCount(): number {
    return this.keys.size;
  }

  /** The codes of the keys held right now. */
  keyCodes(): string[] {
    return [...this.keys.keys()];
  }

  get buttonCount(): number {
    return this.buttons.size;
  }

  /** Everything still held, cleared in one step. */
  releaseAll(): { keys: WireKey[]; buttons: WireButton[] } {
    const keys = [...this.keys.values()].map((stroke) => ({ ...stroke, down: false as const }));
    const buttons = [...this.buttons].map((button) => ({ button, down: false as const }));
    this.keys.clear();
    this.buttons.clear();
    return { keys, buttons };
  }
}

/* ---- Host -------------------------------------------------------------- */

export type FrameVerdict = 'accepted' | 'stale' | 'not-ready' | 'throttled' | 'expired';

/**
 * Host-side gate for one grant. The session object is replaced on every grant,
 * so an old token cannot be reused, and sequence numbers must increase.
 */
export class InputReceiver {
  private ready = false;
  private lastSeq = 0;
  private windowStart = 0;
  private windowCount = 0;
  private pressCount = 0;

  constructor(
    readonly grantId: string,
    private readonly token: string,
    private readonly maxFramesPerSecond = INPUT_FRAMES_PER_SECOND,
    /**
     * Absolute deadline from the grant. Input itself never touches the server,
     * so the deadline must be checked here: an open data channel would
     * otherwise keep injecting long after the host's approval expired.
     */
    private readonly expiresAt: number | null = null,
  ) {}

  get active(): boolean {
    return this.ready;
  }

  /** True once the grant deadline passed; no frame is accepted after it. */
  get expired(): boolean {
    return this.expiresAt !== null && Date.now() >= this.expiresAt;
  }

  handshake(message: { grantId: string; token: string }): boolean {
    if (this.ready || this.expired) return false;
    if (message.grantId !== this.grantId || message.token !== this.token) return false;
    this.ready = true;
    return true;
  }

  accept(frame: InputFrame): FrameVerdict {
    if (this.expired) return 'expired';
    if (!this.ready) return 'not-ready';
    if (frame.seq <= this.lastSeq) return 'stale';

    // Every frame counts against the frame cap, but a frame that releases a key
    // or a button is never dropped: a lost release leaves that key held down on
    // the host. Presses get their own cap, so a modified controller cannot flood
    // the injector with key-downs either.
    const now = Date.now();
    if (now - this.windowStart >= 1_000) {
      this.windowStart = now;
      this.windowCount = 0;
      this.pressCount = 0;
    }
    const presses =
      frame.keys.filter((key) => key.down).length +
      frame.buttons.filter((button) => button.down).length;
    const releases =
      frame.keys.some((key) => !key.down) || frame.buttons.some((button) => !button.down);
    if (!releases) {
      if (this.windowCount >= this.maxFramesPerSecond) return 'throttled';
      if (presses > 0 && this.pressCount + presses > INPUT_PRESSES_PER_SECOND) {
        return 'throttled';
      }
    }
    this.windowCount += 1;
    this.pressCount += presses;

    this.lastSeq = frame.seq;
    return 'accepted';
  }
}

/**
 * Serialises host injection through the Tauri bridge.
 *
 * Every injected frame costs one asynchronous IPC round trip, which is the
 * dominant host-side cost at 60–125 Hz mouse input. Two rules keep the backlog
 * from becoming latency:
 *
 *   - a mouse-only frame is folded into the frame already waiting at the tail
 *     of the queue (deltas summed, newest sequence kept), so a burst of mouse
 *     movement becomes one `SendInput` call instead of ten;
 *   - key/button frames are never merged, reordered or dropped, because a lost
 *     key-up would leave a key held down on the host.
 *
 * The queue is bounded: if injection falls far behind, mouse-only frames are
 * dropped (their movement is already stale) while transitions are always kept.
 */
interface PendingFrame {
  frame: InputFrame;
  resolve: () => void;
  reject: (error: unknown) => void;
  promise: Promise<void>;
}

export const INJECTION_MAX_QUEUE = 12;

function isMouseOnly(frame: InputFrame): boolean {
  return frame.keys.length === 0 && frame.buttons.length === 0;
}

function mergeMouseFrames(earlier: InputFrame, later: InputFrame): InputFrame {
  const dx = earlier.moves.reduce((sum, move) => sum + move.dx, 0) +
    later.moves.reduce((sum, move) => sum + move.dx, 0);
  const dy = earlier.moves.reduce((sum, move) => sum + move.dy, 0) +
    later.moves.reduce((sum, move) => sum + move.dy, 0);
  const wheel = clamp(earlier.wheel + later.wheel, INPUT_MAX_WHEEL);
  const to = later.to ?? earlier.to;
  return {
    ...later,
    ...(to ? { to } : {}),
    // The newest sequence number wins: an ack for the folded frame covers the
    // movement it absorbed, and the host's monotonic check still advances.
    moves: dx === 0 && dy === 0 ? [] : [{ dx: clamp(dx, INPUT_MAX_DELTA), dy: clamp(dy, INPUT_MAX_DELTA) }],
    wheel,
  };
}

export class InjectionPump {
  private queue: PendingFrame[] = [];
  private running = false;
  private dropped = 0;
  private merged = 0;

  constructor(
    private readonly inject: (frame: InputFrame) => Promise<void>,
    private readonly onError: (message: string) => void,
    private readonly maxQueue = INJECTION_MAX_QUEUE,
  ) {}

  get depth(): number {
    return this.queue.length;
  }

  /** Frames folded into another frame, and frames dropped as stale. */
  get counters(): { merged: number; dropped: number } {
    return { merged: this.merged, dropped: this.dropped };
  }

  /** Resolves after the host has actually injected this frame. */
  push(frame: InputFrame): Promise<void> {
    const transitional = !isMouseOnly(frame);

    if (!transitional) {
      const tail = this.queue[this.queue.length - 1];
      if (tail && isMouseOnly(tail.frame)) {
        tail.frame = mergeMouseFrames(tail.frame, frame);
        this.merged += 1;
        return tail.promise;
      }
    }

    if (this.queue.length >= this.maxQueue) {
      if (!transitional) {
        this.dropped += 1;
        return Promise.resolve();
      }
      // Make room for the transition by discarding the oldest mouse-only frame.
      const mouseOnly = this.queue.findIndex((item) => isMouseOnly(item.frame));
      if (mouseOnly !== -1) {
        this.queue[mouseOnly].resolve();
        this.queue.splice(mouseOnly, 1);
        this.dropped += 1;
      }
    }

    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.queue.push({ frame, resolve, reject, promise });
    void this.drain();
    return promise;
  }

  clear(): void {
    for (const item of this.queue) item.resolve();
    this.queue = [];
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!;
        try {
          // A frame folded into this one while it waited is already included.
          await this.inject(item.frame);
          item.resolve();
        } catch (error) {
          // Tauri rejects with the Rust error string, not an Error.
          this.onError(
            error instanceof Error
              ? error.message
              : typeof error === 'string' && error
                ? error
                : 'Remote input failed.',
          );
          item.reject(error);
          // The frames behind this one are still attempted: dropping them
          // would lose key-ups and leave a key held down on the host.
        }
      }
    } finally {
      this.running = false;
    }
  }
}
