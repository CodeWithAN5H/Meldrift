import { describe, expect, it, vi } from 'vitest';
import {
  INJECTION_MAX_QUEUE,
  InjectionPump,
  INPUT_MAX_DELTA,
  InputBatcher,
  type InputFrame,
} from '@/lib/control/input';

/* Host-side injection coalescing. These tests guard the two rules that keep
   remote control responsive without losing safety transitions: mouse-only
   frames fold together, key/button frames never do. */

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    t: 'input',
    seq: overrides.seq ?? 1,
    sentAt: overrides.sentAt ?? 0,
    keys: [],
    moves: [],
    buttons: [],
    wheel: 0,
    ...overrides,
  };
}

function moveFrame(seq: number, dx: number, dy = 0): InputFrame {
  return frame({ seq, moves: [{ dx, dy }] });
}

function deferredInject() {
  const calls: InputFrame[] = [];
  const pending: Array<() => void> = [];
  const inject = vi.fn(
    (input: InputFrame) =>
      new Promise<void>((resolve) => {
        calls.push(input);
        pending.push(resolve);
      }),
  );
  return { inject, calls, pending };
}

describe('injection pump', () => {
  it('folds queued mouse movement into one injected frame', async () => {
    const { inject, calls, pending } = deferredInject();
    const pump = new InjectionPump(inject, () => undefined);

    // First frame starts draining immediately and holds the pump.
    const first = pump.push(moveFrame(1, 5, 5));
    const second = pump.push(moveFrame(2, 7, -2));
    const third = pump.push(moveFrame(3, 3, 1));

    expect(pump.counters.merged).toBe(1);
    pending[0]!();
    await Promise.resolve();
    pending[1]!();
    await Promise.all([first, second, third]);

    expect(calls).toHaveLength(2);
    expect(calls[1].moves).toEqual([{ dx: 10, dy: -1 }]);
    // The newest sequence wins so the host's monotonic check keeps advancing.
    expect(calls[1].seq).toBe(3);
    expect(pump.depth).toBe(0);
  });

  it('never merges key or button transitions', async () => {
    const { inject, calls, pending } = deferredInject();
    const pump = new InjectionPump(inject, () => undefined);

    const first = pump.push(moveFrame(1, 4));
    const keyDown = pump.push(
      frame({ seq: 2, keys: [{ scan: 0x1e, vk: 0x41, extended: false, down: true }] }),
    );
    const keyUp = pump.push(
      frame({ seq: 3, keys: [{ scan: 0x1e, vk: 0x41, extended: false, down: false }] }),
    );

    expect(pump.counters.merged).toBe(0);
    pending[0]!();
    await Promise.resolve();
    pending[1]!();
    await Promise.resolve();
    pending[2]!();
    await Promise.all([first, keyDown, keyUp]);

    expect(calls).toHaveLength(3);
    expect(calls[1].keys[0]).toMatchObject({ down: true });
    expect(calls[2].keys[0]).toMatchObject({ down: false });
  });

  it('drops stale mouse movement when the queue is saturated but keeps keys', async () => {
    const { inject, calls, pending } = deferredInject();
    const pump = new InjectionPump(inject, () => undefined, 2);
    const key = (seq: number) =>
      frame({ seq, keys: [{ scan: 0x1e, vk: 0x41, extended: false, down: true }] });

    const first = pump.push(key(1));
    const second = pump.push(key(2));
    const third = pump.push(key(3));
    // The queue is full of key transitions, so late mouse movement is stale and
    // must not delay them.
    await pump.push(moveFrame(4, 9));
    expect(pump.counters.dropped).toBe(1);
    expect(calls).toHaveLength(1);

    while (pending.length > 0) {
      pending.shift()!();
      await Promise.resolve();
    }
    await Promise.all([first, second, third]);

    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.keys.length === 1)).toBe(true);
    expect(pump.depth).toBe(0);
  });

  it('evicts the oldest mouse frame to make room for a key transition', async () => {
    const { inject, calls, pending } = deferredInject();
    const pump = new InjectionPump(inject, () => undefined, 3);

    const moving = pump.push(moveFrame(1, 2));
    const queuedMove = pump.push(moveFrame(2, 4));
    // Fills the queue behind a key frame so the tail is no longer mergeable.
    const key = pump.push(
      frame({ seq: 3, keys: [{ scan: 0x1e, vk: 0x41, extended: false, down: false }] }),
    );
    const secondKey = pump.push(
      frame({ seq: 4, keys: [{ scan: 0x1f, vk: 0x53, extended: false, down: true }] }),
    );

    while (pending.length > 0) {
      pending.shift()!();
      await Promise.resolve();
    }
    await Promise.all([moving, queuedMove, key, secondKey]);

    expect(calls.some((call) => call.keys.some((entry) => entry.down === false))).toBe(true);
    expect(pump.depth).toBe(0);
  });

  it('clamps merged deltas to the wire limit', async () => {
    const { inject, calls, pending } = deferredInject();
    const pump = new InjectionPump(inject, () => undefined);

    const first = pump.push(moveFrame(1, 3000));
    const second = pump.push(moveFrame(2, 3000));
    pending[0]!();
    await Promise.resolve();
    pending[1]!();
    await Promise.all([first, second]);

    expect(Math.abs(calls[1].moves[0].dx)).toBeLessThanOrEqual(INPUT_MAX_DELTA);
  });

  it('keeps batches under the per-frame key limit', () => {
    const batcher = new InputBatcher();
    for (let index = 0; index < 30; index += 1) {
      batcher.addKey({ scan: 0x1e, vk: 0x41, extended: false }, index % 2 === 0);
    }
    const flushed = batcher.flush(0);
    expect(flushed?.keys.length).toBeLessThanOrEqual(24);
  });

  it('bounds the queue constant to something usable', () => {
    expect(INJECTION_MAX_QUEUE).toBeGreaterThanOrEqual(8);
    expect(INJECTION_MAX_QUEUE).toBeLessThanOrEqual(32);
  });
});
