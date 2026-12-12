import { describe, expect, it, vi } from 'vitest';
import { pointOnPicture } from '@/lib/control/pointer';
import {
  InjectionPump,
  InputBatcher,
  INPUT_MAX_POSITION,
  parseInputMessage,
  type InputFrame,
} from '@/lib/control/input';
import { isDesktopLabel, isDesktopTarget } from '@/lib/control/desktop';
import { chooseTargetId } from '@/lib/control/targets';
import { CONTROL_KEY_MAP, isBlockedCombination } from '@/lib/control/keys';

/* Entire-screen remote control: absolute pointer, notices and target kinds. */

describe('absolute pointer mapping', () => {
  const box = { left: 100, top: 50, width: 800, height: 600 };

  it('maps the corners of a picture that fills the box', () => {
    // 4:3 picture in a 4:3 box: no bars.
    expect(pointOnPicture(box, 1600, 1200, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(pointOnPicture(box, 1600, 1200, 900, 650)).toEqual({ x: 1, y: 1 });
    expect(pointOnPicture(box, 1600, 1200, 500, 350)).toEqual({ x: 0.5, y: 0.5 });
  });

  it('accounts for the black bars of a contained 16:9 picture', () => {
    // 16:9 in 800x600 → drawn 800x450, bars of 75px above and below.
    expect(pointOnPicture(box, 1920, 1080, 500, 50 + 75)).toEqual({ x: 0.5, y: 0 });
    expect(pointOnPicture(box, 1920, 1080, 500, 50 + 75 + 450)).toEqual({ x: 0.5, y: 1 });
    // A click on a bar is outside the host's screen.
    expect(pointOnPicture(box, 1920, 1080, 500, 60)).toBeNull();
  });

  it('refuses a picture without a size yet', () => {
    expect(pointOnPicture(box, 0, 0, 500, 350)).toBeNull();
  });
});

describe('absolute input frames', () => {
  it('sends the newest pointer position with the click in the same frame', () => {
    const batcher = new InputBatcher();
    batcher.setPointer(0.1, 0.1);
    batcher.setPointer(0.5, 1);
    batcher.addButton(1, true);
    const frame = batcher.flush(0)!;
    expect(frame.to).toEqual({ x: Math.round(0.5 * INPUT_MAX_POSITION), y: INPUT_MAX_POSITION });
    expect(frame.buttons).toEqual([{ button: 1, down: true }]);
    // The position is not repeated in the next frame.
    batcher.addButton(1, false);
    expect(batcher.flush(1)!.to).toBeUndefined();
  });

  it('clamps positions to the picture', () => {
    const batcher = new InputBatcher();
    batcher.setPointer(-3, 7);
    expect(batcher.flush(0)!.to).toEqual({ x: 0, y: INPUT_MAX_POSITION });
  });

  it('validates positions and notices from the channel', () => {
    const base = { t: 'input', seq: 1, sentAt: 0, keys: [], moves: [], buttons: [], wheel: 0 };
    expect(parseInputMessage(JSON.stringify({ ...base, to: { x: 10, y: 20 } }))).toMatchObject({
      to: { x: 10, y: 20 },
    });
    expect(parseInputMessage(JSON.stringify({ ...base, to: { x: 70_000, y: 0 } }))).toBeNull();
    expect(parseInputMessage(JSON.stringify({ ...base, to: { x: 1.5, y: 0 } }))).toBeNull();
    expect(parseInputMessage(JSON.stringify({ t: 'notice', text: '  Blocked  ' }))).toEqual({
      t: 'notice',
      text: 'Blocked',
    });
    expect(parseInputMessage(JSON.stringify({ t: 'notice', text: '' }))).toBeNull();
  });
});

describe('injection pump after an error', () => {
  it('still injects the key-up queued behind a refused frame', async () => {
    const injected: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onError = vi.fn();
    const pump = new InjectionPump(async (frame: InputFrame) => {
      if (frame.seq === 1) {
        await gate;
        throw 'The game window is not focused.';
      }
      injected.push(frame.seq);
    }, onError);
    const keyDown: InputFrame = {
      t: 'input',
      seq: 1,
      sentAt: 0,
      keys: [{ scan: 0x11, vk: 0x57, extended: false, down: true }],
      moves: [],
      buttons: [],
      wheel: 0,
    };
    const keyUp: InputFrame = { ...keyDown, seq: 2, keys: [{ ...keyDown.keys[0], down: false }] };
    const first = pump.push(keyDown).catch(() => 'refused');
    const second = pump.push(keyUp);
    release();
    expect(await first).toBe('refused');
    await second;
    expect(injected).toEqual([2]);
    // The Rust error string reaches the host as-is.
    expect(onError).toHaveBeenCalledWith('The game window is not focused.');
  });
});

describe('entire-screen targets', () => {
  const screen = { id: 'desktop:0', title: 'Entire screen 1', process: 'Desktop', minimized: false };
  const game = { id: '42', title: 'RDR2', process: 'RDR2.exe', minimized: false };

  it('recognises screens by id and grants by label', () => {
    expect(isDesktopTarget(screen)).toBe(true);
    expect(isDesktopTarget(game)).toBe(false);
    expect(isDesktopLabel('Entire screen 1 · Desktop')).toBe(true);
    expect(isDesktopLabel('RDR2 · RDR2.exe')).toBe(false);
    expect(isDesktopLabel(null)).toBe(false);
  });

  it('defaults to the entire screen unless the shared window is in the list', () => {
    expect(chooseTargetId([screen, game], '', 'Screen 1')).toBe('desktop:0');
    expect(chooseTargetId([screen, game], '', 'Playing RDR2')).toBe('42');
  });

  it('maps the Windows keys so a screen grant can send them', () => {
    expect(CONTROL_KEY_MAP.MetaLeft).toEqual({ scan: 0x5b, vk: 0x5b, extended: true });
    // Window grants still refuse them before they leave the controller.
    expect(isBlockedCombination({ code: 'MetaLeft' })).toBe(true);
  });
});
